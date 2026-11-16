import * as s from "@/lib/db/schema";
import { REGISTRATION_CONSENT } from "@/lib/consent";
import {
  FULL_SCOPE,
  GENERAL_CONSENT,
  GENERAL_SCOPE,
  NO_SCOPE,
  REPORT_DELIVERY_CONSENT,
  signingTimeValue,
  validateDecision,
  validateReportDelivery,
} from "@/lib/consents";
import { validateAllergy, type AllergyInput } from "@/lib/allergy-list";
import { validateMedication, type MedicationInput } from "@/lib/medication-history";
import type { Db } from "./index";
import { DAY, MIN } from "./clock";

/**
 * Richer details on the demo seed's sixty patients, all fictional and all
 * written as the app's own forms would write them (each value is passed
 * through the same validation first, so the seed can never hold what a form
 * would refuse, nor what the 0017 CHECKs refuse):
 *
 *  - a registration consent for every patient (as Register Patient records);
 *  - a General Consent for most: accepted (signed on paper by the patient, or
 *    by a parent for a child, witnessed and attested by the front desk, valid
 *    for twelve months), one pending signature and one declined, each with its
 *    consent events;
 *  - a report delivery consent for some (collect in person, the one approved
 *    method), with the registered mobile kept as it was then;
 *  - structured allergies: every allergy written at registration converted by
 *    a doctor (as "Convert to a structured allergy" does), plus a few reported
 *    since;
 *  - medication history: what older patients already take, some verified by a
 *    doctor, one stopped with its reason.
 *
 * Addresses carry a PIN code (`withPinCode`, applied where the seed inserts
 * the patients). The schema has no emergency-contact or document table: an
 * admitted patient's attendant (name and 90001 mobile) is on the admission,
 * as the seed already writes it.
 */

const PUNE_PINS = ["411001", "411004", "411005", "411006", "411007", "411009", "411011", "411013", "411014", "411016", "411021", "411028", "411030", "411038", "411041", "411045", "411048", "411057"];
const SECUNDERABAD_PINS = ["500003", "500009", "500011", "500015", "500026", "500094"];

/** "…, Pune" → "…, Pune 411038": a PIN code of the patient's city, fixed per patient. */
export function withPinCode(address: string, i: number): string {
  if (/\b\d{6}$/.test(address)) return address;
  if (/Secunderabad$/.test(address)) return `${address} ${SECUNDERABAD_PINS[i % SECUNDERABAD_PINS.length]}`;
  if (/Pune$/.test(address)) return `${address} ${PUNE_PINS[(i * 7) % PUNE_PINS.length]}`;
  return address;
}

/** The parent who signs for each child (fictional). */
const GUARDIANS: Record<string, { name: string; relationship: string }> = {
  "Aarav Reddy Kalluri": { name: "Srikanth Reddy Kalluri", relationship: "Father" },
  "Zoya Fatima": { name: "Shabana Fatima", relationship: "Mother" },
  "Sai Nithin Goud": { name: "Narsimha Goud", relationship: "Father" },
  "Aaradhya Chowdary": { name: "Swetha Chowdary", relationship: "Mother" },
  "Ayaan Khan": { name: "Imran Khan", relationship: "Father" },
  "Joshua Raj Kommu": { name: "Raj Kumar Kommu", relationship: "Father" },
  "Vihaan Kotha": { name: "Divya Kotha", relationship: "Mother" },
  "Nithya Sri Vadlamudi": { name: "Venu Gopal Vadlamudi", relationship: "Father" },
};

/** Hospital staff who witness a signature (fictional; never the signer). */
const WITNESSES = ["Anil Jadhav", "Sunita More", "Prakash Shinde", "Rekha Pawar"];

/** Allergies written at registration, as a doctor converts them: type, severity, reaction. */
const CONVERSIONS: Record<string, { allergyType: string; severity: string; reaction: string; onsetYearsAgo?: number }> = {
  Penicillin: { allergyType: "drug", severity: "moderate", reaction: "Urticarial rash and itching", onsetYearsAgo: 12 },
  "Sulpha drugs": { allergyType: "drug", severity: "severe", reaction: "Widespread rash with facial swelling", onsetYearsAgo: 20 },
  "Dust, pollen": { allergyType: "environmental", severity: "mild", reaction: "Sneezing and watery eyes" },
  Ibuprofen: { allergyType: "drug", severity: "moderate", reaction: "Wheeze and breathlessness", onsetYearsAgo: 6 },
  Peanuts: { allergyType: "food", severity: "severe", reaction: "Lip swelling and vomiting", onsetYearsAgo: 4 },
};

/** Allergies reported after registration (patient or nurse), beside a converted one. */
const REPORTED_SINCE: { patient: string; input: Omit<AllergyInput, "notes" | "reportedByName"> & { notes?: string; reportedByName?: string }; verified: boolean }[] = [
  { patient: "Mohammed Abdul Rahman", input: { allergyType: "food", substance: "Prawns", reaction: "Itching around the mouth", severity: "mild", onsetDate: "", source: "patient" }, verified: false },
  { patient: "Padmavathi Rani", input: { allergyType: "drug", substance: "Iodinated contrast", reaction: "Hives during a CT scan", severity: "moderate", onsetDate: "", source: "staff_observed", notes: "Premedicate before any contrast study." }, verified: true },
  { patient: "Joshua Raj Kommu", input: { allergyType: "environmental", substance: "House dust mite", reaction: "Night-time cough", severity: "mild", onsetDate: "", source: "guardian", reportedByName: "Raj Kumar Kommu" }, verified: false },
];

/** What older patients already take, as they report it at the front desk or to the nurse. */
const MEDICATIONS: { patient: string; drug: string; dose: string; frequency: string; prescriber: string; startYearsAgo: number; verified?: boolean; stopped?: string }[] = [
  { patient: "Ramesh Chandra Reddy", drug: "Metformin 500 mg", dose: "500 mg", frequency: "Twice a day after food", prescriber: "Family physician, Gandhi Nagar", startYearsAgo: 6, verified: true },
  { patient: "Ramesh Chandra Reddy", drug: "Atorvastatin 10 mg", dose: "10 mg", frequency: "At bedtime", prescriber: "Family physician, Gandhi Nagar", startYearsAgo: 3 },
  { patient: "Mohammed Abdul Rahman", drug: "Amlodipine 5 mg", dose: "5 mg", frequency: "Once a day", prescriber: "Cardiology clinic, Camp", startYearsAgo: 8, verified: true },
  { patient: "Mohammed Abdul Rahman", drug: "Aspirin 75 mg", dose: "75 mg", frequency: "Once a day after lunch", prescriber: "Cardiology clinic, Camp", startYearsAgo: 8 },
  { patient: "Padmavathi Rani", drug: "Levothyroxine 50 mcg", dose: "50 mcg", frequency: "Once a day, empty stomach", prescriber: "Endocrinologist, Secunderabad", startYearsAgo: 10, verified: true },
  { patient: "Krishna Murthy Sarma", drug: "Tamsulosin 0.4 mg", dose: "0.4 mg", frequency: "At bedtime", prescriber: "Urology clinic, Shivaji Nagar", startYearsAgo: 2 },
  { patient: "Krishna Murthy Sarma", drug: "Metoprolol 25 mg", dose: "25 mg", frequency: "Twice a day", prescriber: "Cardiology clinic, Camp", startYearsAgo: 5, verified: true },
  { patient: "Vijaya Lakshmi Rao", drug: "Telmisartan 40 mg", dose: "40 mg", frequency: "Once a day", prescriber: "Family physician, Sarojini Nagar", startYearsAgo: 4 },
  { patient: "Prabhakar Rao Deshmukh", drug: "Glimepiride 1 mg", dose: "1 mg", frequency: "Once a day before breakfast", prescriber: "Diabetes clinic, Gandhi Nagar", startYearsAgo: 3 },
  { patient: "Meenakshi Sundari", drug: "Metformin 500 mg", dose: "500 mg", frequency: "Twice a day after food", prescriber: "Family physician, Nehru Nagar", startYearsAgo: 5, verified: true },
  { patient: "Satyanarayana Murthy Ghanta", drug: "Aspirin 75 mg", dose: "75 mg", frequency: "Once a day after lunch", prescriber: "Cardiology clinic, Camp", startYearsAgo: 9 },
  { patient: "Satyanarayana Murthy Ghanta", drug: "Ranitidine 150 mg", dose: "150 mg", frequency: "Twice a day", prescriber: "Family physician, Model Town", startYearsAgo: 7, stopped: "No longer available; changed to pantoprazole by the family physician." },
  { patient: "Ramadevi Konda", drug: "Amlodipine 5 mg", dose: "5 mg", frequency: "Once a day", prescriber: "Family physician, West Marredpally", startYearsAgo: 6 },
  { patient: "Anuradha Devi", drug: "Cetirizine 10 mg", dose: "10 mg", frequency: "At bedtime when sneezing", prescriber: "Self (over the counter)", startYearsAgo: 2 },
];

/** Who gets a report delivery consent, and which reports it covers. */
const REPORT_DELIVERY: { patient: string; scope: "lab" | "radiology" | "all" }[] = [
  { patient: "Ramesh Chandra Reddy", scope: "all" },
  { patient: "Mohammed Abdul Rahman", scope: "lab" },
  { patient: "Padmavathi Rani", scope: "all" },
  { patient: "Krishna Murthy Sarma", scope: "radiology" },
  { patient: "Vijaya Lakshmi Rao", scope: "all" },
  { patient: "Zoya Fatima", scope: "all" },
  { patient: "Meenakshi Sundari", scope: "lab" },
  { patient: "Joshua Raj Kommu", scope: "all" },
];

/** One patient whose General Consent awaits signature, and one who declined it. */
const PENDING_GENERAL = "Sai Teja Kondapalli";
const DECLINED_GENERAL = { patient: "Uday Kiran Muppidi", reason: "Wished to read the form at home first; will sign at the next visit." };

const isoDay = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const toMinute = (d: Date) => new Date(Math.floor(d.getTime() / MIN) * MIN);
const latest = (a: Date, b: Date) => (a.getTime() >= b.getTime() ? a : b);

function must<T>(checked: { ok: true; value: T } | { ok: false; errors: Record<string, string> }, what: string): T {
  if (!checked.ok) throw new Error(`demo seed: ${what} would be refused by the app (${Object.values(checked.errors).join(" ")})`);
  return checked.value;
}

export async function seedPatientDetails(db: Db, now: Date): Promise<void> {
  const patients = await db.select({ id: s.patient.id, name: s.patient.name, age: s.patient.age, phone: s.patient.phone, allergies: s.patient.allergies, createdAt: s.patient.createdAt }).from(s.patient);
  const byName = new Map(patients.map((p) => [p.name, p]));
  const patientNamed = (name: string) => {
    const p = byName.get(name);
    if (!p) throw new Error(`demo seed: no patient named "${name}"`);
    return p;
  };
  const users = await db.select().from(s.appUser);
  const userOf = (role: string) => {
    const u = users.find((x) => x.role === role && x.active);
    if (!u) throw new Error(`demo seed: no active ${role} login`);
    return u;
  };
  const frontDesk = userOf("front_desk");
  const nurse = userOf("nurse");
  const doctor = userOf("doctor");

  /* ── Registration consent, as Register Patient records it ───────────────── */
  await db.insert(s.patientConsent).values(
    patients.map((p) => ({
      patientId: p.id,
      purpose: REGISTRATION_CONSENT.purpose,
      textVersion: REGISTRATION_CONSENT.version,
      consentText: REGISTRATION_CONSENT.text,
      given: true,
      recordedAt: p.createdAt,
      recordedBy: frontDesk.id,
    }))
  );

  /* ── General Consent ───────────────────────────────────────────────────── */
  // Signed within the last eleven months (so still valid), never before the
  // patient was registered; recorded by the front desk on the paper form.
  const signedAtFor = (p: (typeof patients)[number], i: number) =>
    toMinute(latest(new Date(p.createdAt.getTime() + 20 * MIN), new Date(now.getTime() - (2 + ((i * 11) % 320)) * DAY - 90 * MIN)));
  type GeneralRow = typeof s.generalConsent.$inferInsert;
  const general: { row: GeneralRow; decided: "accepted" | "declined" | null; signedAt: Date | null }[] = [];
  for (const [i, p] of patients.entries()) {
    if (p.name === PENDING_GENERAL) {
      const createdAt = new Date(now.getTime() - 3 * 60 * MIN);
      general.push({ row: { patientId: p.id, createdAt, createdBy: frontDesk.id, consentVersion: GENERAL_CONSENT.version, consentText: GENERAL_CONSENT.text, scope: NO_SCOPE, status: "pending" }, decided: null, signedAt: null });
      continue;
    }
    if (p.name === DECLINED_GENERAL.patient) {
      const createdAt = toMinute(new Date(now.getTime() - 9 * DAY));
      const decidedAt = new Date(createdAt.getTime() + 6 * MIN);
      must(validateDecision(decisionFor("decline", { declineReason: DECLINED_GENERAL.reason }), { consentVersion: GENERAL_CONSENT.version, patientAge: p.age, createdAt, now: decidedAt }), `${p.name}'s declined General Consent`);
      general.push({
        row: { patientId: p.id, createdAt, createdBy: frontDesk.id, consentVersion: GENERAL_CONSENT.version, consentText: GENERAL_CONSENT.text, scope: NO_SCOPE, status: "declined", declineReason: DECLINED_GENERAL.reason, decidedAt, decidedBy: frontDesk.id },
        decided: "declined",
        signedAt: null,
      });
      continue;
    }
    // Most patients: every fourth (and any child without a named parent) has none on file yet.
    const minor = p.age < 18;
    const guardian = GUARDIANS[p.name];
    if (i % 4 === 3 || (minor && !guardian)) continue;
    const signedAt = signedAtFor(p, i);
    const createdAt = new Date(signedAt.getTime() - 10 * MIN);
    const decidedAt = new Date(signedAt.getTime() + 4 * MIN);
    const signerName = minor ? guardian.name : p.name;
    const d = must(
      validateDecision(
        decisionFor("accept", {
          signerType: minor ? "guardian" : "patient",
          signerName,
          guardianRelationship: minor ? guardian.relationship : "",
          guardianReason: minor ? "minor" : "",
          witnessName: WITNESSES[i % WITNESSES.length],
          signedAt: signingTimeValue(signedAt),
          paperFormRef: `GC/${String(p.id).padStart(5, "0")}`,
        }),
        { consentVersion: GENERAL_CONSENT.version, patientAge: p.age, createdAt, now: decidedAt }
      ),
      `${p.name}'s General Consent`
    );
    if (d.decision !== "accept") throw new Error("demo seed: expected an accepted General Consent");
    general.push({
      row: {
        patientId: p.id,
        createdAt,
        createdBy: frontDesk.id,
        consentVersion: GENERAL_CONSENT.version,
        consentText: GENERAL_CONSENT.text,
        scope: FULL_SCOPE,
        status: "accepted",
        signerType: d.signerType,
        signerName: d.signerName,
        guardianRelationship: d.guardianRelationship,
        guardianReason: d.guardianReason,
        patientAgeAtSigning: d.patientAgeAtSigning,
        lacksCapacity: d.lacksCapacity,
        witnessName: d.witnessName,
        signedAt: d.signedAt,
        attestedBy: frontDesk.id,
        paperFormRef: d.paperFormRef,
        validUntil: d.validUntil,
        decidedAt,
        decidedBy: frontDesk.id,
      },
      decided: "accepted",
      signedAt: d.signedAt,
    });
  }
  const generalIds = await db.insert(s.generalConsent).values(general.map((g) => g.row)).returning({ id: s.generalConsent.id });
  const events: (typeof s.consentEvent.$inferInsert)[] = [];
  general.forEach((g, k) => {
    const id = generalIds[k].id;
    events.push({ consentKind: "general", generalConsentId: id, event: "created", fromStatus: null, toStatus: "pending", detail: { version: GENERAL_CONSENT.version, supersedes: null }, at: g.row.createdAt!, byUser: frontDesk.id });
    if (g.decided === "accepted") {
      events.push({
        consentKind: "general",
        generalConsentId: id,
        event: "accepted",
        fromStatus: "pending",
        toStatus: "accepted",
        reason: null,
        detail: {
          signerType: g.row.signerType,
          guardianReason: g.row.guardianReason,
          patientAgeAtSigning: g.row.patientAgeAtSigning,
          lacksCapacity: g.row.lacksCapacity,
          signedAt: g.signedAt!.toISOString(),
          paperFormRef: g.row.paperFormRef,
        },
        at: g.row.decidedAt!,
        byUser: frontDesk.id,
      });
    } else if (g.decided === "declined") {
      events.push({ consentKind: "general", generalConsentId: id, event: "declined", fromStatus: "pending", toStatus: "declined", reason: g.row.declineReason, detail: null, at: g.row.decidedAt!, byUser: frontDesk.id });
    }
  });
  await db.insert(s.consentEvent).values(events);

  /* ── Report delivery consent ───────────────────────────────────────────── */
  await db.insert(s.reportDeliveryConsent).values(
    REPORT_DELIVERY.map(({ patient: name, scope }, k) => {
      const p = patientNamed(name);
      const minor = p.age < 18;
      const guardian = GUARDIANS[p.name];
      if (minor && !guardian) throw new Error(`demo seed: no parent named for ${p.name}`);
      const signedAt = toMinute(latest(new Date(p.createdAt.getTime() + 30 * MIN), new Date(now.getTime() - (5 + k * 17) * DAY)));
      const createdAt = new Date(signedAt.getTime() + 3 * MIN);
      const v = must(
        validateReportDelivery(
          {
            version: REPORT_DELIVERY_CONSENT.version,
            scope,
            method: "collect_in_person",
            signerType: minor ? "guardian" : "patient",
            signerName: minor ? guardian.name : p.name,
            guardianRelationship: minor ? guardian.relationship : "",
            guardianReason: minor ? "minor" : "",
            cannotConsent: "",
            signedAt: signingTimeValue(signedAt),
            attested: "on",
          },
          { patientAge: p.age, now: createdAt }
        ),
        `${p.name}'s report delivery consent`
      );
      return {
        patientId: p.id,
        createdAt,
        createdBy: frontDesk.id,
        scope: v.scope,
        method: v.method,
        contactSnapshot: p.phone.trim() || null,
        status: "active" as const,
        consentVersion: REPORT_DELIVERY_CONSENT.version,
        consentText: REPORT_DELIVERY_CONSENT.text,
        signerType: v.signerType,
        signerName: v.signerName,
        guardianRelationship: v.guardianRelationship,
        guardianReason: v.guardianReason,
        patientAgeAtSigning: v.patientAgeAtSigning,
        lacksCapacity: v.lacksCapacity,
        signedAt: v.signedAt,
        attestedBy: frontDesk.id,
      };
    })
  );

  /* ── Structured allergies ──────────────────────────────────────────────── */
  type AllergyRow = typeof s.patientAllergy.$inferInsert;
  const allergies: AllergyRow[] = [];
  for (const p of patients) {
    const text = (p.allergies ?? "").trim();
    const conv = CONVERSIONS[text];
    if (!conv) continue;
    // Converted by a doctor at a later visit, and verified as they convert it.
    const at = toMinute(latest(new Date(p.createdAt.getTime() + 2 * DAY), new Date(now.getTime() - 40 * DAY)));
    const onset = conv.onsetYearsAgo ? isoDay(new Date(now.getFullYear() - conv.onsetYearsAgo, 5, 15)) : "";
    const a = must(
      validateAllergy({ allergyType: conv.allergyType, substance: text, reaction: conv.reaction, severity: conv.severity, onsetDate: onset, source: "legacy_registration", reportedByName: "", notes: "" }, at, { allowLegacy: true }),
      `${p.name}'s allergy`
    );
    allergies.push({
      patientId: p.id, createdAt: at, createdBy: doctor.id, allergyType: a.allergyType, substance: a.substance, substanceKey: a.substanceKey,
      reaction: a.reaction, severity: a.severity, onsetDate: a.onsetDate, status: "active", source: "legacy_registration", reportedByName: null,
      verification: "verified", verifiedBy: doctor.id, verifiedAt: at, doctorNotes: null, legacyTextSnapshot: text,
    });
  }
  for (const [k, r] of REPORTED_SINCE.entries()) {
    const p = patientNamed(r.patient);
    const at = toMinute(latest(new Date(p.createdAt.getTime() + 3 * DAY), new Date(now.getTime() - (12 + k * 9) * DAY)));
    const a = must(validateAllergy({ ...r.input, reportedByName: r.input.reportedByName ?? "", notes: r.input.notes ?? "" }, at), `${p.name}'s allergy`);
    allergies.push({
      patientId: p.id, createdAt: at, createdBy: nurse.id, allergyType: a.allergyType, substance: a.substance, substanceKey: a.substanceKey,
      reaction: a.reaction, severity: a.severity, onsetDate: a.onsetDate, status: "active", source: a.source, reportedByName: a.reportedByName,
      verification: r.verified ? "verified" : "unverified", verifiedBy: r.verified ? doctor.id : null, verifiedAt: r.verified ? new Date(at.getTime() + 30 * MIN) : null,
      doctorNotes: a.notes,
    });
  }
  if (allergies.length) await db.insert(s.patientAllergy).values(allergies);

  /* ── Medication history ────────────────────────────────────────────────── */
  const meds = MEDICATIONS.map((m, k) => {
    const p = patientNamed(m.patient);
    const at = toMinute(latest(new Date(p.createdAt.getTime() + 25 * MIN), new Date(now.getTime() - (20 + k * 5) * DAY)));
    const start = isoDay(new Date(now.getFullYear() - m.startYearsAgo, (k * 3) % 12, 10));
    const end = m.stopped ? isoDay(new Date(now.getFullYear() - 1, 2, 1)) : "";
    const input: MedicationInput = { drugName: m.drug, dose: m.dose, frequency: m.frequency, route: "oral", startDate: start, endDate: end, prescriberText: m.prescriber, source: "patient" };
    const v = must(validateMedication(input, at), `${p.name}'s ${m.drug}`);
    return {
      patientId: p.id, createdAt: at, createdBy: k % 2 === 0 ? frontDesk.id : nurse.id, drugName: v.drugName, dose: v.dose, frequency: v.frequency, route: v.route,
      startDate: v.startDate, endDate: v.endDate, prescriberText: v.prescriberText,
      status: m.stopped ? ("discontinued" as const) : ("current" as const), discontinuedReason: m.stopped ?? null, source: v.source,
      verification: m.verified ? ("verified" as const) : ("unverified" as const), verifiedBy: m.verified ? doctor.id : null, verifiedAt: m.verified ? new Date(at.getTime() + 45 * MIN) : null,
    };
  });
  await db.insert(s.medicationHistory).values(meds);

}

/** A decision form as the consent screen posts it. */
function decisionFor(
  decision: "accept" | "decline",
  f: Partial<{ signerType: string; signerName: string; guardianRelationship: string; guardianReason: string; witnessName: string; signedAt: string; paperFormRef: string; declineReason: string }>
) {
  return {
    decision,
    version: GENERAL_CONSENT.version,
    signerType: f.signerType ?? "",
    signerName: f.signerName ?? "",
    guardianRelationship: f.guardianRelationship ?? "",
    guardianReason: f.guardianReason ?? "",
    cannotConsent: "",
    ageConfirmed: "on",
    witnessName: f.witnessName ?? "",
    signedAt: f.signedAt ?? "",
    paperFormRef: f.paperFormRef ?? "",
    attested: "on",
    declineReason: f.declineReason ?? "",
    scope: Object.fromEntries(GENERAL_SCOPE.map((x) => [x.key, decision === "accept" ? "on" : ""])),
  };
}
