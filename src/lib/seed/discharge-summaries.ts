import { asc, eq } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { drugLabel, exactStockMatch } from "@/lib/drug-identity";
import type { Db } from "./index";

/**
 * Demo discharge summaries (hospital feedback step 3, migration 0023). The
 * demo's discharged stays keep their summaries as signed clinical notes (the
 * format before 0023, all three discharged normally), so nothing is invented
 * for them. Two current inpatients get a summary instead:
 *
 *  - Shanthi Kumari Adepu (General Medicine, day 9, acute kidney injury on
 *    chronic kidney disease, recovering): a SIGNED summary, so the inpatient
 *    chart offers Complete Discharge and the Summaries list shows it Signed.
 *  - Padmavathi Rani (General Medicine, day 7, right lower lobe pneumonia):
 *    a DRAFT, part written, still to be signed.
 *
 * Every medicine line uses the pad's own dose, frequency and duration values
 * (so the draft form shows them chosen), and carries the drug-master item when
 * its name is one. Runs after the demo data (the stays exist).
 */

const HOUR = 60 * 60 * 1000;

type MedSeed = { drug: string; dose: string; frequency: string; duration: string; notes?: string };

const SIGNED = {
  patient: "Shanthi Kumari Adepu",
  finalDiagnosis:
    "Acute kidney injury on chronic kidney disease stage 3, NSAID induced, resolving. Hypertension. Osteoarthritis of both knees.",
  courseInHospital:
    "Admitted with a week of reduced urine output, bilateral pedal oedema and nausea after a course of over-the-counter pain killers for knee pain. Serum creatinine was 3.4 mg/dL on admission against a baseline of 1.6 mg/dL, with potassium 5.4 mEq/L. Ultrasound showed normal-sized kidneys with raised echogenicity and no obstruction. All nephrotoxic drugs were stopped; she was managed with careful fluids, strict input–output charting, salt and fluid restriction and blood pressure control, with a nephrology opinion. Urine output recovered from the third day, the oedema settled and creatinine fell steadily to 1.9 mg/dL by the eighth day with potassium 4.3 mEq/L. She remained afebrile and haemodynamically stable throughout.",
  treatmentGiven:
    "IV Normal Saline as charted for the first 48 hours, then oral fluids within restriction. Tab. Amlodipine 5 mg once daily. Inj. Pantoprazole 40 mg once daily. Pain killers (NSAIDs) stopped.",
  procedures: "Nil.",
  investigationsSummary:
    "Serum creatinine 3.4 mg/dL on admission, 2.6 on day 3, 1.9 on day 8. Potassium 5.4, then 4.3 mEq/L. Haemoglobin 10.2 g/dL. Ultrasound abdomen: normal-sized kidneys with raised cortical echogenicity, no hydronephrosis.",
  conditionAtDischarge:
    "Afebrile, BP 138/84 mmHg, pedal oedema resolved, passing adequate urine (about 1.5 litres a day), ambulant and taking orally.",
  advice:
    "Avoid all pain killers of the NSAID group (ibuprofen, diclofenac, aceclofenac and similar); take only paracetamol for knee pain. Check BP at home twice a week and keep a record. Repeat renal function test and serum electrolytes before the follow-up visit.",
  diet: "Salt-restricted diet (no added salt, no pickles or papad). Fluids up to 1.5 litres a day. Moderate protein; avoid high-potassium fruits such as banana and coconut water until reviewed.",
  redFlags:
    "Urine output falls again, swelling of the feet or face returns, breathlessness, persistent vomiting, drowsiness or confusion, or a BP reading above 170/100 mmHg.",
  dischargeType: "normal" as const,
  followUpDays: 7,
  medications: [
    { drug: "Tab. Amlodipine 5 mg", dose: "1 tab", frequency: "1-0-0", duration: "1 month" },
    { drug: "Tab. Pantoprazole 40 mg", dose: "1 tab", frequency: "1-0-0", duration: "7 days", notes: "Before breakfast" },
    { drug: "Tab. Paracetamol 650 mg", dose: "1 tab", frequency: "SOS", duration: "5 days", notes: "For knee pain; no more than three a day" },
  ] satisfies MedSeed[],
};

const DRAFT = {
  patient: "Padmavathi Rani",
  finalDiagnosis: "Community-acquired pneumonia, right lower lobe, responding to treatment. Hypertension.",
  courseInHospital:
    "Admitted with a week of productive cough, right-sided pleuritic chest pain, fever with chills and breathlessness on exertion. Chest X-ray showed right lower lobe consolidation; CRP was raised. Started on IV ceftriaxone, nebulisation and chest physiotherapy with oxygen by nasal prongs. Fever settled by the fourth day and oxygen was discontinued on the fifth with SpO2 96% on room air.",
  treatmentGiven: null,
  procedures: "Nil.",
  investigationsSummary: null,
  conditionAtDischarge: null,
  advice: null,
  diet: null,
  redFlags: null,
  dischargeType: "normal" as const,
  medications: [
    { drug: "Tab. Amoxicillin + Clavulanate 625 mg", dose: "1 tab", frequency: "1-0-1", duration: "5 days" },
  ] satisfies MedSeed[],
};

export async function seedDischargeSummaries(db: Db, now: Date): Promise<void> {
  const users = await db.select().from(s.appUser).orderBy(asc(s.appUser.id));
  const master = await db.select({ id: s.drug.id, name: s.drug.name, form: s.drug.form, strength: s.drug.strength }).from(s.drug);
  const drugIdOf = (name: string): number | null => {
    const lower = name.toLowerCase();
    const byLabel = master.filter((d) => drugLabel(d).toLowerCase() === lower);
    if (byLabel.length === 1) return byLabel[0].id;
    return exactStockMatch(name, master)?.id ?? null;
  };

  /** The open stay of a seeded inpatient, with the doctor login of the treating consultant. */
  const stayOf = async (name: string) => {
    const row = await db
      .select({ admissionId: s.admission.id, admittedAt: s.admission.admittedAt, dischargedAt: s.admission.dischargedAt, consultantId: s.encounter.consultantId })
      .from(s.admission)
      .innerJoin(s.encounter, eq(s.encounter.id, s.admission.encounterId))
      .innerJoin(s.patient, eq(s.patient.id, s.encounter.patientId))
      .where(eq(s.patient.name, name))
      .orderBy(asc(s.admission.id))
      .then((r) => r.find((x) => x.dischargedAt === null));
    if (!row) return null;
    const doctor =
      users.find((u) => u.role === "doctor" && u.consultantId === row.consultantId) ?? users.find((u) => u.role === "doctor");
    return doctor ? { ...row, doctorId: doctor.id } : null;
  };

  const meds = (summaryId: number, list: MedSeed[]) =>
    list.map((m, i) => ({
      dischargeSummaryId: summaryId,
      drugName: m.drug,
      drugId: drugIdOf(m.drug),
      dose: m.dose,
      frequency: m.frequency,
      duration: m.duration,
      notes: m.notes ?? null,
      sortOrder: i + 1,
    }));

  const signed = await stayOf(SIGNED.patient);
  if (signed) {
    const createdAt = new Date(Math.max(signed.admittedAt.getTime() + HOUR, now.getTime() - 20 * HOUR));
    const signedAt = new Date(Math.max(createdAt.getTime() + HOUR, now.getTime() - 2 * HOUR));
    const followUp = new Date(now.getFullYear(), now.getMonth(), now.getDate() + SIGNED.followUpDays);
    const pad = (n: number) => String(n).padStart(2, "0");
    const [row] = await db
      .insert(s.dischargeSummary)
      .values({
        admissionId: signed.admissionId,
        status: "signed",
        finalDiagnosis: SIGNED.finalDiagnosis,
        treatmentGiven: SIGNED.treatmentGiven,
        courseInHospital: SIGNED.courseInHospital,
        procedures: SIGNED.procedures,
        conditionAtDischarge: SIGNED.conditionAtDischarge,
        investigationsSummary: SIGNED.investigationsSummary,
        advice: SIGNED.advice,
        diet: SIGNED.diet,
        redFlags: SIGNED.redFlags,
        followUpDate: `${followUp.getFullYear()}-${pad(followUp.getMonth() + 1)}-${pad(followUp.getDate())}`,
        followUpConsultantId: signed.consultantId,
        dischargeType: SIGNED.dischargeType,
        signedBy: signed.doctorId,
        signedAt,
        createdBy: signed.doctorId,
        createdAt,
        updatedBy: signed.doctorId,
        updatedAt: signedAt,
      })
      .returning({ id: s.dischargeSummary.id });
    await db.insert(s.dischargeMedication).values(meds(row.id, SIGNED.medications));
  }

  const draft = await stayOf(DRAFT.patient);
  if (draft) {
    const savedAt = new Date(Math.max(draft.admittedAt.getTime() + HOUR, now.getTime() - 3 * HOUR));
    const [row] = await db
      .insert(s.dischargeSummary)
      .values({
        admissionId: draft.admissionId,
        status: "draft",
        finalDiagnosis: DRAFT.finalDiagnosis,
        treatmentGiven: DRAFT.treatmentGiven,
        courseInHospital: DRAFT.courseInHospital,
        procedures: DRAFT.procedures,
        conditionAtDischarge: DRAFT.conditionAtDischarge,
        investigationsSummary: DRAFT.investigationsSummary,
        advice: DRAFT.advice,
        diet: DRAFT.diet,
        redFlags: DRAFT.redFlags,
        dischargeType: DRAFT.dischargeType,
        createdBy: draft.doctorId,
        createdAt: savedAt,
        updatedBy: draft.doctorId,
        updatedAt: savedAt,
      })
      .returning({ id: s.dischargeSummary.id });
    await db.insert(s.dischargeMedication).values(meds(row.id, DRAFT.medications));
  }
}
