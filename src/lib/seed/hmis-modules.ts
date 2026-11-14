import { and, asc, eq, inArray, isNull, like, ne } from "drizzle-orm";
import type { Db } from "./index";
import * as s from "@/lib/db/schema";
import {
  ARRIVAL_MODES,
  ENCOUNTER_STATUS_ORDER,
  SLOT_TIMES,
  type EncounterStatus,
} from "@/lib/constants";
import { formatClaimNo, formatPreauthNo } from "@/lib/numbering";
import { splitShare } from "@/lib/money";
import { getBillSummary } from "@/lib/billing";
import { dayAt, addMinutes, addHours, addDays, between, expiryEndOfMonth } from "./clock";
import { PANELS, CLINICAL_PROFILES, resultsFor } from "./lab-panels";
import { IMAGING_TESTS, isImaging } from "@/app/(app)/lab/_lib/analytes";
import { first, one } from "@/lib/db";
import { drugLabel, exactStockMatch } from "@/lib/drug-identity";
import { pickBatch, toStockBatch } from "@/app/(app)/pharmacy/_lib/batches";

/**
 * Volume for every module layered on top of the original registration →
 * billing journey: scheduling, casualty, laboratory, radiology, pharmacy,
 * insurance and medical records.
 *
 * Runs LAST, after the rest of `seedDemoData` — patients, consultants,
 * encounters, admissions, lab orders, prescriptions and bills already exist by
 * the time this file touches the database, and every function below reads
 * that state back rather than repeating it. This keeps the two halves of the
 * seed decoupled: nothing here needs to know how a patient or an encounter was
 * built, only what one looks like once it exists.
 *
 * Same rules as the rest of the seed: fully deterministic (no Math.random),
 * every timestamp derived from the `now` passed in, no timestamp in the
 * future except a drug batch's expiry.
 */

const INITIAL_STATUS = ENCOUNTER_STATUS_ORDER[0] as EncounterStatus; // "waiting"

/** Cycle through a fixed pool by index — the seed's only source of "variety". */
function pick<T>(pool: readonly T[], i: number): T {
  return pool[((i % pool.length) + pool.length) % pool.length];
}

export async function seedHmisModules(db: Db, rawNow: Date): Promise<void> {
  // Truncated to the minute. `between()`/`clampPast()` fall back to raw
  // millisecond arithmetic on `now` when a computed timestamp lands close to
  // it, and this function runs twice in the determinism check with a few
  // hundred milliseconds between calls — without truncation that jitter would
  // leak into a stored row and the two runs would not be byte-identical.
  const now = new Date(
    rawNow.getFullYear(),
    rawNow.getMonth(),
    rawNow.getDate(),
    rawNow.getHours(),
    rawNow.getMinutes(),
    0,
    0
  );

  const consultants = await db.select().from(s.consultant).orderBy(asc(s.consultant.id));
  const patients = await db.select().from(s.patient).orderBy(asc(s.patient.id));
  const payers = await db.select().from(s.payer).orderBy(asc(s.payer.id));
  const wards = await db.select().from(s.ward).orderBy(asc(s.ward.dailyRate));
  const services = await db.select().from(s.service);
  const rateByName = new Map(services.map((x) => [x.name, x.rate]));
  const cashPayer = payers.find((p) => p.type === "cash")!;
  const nonCashPayers = payers.filter((p) => p.type !== "cash");

  const users = await db.select().from(s.appUser);
  const userByRole = (role: string) => users.find((u) => u.role === role) ?? null;
  const labUser = userByRole("lab");
  const radUser = userByRole("radiology");
  const insUser = userByRole("insurance");
  const mrdUser = userByRole("mrd");

  await seedAppointmentsAndArrivals(db, now, consultants, patients, payers, cashPayer);
  seedCasualty(db, now, consultants, patients, cashPayer);
  await seedLaboratory(db, now, labUser);
  await seedRadiology(db, now, rateByName, consultants, radUser);
  const drugIds = await seedPharmacy(db, now, wards);
  await seedInsurance(db, now, nonCashPayers, insUser);
  await seedMedicalRecords(db, now, mrdUser);

  void drugIds;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 1. APPOINTMENTS
 * A week-long book across all eight consultants. Roughly a third of today's
 * slots are booked and a handful carry an arrival — linked to an OPD encounter
 * that already exists rather than minting a new one, so the "12 patients
 * already in today's queue" the front desk sees are the same patients an
 * appointment book would show as having turned up.
 * ══════════════════════════════════════════════════════════════════════════ */

async function seedAppointmentsAndArrivals(
  db: Db,
  now: Date,
  consultants: (typeof s.consultant.$inferSelect)[],
  patients: (typeof s.patient.$inferSelect)[],
  payers: (typeof s.payer.$inferSelect)[],
  cashPayer: typeof s.payer.$inferSelect
): Promise<void> {
  // Link a subset of today's already-seeded OPD encounters to a booked slot,
  // so the appointment book and the OPD queue agree about who turned up.
  const todaysOpd = (await db
      .select()
      .from(s.encounter)
      .where(and(eq(s.encounter.type, "opd")))
      .orderBy(asc(s.encounter.startedAt)))
    .filter((e) => sameDay(e.startedAt, now));

  let apptIdx = 0;
  for (const enc of todaysOpd) {
    // Every third encounter gets a matching appointment row — enough to show
    // the arrived/seen states without claiming every walk-in was pre-booked.
    if (apptIdx % 3 !== 0) {
      apptIdx += 1;
      continue;
    }
    const slot = pick(SLOT_TIMES, apptIdx);
    const seen = enc.status === "consulted" || enc.status === "admission_advised";
    await db.insert(s.appointment)
            .values({
              patientId: enc.patientId,
              consultantId: enc.consultantId,
              department: enc.department,
              slotAt: snapToSlot(enc.startedAt, slot),
              status: seen ? "seen" : "arrived",
              reason: null,
              encounterId: enc.id,
              createdAt: addMinutes(enc.startedAt, -20),
            });
    apptIdx += 1;
  }

  // Purely booked slots — today (later in the day), tomorrow and the day
  // after — cycling through the roster so every consultant's day has both
  // filled and free cells.
  const REASONS = [
    "Follow-up review",
    "Routine check-up",
    "Reports review",
    "Post-operative follow-up",
    "New complaint",
    "Antenatal check-up",
    "Vaccination visit",
    "Chronic disease review",
  ] as const;

  const CANCEL_REASONS = [
    "Patient requested cancellation",
    "Consultant unavailable",
    "Patient unwell or admitted elsewhere",
  ] as const;

  let n = 0;
  for (let dayOffset = 0; dayOffset <= 6; dayOffset += 1) {
    consultants.forEach(async (c, ci) => {
      // A handful of slots per consultant per day — a full grid would leave
      // nothing free to book live on stage.
      // The book thins out further ahead, as a real one does.
      const slotsForDay =
        dayOffset === 0
          ? [14, 15, 16, 17, 20, 21]
          : dayOffset <= 2
            ? [3, 6, 9, 12, 15, 18, 21]
            : [4, 10, 17].slice(0, 1 + ((ci + dayOffset) % 3));
      for (const si of slotsForDay) {
        const hhmm = SLOT_TIMES[si];
        const at = dayAt(now, -dayOffset, ...timeParts(hhmm));
        // Today's slots already behind us: every other one is a no-show (the
        // desk's record of who never came); the rest are left free rather than
        // inventing arrivals with no encounter behind them.
        const past = dayOffset === 0 && at.getTime() < now.getTime() - 30 * 60_000;
        if (past && (n + ci) % 4 !== 0) {
          n += 1;
          continue;
        }

        // Ahead of today: some confirmed after a reminder call, a few cancelled.
        const status = past
          ? "no_show"
          : dayOffset > 0 && (n + ci) % 9 === 4
            ? "cancelled"
            : dayOffset > 0 && (n + ci) % 3 === 0
              ? "confirmed"
              : "booked";

        const patient = pick(patients, n * 7 + ci * 3);
        const payer = pick(payers, n + ci) ?? cashPayer;
        await db.insert(s.appointment)
                    .values({
                      patientId: patient.id,
                      consultantId: c.id,
                      department: c.department,
                      slotAt: at,
                      status,
                      reason: pick(REASONS, n + ci),
                      cancelReason: status === "cancelled" ? pick(CANCEL_REASONS, n) : null,
                      statusAt: status === "booked" ? null : status === "no_show" ? addMinutes(at, 30) : addHours(now, -(n % 20)),
                      encounterId: null,
                      // Anchored to `now`, never to the slot itself — a slot two days
                      // out is legitimately in the future (that is the whole point of
                      // booking ahead), but the booking record of when the clerk made
                      // it never is.
                      createdAt: addHours(now, -(1 + (n % 72))),
                    });
        n += 1;
      }
    });
  }
  void payers;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function timeParts(hhmm: string): [number, number] {
  const [h, m] = hhmm.split(":").map(Number);
  return [h, m];
}

/** The real encounter time, rounded to the nearest slot label for display. */
function snapToSlot(at: Date, hhmm: string): Date {
  const [h, m] = timeParts(hhmm);
  return new Date(at.getFullYear(), at.getMonth(), at.getDate(), h, m, 0, 0);
}

/* ══════════════════════════════════════════════════════════════════════════
 * 2. CASUALTY / TRIAGE
 * Every triage row opens its own OPD encounter, exactly as the live intake
 * screen does — department is the assigned consultant's own, so a stabilised
 * casualty case reads on the OPD queue and the bed board exactly like any
 * other walk-in from this point forward.
 * ══════════════════════════════════════════════════════════════════════════ */

const CASUALTY_CASES = [
  { level: "red", complaint: "Road traffic accident: head injury, unresponsive at scene", mode: "Ambulance", sex: "M" },
  { level: "red", complaint: "Central chest pain with breathlessness, diaphoretic", mode: "Walk-in", sex: "M" },
  { level: "amber", complaint: "Fall from height: suspected fracture right forearm, severe pain", mode: "Walk-in", sex: "F" },
  { level: "amber", complaint: "High-grade fever with breathlessness for two days", mode: "Walk-in", sex: "M" },
  { level: "amber", complaint: "Deep laceration to left hand from kitchen accident, bleeding controlled", mode: "Walk-in", sex: "F" },
  { level: "green", complaint: "Twisted ankle while walking, able to bear weight", mode: "Walk-in", sex: "M" },
  { level: "green", complaint: "Minor burn to forearm from cooking oil", mode: "Walk-in", sex: "F" },
] as const;

function seedCasualty(
  db: Db,
  now: Date,
  consultants: (typeof s.consultant.$inferSelect)[],
  patients: (typeof s.patient.$inferSelect)[],
  cashPayer: typeof s.payer.$inferSelect
): void {
  const genMed = consultants.find((c) => c.department === "General Medicine") ?? consultants[0];
  const ortho = consultants.find((c) => c.department === "Orthopaedics") ?? consultants[0];

  CASUALTY_CASES.forEach(async (c, i) => {
    const doctor = /fracture|forearm|ankle/i.test(c.complaint) ? ortho : genMed;
    // Spread arrivals across the last few hours, oldest first, newest last —
    // the last case (index 6, green) arrived most recently. Anchored as an
    // offset from `now` rather than a fixed hour-of-day, so this is always in
    // the past whatever time of day the demo happens to be reset.
    const arrivedAt = addMinutes(now, -(180 - i * 25));
    const patient = pick(
      patients.filter((p) => p.sex === c.sex),
      i * 5
    );

    const encId = (await db
          .insert(s.encounter)
          .values({
            patientId: patient.id,
            type: "opd",
            department: doctor.department,
            consultantId: doctor.id,
            startedAt: arrivedAt,
            // Every case in the demo's story has been triaged but the department
            // has not yet worked all the way down the board — the worst case
            // (index 0, red) is deliberately left at "waiting" so a red patient is
            // visibly still sitting there when the casualty board is opened.
            status: i === 0 ? INITIAL_STATUS : i % 3 === 0 ? "vitals_done" : "waiting",
          })
          .returning({ id: s.encounter.id }).then(one))!.id;

    await db.insert(s.encounterPayer).values({ encounterId: encId, payerId: cashPayer.id });

    await db.insert(s.triage)
            .values({
              encounterId: encId,
              level: c.level,
              complaint: c.complaint,
              arrivalMode: c.mode,
              arrivedAt,
              triagedBy: null,
            });
  });
  void ARRIVAL_MODES;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 3. LABORATORY
 * Every non-imaging lab order already in the database gets carried to a
 * deterministic stage. A finished episode (status billed) is always fully
 * validated — the lab work behind a closed bill is, definitionally, done.
 * An open episode's orders cycle through the four stages by id, so the
 * pending-samples and result-entry worklists are never empty and the
 * released-reports register always has real reports to show.
 * ══════════════════════════════════════════════════════════════════════════ */

async function seedLaboratory(db: Db, now: Date, labUser: typeof s.appUser.$inferSelect | null): Promise<void> {
  const rows = (await db
      .select({ order: s.labOrder, encounter: s.encounter, patient: s.patient })
      .from(s.labOrder)
      .innerJoin(s.encounter, eq(s.labOrder.encounterId, s.encounter.id))
      .innerJoin(s.patient, eq(s.encounter.patientId, s.patient.id))
      .orderBy(asc(s.labOrder.id)))
    .filter((r) => !isImaging(r.order.testName) && r.order.testName in PANELS);

  rows.forEach(async (r, i) => {
    const stage = r.encounter.status === "billed" ? 3 : i % 4;
    if (stage === 0) return; // ordered only — nothing further to record

    const collectedAt = between(addMinutes(r.order.orderedAt, 25), r.order.orderedAt, now);
    const sampleId = (await db
          .insert(s.labSample)
          .values({
            labOrderId: r.order.id,
            sampleNo: `LAB/${collectedAt.getFullYear()}/${String(r.order.id).padStart(5, "0")}`,
            specimen: PANELS[r.order.testName].specimen,
            collectedAt,
            collectedBy: labUser?.id ?? null,
          })
          .returning({ id: s.labSample.id }).then(one))!.id;
    void sampleId;
    if (stage === 1) return; // collected, not yet resulted

    const profile = CLINICAL_PROFILES[r.patient.name];
    const results = resultsFor(r.order.testName, r.order.id, r.patient.sex, r.patient.bloodGroup, profile);
    if (results.length === 0) return;

    const enteredAt = between(addMinutes(collectedAt, 90), collectedAt, now);
    const validatedAt = stage === 3 ? between(addMinutes(enteredAt, 40), enteredAt, now) : null;

    await db.insert(s.labResult)
            .values(
              results.map((res) => ({
                labOrderId: r.order.id,
                analyte: res.analyte,
                value: res.value,
                unit: res.unit,
                refRange: res.refRange,
                flag: res.flag,
                enteredAt,
                enteredBy: labUser?.id ?? null,
                validatedAt,
                validatedBy: validatedAt ? (labUser?.id ?? null) : null,
              }))
            );
  });
}

/* ══════════════════════════════════════════════════════════════════════════
 * 4. RADIOLOGY
 * The imaging lab orders — X-rays, ultrasound, CT, ECG, echo — become
 * radiology orders instead, exactly as `isImaging()` routes them live. Same
 * billed-episode-is-always-finished rule, same index cycle for open episodes.
 * ══════════════════════════════════════════════════════════════════════════ */

const TECHNIQUE: Record<string, string> = {
  "X-Ray": "Single erect view obtained on digital radiography.",
  Ultrasound: "Real-time greyscale ultrasound, transabdominal, 3.5 MHz curvilinear probe.",
  CT: "Non-contrast axial sections, 5 mm slice thickness, reconstructed in bone and soft-tissue windows.",
  ECG: "12-lead surface electrocardiogram recorded at rest, 25 mm/s, 10 mm/mV.",
  Echo: "2D, M-mode and colour Doppler echocardiography via parasternal, apical and subcostal windows.",
  MRI: "Multiplanar, multisequence imaging without intravenous contrast.",
};

const FINDINGS_NORMAL: Record<string, string> = {
  "X-Ray": "Bony structures and joint spaces appear normal. No fracture, dislocation or lytic lesion identified. Soft tissue shadows unremarkable.",
  Ultrasound: "Liver, gallbladder, pancreas, spleen and both kidneys are normal in size, shape and echotexture. No free fluid in the abdomen or pelvis.",
  CT: "No acute intracranial haemorrhage, mass lesion or midline shift. Ventricular system and sulcal pattern normal for age. Grey-white differentiation preserved.",
  ECG: "Sinus rhythm, rate within normal limits. No ST-T changes. Normal axis and intervals.",
  Echo: "Normal chamber dimensions and wall motion. Ejection fraction preserved. No significant valvular abnormality. No pericardial effusion.",
};

const FINDINGS_ABNORMAL: Record<string, { findings: string; impression: string }> = {
  "X-Ray": {
    findings: "A transverse fracture line is seen through the shaft with mild displacement. Adjacent soft tissue swelling noted. No obvious intra-articular extension.",
    impression: "Displaced shaft fracture; clinical and orthopaedic correlation advised.",
  },
  Ultrasound: {
    findings: "Gallbladder shows multiple mobile echogenic foci with posterior acoustic shadowing, wall mildly thickened. Liver, pancreas, spleen and kidneys otherwise unremarkable.",
    impression: "Cholelithiasis with mild cholecystitis. Surgical opinion advised.",
  },
  CT: {
    findings: "A focal hypodense area is seen in keeping with an established infarct. No haemorrhagic transformation. No midline shift.",
    impression: "Findings consistent with a chronic infarct in the described territory; clinical correlation advised.",
  },
  ECG: {
    findings: "ST segment elevation noted in the inferior leads with reciprocal changes in the high lateral leads.",
    impression: "ST elevation, inferior leads; acute coronary event to be excluded; urgent clinical correlation advised.",
  },
  Echo: {
    findings: "Mild left ventricular hypertrophy with grade I diastolic dysfunction. Regional wall motion otherwise preserved.",
    impression: "Mild LVH with grade I diastolic dysfunction; clinical correlation with blood pressure history advised.",
  },
};

async function seedRadiology(
  db: Db,
  now: Date,
  rateByName: Map<string, number>,
  consultants: (typeof s.consultant.$inferSelect)[],
  radUser: typeof s.appUser.$inferSelect | null
): Promise<void> {
  const rows = (await db
      .select({ order: s.labOrder, encounter: s.encounter, patient: s.patient })
      .from(s.labOrder)
      .innerJoin(s.encounter, eq(s.labOrder.encounterId, s.encounter.id))
      .innerJoin(s.patient, eq(s.encounter.patientId, s.patient.id))
      .orderBy(asc(s.labOrder.id)))
    .filter((r) => isImaging(r.order.testName));

  const radiologists = consultants.filter((c) => /radio/i.test(c.department));
  const signer = (i: number) => (radiologists.length ? pick(radiologists, i) : pick(consultants, i));

  rows.forEach(async (r, i) => {
    const modality = IMAGING_TESTS[r.order.testName] as keyof typeof TECHNIQUE;
    const rate = rateByName.get(r.order.testName) ?? r.order.rate;
    const stage = r.encounter.status === "billed" ? 2 : i % 3; // 0 ordered, 1 performed, 2 reported

    const orderId = (await db
          .insert(s.radiologyOrder)
          .values({
            encounterId: r.encounter.id,
            studyName: r.order.testName,
            modality,
            rate,
            clinicalHistory: `${r.encounter.department} referral; see clinical notes.`,
            orderedAt: r.order.orderedAt,
            status: stage === 0 ? "ordered" : stage === 1 ? "performed" : "reported",
            performedAt: stage >= 1 ? between(addMinutes(r.order.orderedAt, 45), r.order.orderedAt, now) : null,
          })
          .returning({ id: s.radiologyOrder.id }).then(one))!.id;

    if (stage < 2) return;

    const performedAt = between(addMinutes(r.order.orderedAt, 45), r.order.orderedAt, now);
    const reportedAt = between(addMinutes(performedAt, 50), performedAt, now);
    // Every fourth reported study carries a genuinely abnormal finding.
    const abnormal = i % 4 === 0 ? FINDINGS_ABNORMAL[modality] : undefined;

    await db.insert(s.radiologyReport)
            .values({
              radiologyOrderId: orderId,
              technique: TECHNIQUE[modality] ?? null,
              findings: abnormal?.findings ?? FINDINGS_NORMAL[modality] ?? "No significant abnormality detected.",
              impression: abnormal?.impression ?? "No significant abnormality detected.",
              reportedAt,
              reportedBy: signer(i).id,
            });
  });
}

/* ══════════════════════════════════════════════════════════════════════════
 * 5. PHARMACY — drug formulary, batch stock, dispensing, ward indents
 * ══════════════════════════════════════════════════════════════════════════ */

type DrugSeed = { name: string; form: string; strength: string; rate: number; reorder: number };

const DRUGS: DrugSeed[] = [
  { name: "Tab. Paracetamol", form: "Tablet", strength: "650mg", rate: 2, reorder: 200 },
  { name: "Tab. Azithromycin", form: "Tablet", strength: "500mg", rate: 12, reorder: 60 },
  { name: "Tab. Amoxicillin + Clavulanate", form: "Tablet", strength: "625mg", rate: 15, reorder: 80 },
  { name: "Cap. Omeprazole", form: "Capsule", strength: "20mg", rate: 3, reorder: 150 },
  { name: "Tab. Pantoprazole", form: "Tablet", strength: "40mg", rate: 4, reorder: 150 },
  { name: "Tab. Cetirizine", form: "Tablet", strength: "10mg", rate: 1, reorder: 100 },
  { name: "Tab. Metformin", form: "Tablet", strength: "500mg", rate: 2, reorder: 200 },
  { name: "Tab. Telmisartan", form: "Tablet", strength: "40mg", rate: 5, reorder: 120 },
  { name: "Tab. Atorvastatin", form: "Tablet", strength: "10mg", rate: 4, reorder: 120 },
  { name: "Tab. Diclofenac", form: "Tablet", strength: "50mg", rate: 2, reorder: 150 },
  { name: "Tab. Ondansetron", form: "Tablet", strength: "4mg", rate: 3, reorder: 100 },
  { name: "Syp. Paracetamol", form: "Syrup", strength: "250mg/5ml", rate: 45, reorder: 40 },
  { name: "Tab. Ferrous Ascorbate", form: "Tablet", strength: "100mg", rate: 3, reorder: 150 },
  { name: "Tab. Calcium + Vitamin D3", form: "Tablet", strength: "500mg", rate: 4, reorder: 150 },
  { name: "Inj. Ceftriaxone", form: "Injection", strength: "1g", rate: 95, reorder: 60 },
  { name: "Inj. Tramadol", form: "Injection", strength: "50mg", rate: 38, reorder: 40 },
  { name: "IV Fluid, Ringer Lactate", form: "IV Fluid", strength: "500ml", rate: 65, reorder: 50 },
  { name: "IV Fluid, Normal Saline", form: "IV Fluid", strength: "500ml", rate: 60, reorder: 50 },
  { name: "IV Fluid, Dextrose 5%", form: "IV Fluid", strength: "500ml", rate: 62, reorder: 40 },
  { name: "Tab. Amlodipine", form: "Tablet", strength: "5mg", rate: 2, reorder: 150 },
  { name: "Tab. Losartan", form: "Tablet", strength: "50mg", rate: 3, reorder: 120 },
  { name: "Cap. Doxycycline", form: "Capsule", strength: "100mg", rate: 4, reorder: 80 },
  { name: "Tab. Levocetirizine", form: "Tablet", strength: "5mg", rate: 2, reorder: 100 },
  { name: "Tab. Montelukast", form: "Tablet", strength: "10mg", rate: 8, reorder: 60 },
  { name: "Inhaler, Salbutamol", form: "Drops", strength: "100mcg/dose", rate: 145, reorder: 20 },
  { name: "Tab. Prednisolone", form: "Tablet", strength: "10mg", rate: 2, reorder: 80 },
  { name: "Tab. Metronidazole", form: "Tablet", strength: "400mg", rate: 2, reorder: 100 },
  { name: "Tab. Ranitidine", form: "Tablet", strength: "150mg", rate: 2, reorder: 100 },
  { name: "Oint. Mupirocin", form: "Ointment", strength: "2%", rate: 58, reorder: 25 },
  { name: "Drops, Ciprofloxacin Eye", form: "Drops", strength: "0.3%", rate: 42, reorder: 25 },
  { name: "Tab. Folic Acid", form: "Tablet", strength: "5mg", rate: 1, reorder: 150 },
  { name: "Tab. Aspirin", form: "Tablet", strength: "75mg", rate: 1, reorder: 200 },
  { name: "Tab. Clopidogrel", form: "Tablet", strength: "75mg", rate: 6, reorder: 100 },
  { name: "Sachet, ORS", form: "Sachet", strength: "21.8g", rate: 18, reorder: 60 },
  { name: "Tab. Domperidone", form: "Tablet", strength: "10mg", rate: 2, reorder: 100 },
  { name: "Tab. Vitamin B Complex", form: "Tablet", strength: "–", rate: 2, reorder: 150 },
  { name: "Inj. Hydrocortisone", form: "Injection", strength: "100mg", rate: 45, reorder: 30 },
  { name: "Inj. Insulin, Human Regular", form: "Injection", strength: "40 IU/ml", rate: 110, reorder: 20 },
  { name: "Tab. Glimepiride", form: "Tablet", strength: "2mg", rate: 3, reorder: 100 },
  { name: "Cap. Rabeprazole + Domperidone", form: "Capsule", strength: "20mg", rate: 6, reorder: 80 },
  // Stocked so every line the demo seed prescribes (demo-data RX) is exactly one
  // item here (14 Nov 2026). Appended, so the items above keep their places.
  { name: "Syp. Paracetamol", form: "Syrup", strength: "125mg/5ml", rate: 38, reorder: 30 },
  { name: "Inj. Pantoprazole", form: "Injection", strength: "40mg", rate: 55, reorder: 40 },
  { name: "Inj. Ondansetron", form: "Injection", strength: "4mg", rate: 26, reorder: 40 },
  { name: "Tab. Ferrous Sulphate + Folic Acid", form: "Tablet", strength: "100mg/0.5mg", rate: 2, reorder: 150 },
];

async function seedPharmacy(db: Db, now: Date, wards: (typeof s.ward.$inferSelect)[]): Promise<number[]> {
  const drugIds = await Promise.all(DRUGS.map(async (d, i) => {
      const id = (await db
            .insert(s.drug)
            .values({
              name: d.name,
              form: d.form,
              strength: d.strength,
              unitRate: d.rate,
              reorderLevel: d.reorder,
              scheduleClass: /Inj\.|Injection/i.test(d.form) ? "H1" : null,
            })
            .returning({ id: s.drug.id }).then(one))!.id;

      // Batches, nearest-expiry first: most drugs get two healthy batches, a
      // rotating few get one expiring soon, and drug #3 always carries one
      // already-expired batch so the stock screen's expired state is real.
      const batches: { months: number; qty: number }[] =
        i === 2
          ? [{ months: -1, qty: 40 }, { months: 8, qty: 220 }]
          : i % 6 === 0
            ? [{ months: 2, qty: 60 }, { months: 10, qty: 180 }]
            : [{ months: 6, qty: 300 }, { months: 14, qty: 260 }];

      // In turn, awaited: the run-down below needs the first batch's id. (A
      // forEach with an async callback left it at 0 when the update ran, so no
      // drug was ever below its reorder level; 14 Nov 2026.)
      let firstBatchId = 0;
      for (const [bi, b] of batches.entries()) {
        const batchId = (await db
                .insert(s.drugBatch)
                .values({
                  drugId: id,
                  batchNo: `B${String(id).padStart(3, "0")}${bi === 0 ? "A" : "B"}`,
                  expiryAt: expiryEndOfMonth(now, b.months),
                  qtyOnHand: b.qty,
                })
                .returning({ id: s.drugBatch.id }).then(one))!.id;
        if (bi === 0) firstBatchId = batchId;
      }

      // One drug is deliberately run down to just below its own reorder level.
      if (i === 4) {
        await db.update(s.drugBatch)
                  .set({ qtyOnHand: Math.max(0, DRUGS[i].reorder - 15) })
                  .where(eq(s.drugBatch.id, firstBatchId));
      }

      return id;
    }));

  // Dispense against a handful of currently-admitted patients' prescriptions
  // — never against an already-billed encounter, whose final bill is already
  // printed and must not silently change total after the fact.
  //
  // Only a line whose written name is exactly one stocked item (form, every
  // ingredient, strength and modifier: exactStockMatch) is issued, and it is
  // first given that item as its drug-master item, written as the pad writes a
  // line chosen from the drug list (drug_id, and the item's label as its name).
  // It is then issued from that item's in-date batch, nearest expiry first
  // (pickBatch), exactly as the counter would. Nothing is matched by a partial
  // name: "Inj. Ondansetron 4 mg" is never issued as Tab. Ondansetron. Every
  // other line is left with no stock item, for the pharmacist to choose.
  const master = await db.select().from(s.drug);
  const openPrescriptions = (await db
      .select({ rx: s.prescription, encounter: s.encounter })
      .from(s.prescription)
      .innerJoin(s.encounter, eq(s.prescription.encounterId, s.encounter.id))
      .where(eq(s.encounter.status, "admitted"))
      .orderBy(asc(s.prescription.id)))
    .slice(0, 10);

  for (const { rx, encounter } of openPrescriptions) {
    const item = exactStockMatch(rx.drugName, master);
    if (!item) continue;
    const shelf = (await db
          .select()
          .from(s.drugBatch)
          .where(eq(s.drugBatch.drugId, item.id))
          .orderBy(asc(s.drugBatch.expiryAt), asc(s.drugBatch.id)))
      .map((b) => toStockBatch(b, now));
    const picked = pickBatch(shelf, rx.quantity);
    if (!picked) continue;
    const { batch, qty } = picked;
    const dispensedAt = between(addHours(rx.orderedAt, 1), rx.orderedAt, now);

    const [payer] = await db
          .select({ payer: s.payer })
          .from(s.encounterPayer)
          .innerJoin(s.payer, eq(s.payer.id, s.encounterPayer.payerId))
          .where(eq(s.encounterPayer.encounterId, encounter.id));
    const rate = item.unitRate;
    const amount = qty * rate;
    const shares = splitShare(amount, payer?.payer.copayPercent ?? 100);

    await db.update(s.prescription)
            .set({ drugId: item.id, drugName: drugLabel(item) })
            .where(eq(s.prescription.id, rx.id));

    await db.update(s.drugBatch)
            .set({ qtyOnHand: batch.qtyOnHand - qty })
            .where(eq(s.drugBatch.id, batch.id));

    const issued = (await db.insert(s.dispense)
            .values({
              encounterId: encounter.id,
              prescriptionId: rx.id,
              drugId: item.id,
              batchId: batch.id,
              qty,
              rate,
              amount,
              dispensedAt,
              dispensedBy: null,
            })
            .returning({ id: s.dispense.id }).then(one))!.id;

    // Described and ledgered as the counter's own issue (dispenseLine).
    const lineId = (await db.insert(s.billLine)
            .values({
              encounterId: encounter.id,
              category: "Pharmacy",
              description: `${drugLabel(item)} · Batch ${batch.batchNo}`,
              qty,
              rate,
              amount,
              payerShare: shares.payerShare,
              patientShare: shares.patientShare,
              createdAt: dispensedAt,
            })
            .returning({ id: s.billLine.id }).then(one))!.id;

    await db.insert(s.billPosting)
            .values({ encounterId: encounter.id, sourceKind: "dispense", sourceId: String(issued), billLineId: lineId });
  }

  // Ward indents — a mix of still-requested and already-issued.
  const indentDrugs = [drugIds[0], drugIds[14], drugIds[16], drugIds[19], drugIds[34]];
  wards.forEach((w, wi) => {
    indentDrugs.forEach(async (drugId, di) => {
      const requestedAt = between(addHours(now, -(6 + wi + di)), dayAt(now, 1, 8, 0), now);
      const issued = (wi + di) % 2 === 0;
      await db.insert(s.wardIndent)
                .values({
                  wardId: w.id,
                  drugId,
                  qtyRequested: 20 + di * 5,
                  qtyIssued: issued ? 20 + di * 5 : null,
                  status: issued ? "issued" : "requested",
                  requestedAt,
                  issuedAt: issued ? between(addHours(requestedAt, 2), requestedAt, now) : null,
                });
    });
  });

  return drugIds;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 6. INSURANCE — pre-authorisation and claims
 * Both read the bill they belong to rather than inventing a figure: the claim
 * amount comes from `getBillSummary`, the same function the billing screen
 * itself uses, so an insurance document can never disagree with the bill it
 * is raised on.
 * ══════════════════════════════════════════════════════════════════════════ */

// Numbered as the insurance desk numbers them (@/lib/numbering): the year is
// the IST year of the row's own date, requested_at or submitted_at.

async function seedInsurance(
  db: Db,
  now: Date,
  nonCashPayers: (typeof s.payer.$inferSelect)[],
  insUser: typeof s.appUser.$inferSelect | null
): Promise<void> {
  const nonCashIds = new Set(nonCashPayers.map((p) => p.id));

  // Pre-authorisation — every currently admitted encounter under a TPA or
  // corporate payer.
  const admittedNonCash = (await db
      .select({ encounter: s.encounter, admission: s.admission, payerId: s.encounterPayer.payerId })
      .from(s.encounter)
      .innerJoin(s.admission, eq(s.admission.encounterId, s.encounter.id))
      .innerJoin(s.encounterPayer, eq(s.encounterPayer.encounterId, s.encounter.id))
      .where(eq(s.encounter.status, "admitted")))
    .filter((r) => nonCashIds.has(r.payerId));

  admittedNonCash.forEach(async (r, i) => {
    const requestedAt = addHours(r.admission.admittedAt, 3);
    const estimatedAmount = 25_000 + (i % 4) * 15_000;
    const preauthId = (await db
          .insert(s.preauth)
          .values({
            encounterId: r.encounter.id,
            payerId: r.payerId,
            requestNo: formatPreauthNo(r.encounter.id, requestedAt),
            diagnosis: `${r.encounter.department} admission, inpatient management`,
            estimatedAmount,
            approvedAmount: null,
            status: "requested",
            requestedAt,
            decidedAt: null,
            remarks: null,
          })
          .returning({ id: s.preauth.id }).then(one))!.id;

    // Every third request stays undecided — a real desk never clears its
    // whole queue. Of the rest: most approve in full, one is deliberately
    // approved for LESS than the running bill, so the over-approval flag on
    // the screen has something real to point at.
    if (i % 3 === 0) return;
    const decidedAt = between(addHours(requestedAt, 20), requestedAt, now);
    const runningBill = (await getBillSummary(r.encounter.id)).patientTotal + (await getBillSummary(r.encounter.id)).payerTotal;

    if (i % 5 === 1) {
      // Partially approved.
      const approvedAmount = Math.round(estimatedAmount * 0.6);
      await db.update(s.preauth)
                .set({ status: "partially_approved", approvedAmount, decidedAt, remarks: "Approved at package rate." })
                .where(eq(s.preauth.id, preauthId));
    } else if (i % 5 === 2) {
      // Approved below what has actually been run up — an over-approval case.
      const approvedAmount = Math.max(5_000, Math.round(runningBill * 0.5));
      await db.update(s.preauth)
                .set({ status: "approved", approvedAmount, decidedAt, remarks: null })
                .where(eq(s.preauth.id, preauthId));
    } else {
      await db.update(s.preauth)
                .set({ status: "approved", approvedAmount: estimatedAmount, decidedAt, remarks: null })
                .where(eq(s.preauth.id, preauthId));
    }
  });

  // Claims — every billed encounter under a TPA or corporate payer.
  const billedNonCash = (await db
      .select({ encounter: s.encounter, payerId: s.encounterPayer.payerId })
      .from(s.encounter)
      .innerJoin(s.encounterPayer, eq(s.encounterPayer.encounterId, s.encounter.id))
      .where(eq(s.encounter.status, "billed")))
    .filter((r) => nonCashIds.has(r.payerId));

  billedNonCash.forEach(async (r, i) => {
    const claimedAmount = (await getBillSummary(r.encounter.id)).payerTotal;
    if (claimedAmount <= 0) return;

    const submittedAt = addDays(r.encounter.endedAt ?? now, 1);
    const claimId = (await db
          .insert(s.claim)
          .values({
            encounterId: r.encounter.id,
            payerId: r.payerId,
            claimNo: formatClaimNo(r.encounter.id, submittedAt),
            claimedAmount,
            settledAmount: null,
            disallowedAmount: null,
            status: "submitted",
            submittedAt,
            settledAt: null,
            remarks: null,
          })
          .returning({ id: s.claim.id }).then(one))!.id;

    if (i % 3 === 1) {
      // Settled with a genuine disallowance, so the recovery position screen
      // has real money to reconcile rather than a clean round figure.
      const disallowedAmount = Math.round(claimedAmount * 0.08);
      const settledAmount = claimedAmount - disallowedAmount;
      await db.update(s.claim)
                .set({
                  status: "settled",
                  settledAmount,
                  disallowedAmount,
                  settledAt: between(addDays(submittedAt, 14), submittedAt, now),
                  remarks: "Room rent differential disallowed as per policy cap.",
                })
                .where(eq(s.claim.id, claimId));
    } else if (i % 3 === 2) {
      await db.update(s.claim)
                .set({ status: "queried", remarks: "Discharge summary requested." })
                .where(eq(s.claim.id, claimId));
    }
    // else: left "submitted" — a live claim still in flight.
  });

  void insUser;
}

/* ══════════════════════════════════════════════════════════════════════════
 * 7. MEDICAL RECORDS — ICD-10 master and coding
 * Weighted toward General Medicine, since that is the hospital's own
 * consultation load, with enough Orthopaedics/OBG/Paediatrics codes that
 * every department's discharges can be coded from the same master.
 * ══════════════════════════════════════════════════════════════════════════ */

const ICD_CODES: { code: string; title: string; chapter: string }[] = [
  // Infectious and parasitic diseases (A00–B99)
  { code: "A09", title: "Infectious gastroenteritis and colitis, unspecified", chapter: "Certain infectious and parasitic diseases" },
  { code: "A90", title: "Dengue fever [classical dengue]", chapter: "Certain infectious and parasitic diseases" },
  { code: "A91", title: "Dengue haemorrhagic fever", chapter: "Certain infectious and parasitic diseases" },
  { code: "A01.0", title: "Typhoid fever", chapter: "Certain infectious and parasitic diseases" },
  { code: "B24", title: "Human immunodeficiency virus [HIV] disease, unspecified", chapter: "Certain infectious and parasitic diseases" },
  { code: "B34.9", title: "Viral infection, unspecified", chapter: "Certain infectious and parasitic diseases" },
  { code: "A41.9", title: "Sepsis, unspecified organism", chapter: "Certain infectious and parasitic diseases" },
  // Neoplasms
  { code: "D50.9", title: "Iron deficiency anaemia, unspecified", chapter: "Diseases of the blood and blood-forming organs" },
  // Endocrine, nutritional and metabolic diseases (E00–E90)
  { code: "E11.9", title: "Type 2 diabetes mellitus without complications", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E11.65", title: "Type 2 diabetes mellitus with hyperglycaemia", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E11.21", title: "Type 2 diabetes mellitus with diabetic nephropathy", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E78.5", title: "Hyperlipidaemia, unspecified", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E86.0", title: "Dehydration", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E03.9", title: "Hypothyroidism, unspecified", chapter: "Endocrine, nutritional and metabolic diseases" },
  { code: "E66.9", title: "Obesity, unspecified", chapter: "Endocrine, nutritional and metabolic diseases" },
  // Mental and behavioural disorders
  { code: "F41.1", title: "Generalised anxiety disorder", chapter: "Mental, behavioural and neurodevelopmental disorders" },
  // Nervous system
  { code: "G40.9", title: "Epilepsy, unspecified", chapter: "Diseases of the nervous system" },
  { code: "G43.9", title: "Migraine, unspecified", chapter: "Diseases of the nervous system" },
  { code: "G45.9", title: "Transient cerebral ischaemic attack, unspecified", chapter: "Diseases of the nervous system" },
  // Circulatory system (I00–I99)
  { code: "I10", title: "Essential (primary) hypertension", chapter: "Diseases of the circulatory system" },
  { code: "I21.9", title: "Acute myocardial infarction, unspecified", chapter: "Diseases of the circulatory system" },
  { code: "I20.0", title: "Unstable angina", chapter: "Diseases of the circulatory system" },
  { code: "I48.91", title: "Unspecified atrial fibrillation", chapter: "Diseases of the circulatory system" },
  { code: "I50.9", title: "Heart failure, unspecified", chapter: "Diseases of the circulatory system" },
  { code: "I63.9", title: "Cerebral infarction, unspecified", chapter: "Diseases of the circulatory system" },
  { code: "I64", title: "Stroke, not specified as haemorrhage or infarction", chapter: "Diseases of the circulatory system" },
  { code: "I83.9", title: "Varicose veins of lower extremities without complications", chapter: "Diseases of the circulatory system" },
  // Respiratory system (J00–J99)
  { code: "J18.9", title: "Pneumonia, unspecified organism", chapter: "Diseases of the respiratory system" },
  { code: "J44.9", title: "Chronic obstructive pulmonary disease, unspecified", chapter: "Diseases of the respiratory system" },
  { code: "J45.909", title: "Asthma, unspecified, uncomplicated", chapter: "Diseases of the respiratory system" },
  { code: "J20.9", title: "Acute bronchitis, unspecified", chapter: "Diseases of the respiratory system" },
  { code: "J06.9", title: "Acute upper respiratory infection, unspecified", chapter: "Diseases of the respiratory system" },
  { code: "J02.9", title: "Acute pharyngitis, unspecified", chapter: "Diseases of the respiratory system" },
  // Digestive system (K00–K95)
  { code: "K29.70", title: "Gastritis, unspecified, without bleeding", chapter: "Diseases of the digestive system" },
  { code: "K80.20", title: "Calculus of gallbladder without cholecystitis", chapter: "Diseases of the digestive system" },
  { code: "K35.80", title: "Unspecified acute appendicitis", chapter: "Diseases of the digestive system" },
  { code: "K92.2", title: "Gastrointestinal haemorrhage, unspecified", chapter: "Diseases of the digestive system" },
  { code: "K59.00", title: "Constipation, unspecified", chapter: "Diseases of the digestive system" },
  // Skin
  { code: "L03.90", title: "Cellulitis, unspecified", chapter: "Diseases of the skin and subcutaneous tissue" },
  // Musculoskeletal (M00–M99)
  { code: "M54.5", title: "Low back pain", chapter: "Diseases of the musculoskeletal system" },
  { code: "M17.9", title: "Osteoarthritis of knee, unspecified", chapter: "Diseases of the musculoskeletal system" },
  { code: "M79.1", title: "Myalgia", chapter: "Diseases of the musculoskeletal system" },
  { code: "M25.50", title: "Pain in unspecified joint", chapter: "Diseases of the musculoskeletal system" },
  // Genitourinary (N00–N99)
  { code: "N39.0", title: "Urinary tract infection, site not specified", chapter: "Diseases of the genitourinary system" },
  { code: "N18.9", title: "Chronic kidney disease, unspecified", chapter: "Diseases of the genitourinary system" },
  { code: "N20.0", title: "Calculus of kidney", chapter: "Diseases of the genitourinary system" },
  { code: "N40.1", title: "Benign prostatic hyperplasia with lower urinary tract symptoms", chapter: "Diseases of the genitourinary system" },
  // Pregnancy, childbirth (O00–O9A)
  { code: "O80", title: "Encounter for full-term uncomplicated delivery", chapter: "Pregnancy, childbirth and the puerperium" },
  { code: "O14.9", title: "Pre-eclampsia, unspecified", chapter: "Pregnancy, childbirth and the puerperium" },
  { code: "O99.01", title: "Anaemia complicating pregnancy, first trimester", chapter: "Pregnancy, childbirth and the puerperium" },
  { code: "O47.9", title: "False labour, unspecified", chapter: "Pregnancy, childbirth and the puerperium" },
  { code: "O03.9", title: "Complete or unspecified spontaneous abortion, uncomplicated", chapter: "Pregnancy, childbirth and the puerperium" },
  // Perinatal
  { code: "P07.30", title: "Preterm newborn, unspecified weeks of gestation", chapter: "Certain conditions originating in the perinatal period" },
  { code: "P59.9", title: "Neonatal jaundice, unspecified", chapter: "Certain conditions originating in the perinatal period" },
  // Congenital
  { code: "Q21.1", title: "Atrial septal defect", chapter: "Congenital malformations" },
  // Symptoms and signs (R00–R99)
  { code: "R50.9", title: "Fever, unspecified", chapter: "Symptoms, signs and abnormal clinical findings" },
  { code: "R10.4", title: "Other and unspecified abdominal pain", chapter: "Symptoms, signs and abnormal clinical findings" },
  { code: "R11.10", title: "Vomiting, unspecified", chapter: "Symptoms, signs and abnormal clinical findings" },
  { code: "R05.9", title: "Cough, unspecified", chapter: "Symptoms, signs and abnormal clinical findings" },
  { code: "R42", title: "Dizziness and giddiness", chapter: "Symptoms, signs and abnormal clinical findings" },
  { code: "R55", title: "Syncope and collapse", chapter: "Symptoms, signs and abnormal clinical findings" },
  // Injury, poisoning (S00–T88)
  { code: "S52.502A", title: "Fracture of lower end of right radius, initial encounter", chapter: "Injury, poisoning and certain other consequences of external causes" },
  { code: "S06.0X0A", title: "Concussion without loss of consciousness, initial encounter", chapter: "Injury, poisoning and certain other consequences of external causes" },
  { code: "S82.001A", title: "Unspecified fracture of right patella, initial encounter", chapter: "Injury, poisoning and certain other consequences of external causes" },
  { code: "T30.0", title: "Burn of unspecified body region, unspecified degree", chapter: "Injury, poisoning and certain other consequences of external causes" },
  { code: "S61.409A", title: "Unspecified open wound of right hand, initial encounter", chapter: "Injury, poisoning and certain other consequences of external causes" },
  { code: "V89.2XXA", title: "Person injured in unspecified motor-vehicle accident, traffic", chapter: "External causes of morbidity" },
  // Factors influencing health status (Z00–Z99)
  { code: "Z00.00", title: "Encounter for general adult medical examination without abnormal findings", chapter: "Factors influencing health status" },
  { code: "Z51.11", title: "Encounter for antineoplastic chemotherapy", chapter: "Factors influencing health status" },
  { code: "Z96.641", title: "Presence of right artificial hip joint", chapter: "Factors influencing health status" },
];

async function seedMedicalRecords(db: Db, now: Date, mrdUser: typeof s.appUser.$inferSelect | null): Promise<void> {
  const codeIds = await Promise.all(ICD_CODES.map(
      async (c) =>
        (await db
                    .insert(s.icdCode)
                    .values({ code: c.code, title: c.title, chapter: c.chapter })
                    .returning({ id: s.icdCode.id }).then(one))!.id
    ));
  const codeByTitleWord = (word: RegExp) => {
    const i = ICD_CODES.findIndex((c) => word.test(c.title));
    return i >= 0 ? codeIds[i] : codeIds[0];
  };

  // Code the finished episodes — discharged and billed — with a diagnosis
  // matched to the encounter's own department wherever a sensible match
  // exists, falling back to a general-medicine symptom code otherwise.
  const closed = await db
      .select({ encounter: s.encounter })
      .from(s.encounter)
      .where(inArray(s.encounter.status, ["discharged", "billed"]))
      .orderBy(asc(s.encounter.endedAt));

  const DEPT_CODE: Record<string, RegExp> = {
    Orthopaedics: /fracture|osteoarthritis|low back/i,
    "Obstetrics & Gynaecology": /delivery|pre-eclampsia|labour/i,
    Paediatrics: /neonatal|preterm|dengue/i,
    "General Medicine": /type 2 diabetes|pneumonia|hypertension/i,
  };
  const SECONDARY_POOL = [
    codeByTitleWord(/hypertension/i),
    codeByTitleWord(/type 2 diabetes mellitus without/i),
    codeByTitleWord(/anaemia, unspecified/i),
    codeByTitleWord(/urinary tract infection/i),
  ];

  closed.forEach(async (r, i) => {
    // The most recently closed episode is left uncoded, so the coding
    // worklist always has at least one live row to demonstrate rather than
    // only ever showing its empty state.
    if (i === closed.length - 1) return;

    const primaryId = await codeByTitleWord(DEPT_CODE[r.encounter.department] ?? /fever, unspecified/i);
    const codedAt = addHours(r.encounter.endedAt ?? now, 6);

    const rows: { encounterId: number; icdCodeId: number; diagnosisType: "primary" | "secondary"; codedAt: Date; codedBy: number | null }[] = [
      { encounterId: r.encounter.id, icdCodeId: primaryId, diagnosisType: "primary", codedAt, codedBy: mrdUser?.id ?? null },
    ];
    if (i % 2 === 0) {
      rows.push({
        encounterId: r.encounter.id,
        icdCodeId: (await pick(SECONDARY_POOL, i)),
        diagnosisType: "secondary" as const,
        codedAt,
        codedBy: mrdUser?.id ?? null,
      });
    }
    await db.insert(s.encounterDiagnosis).values(rows);
  });
}
