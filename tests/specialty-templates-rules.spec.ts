import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  GENERIC_TEMPLATE_KEY,
  checkTemplateValues,
  firstVersionKeys,
  firstVersionTemplate,
  getTemplate,
  isNoteTemplateKey,
  noteTemplateOptions,
  templateHash,
  templateSections,
  type ClinicalTemplate,
} from "../src/lib/templates";
import { TEMPLATE_VERSION_HASHES } from "../src/lib/templates/versions";
import { noteTemplateOf } from "../src/lib/templates/stored";
import { findNoteDiagnosis, findNoteField } from "../src/app/(app)/doctor/_lib/notes";
import { SEED_SPECIALTIES, SEED_TEMPLATE } from "../src/lib/seed/specialties";

/**
 * The specialty templates of 30 Nov 2026 (owner requests), each a draft
 * consultation and ward-round template of its own, wired in as Ophthalmology
 * was (0021): registered and versioned, offered in Masters, Specialties,
 * seeded (with consultants, their doctor logins and a consultation tariff
 * each) and added to an existing database inactive by a data-only migration.
 *
 * - Migration 0036: Cardiology, ENT, General Surgery and Dermatology.
 * - Migration 0037 (every clinical department its own template): Neurology,
 *   Nephrology, Gastroenterology, Pulmonology, Endocrinology, Rheumatology,
 *   Medical Oncology, Psychiatry, Urology, Dental, Anaesthesiology and
 *   Physiotherapy; two demo consultants for each, and a second for each of
 *   the four of 0036.
 *
 * Pure: no page, no server, no database.
 */

const REPO = path.resolve(__dirname, "..");
// Normalised: the Windows working copy may be CRLF.
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");

type New = { name: string; key: string; surgery: boolean; reviewer: string };

/** Migration 0036's four. */
const NEW_0036: New[] = [
  { name: "Cardiology", key: "cardiology", surgery: false, reviewer: "cardiologist" },
  { name: "ENT", key: "ent", surgery: true, reviewer: "otorhinolaryngologist" },
  { name: "General Surgery", key: "general-surgery", surgery: true, reviewer: "general surgeon" },
  { name: "Dermatology", key: "dermatology", surgery: false, reviewer: "dermatologist" },
];
/**
 * Migration 0037's twelve. Urology and Dental (its oral and maxillofacial
 * surgeon) operate in theatre, so they perform surgery (the surgery planning
 * list); the others' procedures (endoscopy, dialysis access, chemotherapy,
 * anaesthesia itself) are not planned as surgeries of their own.
 */
const NEW_0037: New[] = [
  { name: "Neurology", key: "neurology", surgery: false, reviewer: "neurologist" },
  { name: "Nephrology", key: "nephrology", surgery: false, reviewer: "nephrologist" },
  { name: "Gastroenterology", key: "gastroenterology", surgery: false, reviewer: "gastroenterologist" },
  { name: "Pulmonology", key: "pulmonology", surgery: false, reviewer: "pulmonologist" },
  { name: "Endocrinology", key: "endocrinology", surgery: false, reviewer: "endocrinologist" },
  { name: "Rheumatology", key: "rheumatology", surgery: false, reviewer: "rheumatologist" },
  { name: "Medical Oncology", key: "medical-oncology", surgery: false, reviewer: "medical oncologist" },
  { name: "Psychiatry", key: "psychiatry", surgery: false, reviewer: "psychiatrist" },
  { name: "Urology", key: "urology", surgery: true, reviewer: "urologist" },
  { name: "Dental", key: "dental", surgery: true, reviewer: "dental surgeon" },
  { name: "Anaesthesiology", key: "anaesthesiology", surgery: false, reviewer: "anaesthesiologist" },
  { name: "Physiotherapy", key: "physiotherapy", surgery: false, reviewer: "physiotherapist" },
];
/** All sixteen, in the order they were added. */
const NEW = [...NEW_0036, ...NEW_0037];
const EARLIER = ["General Medicine", "Orthopaedics", "Obstetrics & Gynaecology", "Paediatrics", "Ophthalmology"];

const allFields = (t: ClinicalTemplate) => [...t.sections, ...(t.roundSections ?? [])].flatMap((s) => s.fields);

/* ── The registry ────────────────────────────────────────────────────────── */

test("the sixteen are registered note templates at version 1, each hash recorded, offered after the earlier ones", () => {
  const keys = noteTemplateOptions().map((o) => o.key);
  expect(keys).toEqual([
    GENERIC_TEMPLATE_KEY,
    "general-medicine",
    "orthopaedics",
    "obstetrics-gynaecology",
    "paediatrics",
    "ophthalmology",
    ...NEW.map((n) => n.key),
  ]);
  for (const n of NEW) {
    const t = getTemplate(n.key);
    expect(t.key, n.key).toBe(n.key);
    expect(isNoteTemplateKey(n.key), n.key).toBe(true);
    expect(t.version, n.key).toBe(1);
    expect(TEMPLATE_VERSION_HASHES[n.key], n.key).toEqual({ 1: templateHash(t) });
    expect(t.department, n.key).toBe(n.name);
    expect(t.title, n.key).toBe(`${n.name} Consultation Note`);
    expect(noteTemplateOptions().find((o) => o.key === n.key)?.label, n.key).toBe(t.title);
    expect(t.$comment, n.key).toBe(`Draft clinical template: must be reviewed and approved by a qualified ${n.reviewer} before production use.`);
    // New, so no frozen version 1 copy: a note from before 0019 cannot be in it, and it reads in its current version.
    expect(firstVersionKeys(), n.key).not.toContain(n.key);
    expect(firstVersionTemplate(n.key), n.key).toBe(t);
    expect(noteTemplateOf({ templateKey: n.key, templateVersionId: null }, new Map()), n.key).toBe(t);
  }
  // Registered in src/lib/templates/index.ts in the same order, each from its own file.
  const index = read("src/lib/templates/index.ts");
  for (const n of NEW) expect(index, n.key).toContain(`from "./${n.key}.json";`);
});

test("each has the agreed sections, a ward-round form, and fields in the house vocabulary", () => {
  const SECTIONS: Record<string, string[]> = {
    cardiology: ["Presenting Complaint", "Cardiac History & Risk Factors", "General & CVS Examination", "Investigations", "Assessment & Plan"],
    ent: ["Presenting Complaint", "Ear", "Nose & Paranasal Sinuses", "Throat & Neck", "Assessment & Plan"],
    "general-surgery": ["Presenting Complaint", "History", "General Examination", "Local / Abdominal Examination", "Lump / Ulcer Examination", "Investigations", "Assessment & Plan"],
    dermatology: ["Presenting Complaint", "History", "Lesion Examination", "Hair, Nails & Mucosa", "Special Tests", "Assessment & Plan"],
    neurology: ["Presenting Complaint", "History", "Neurological Examination", "Investigations", "Assessment & Plan"],
    nephrology: ["Presenting Complaint", "History", "Examination", "Investigations", "Dialysis", "Assessment & Plan"],
    gastroenterology: ["Presenting Complaint", "History", "Examination", "Investigations", "Assessment & Plan"],
    pulmonology: ["Presenting Complaint", "History", "Examination", "Investigations", "Assessment & Plan"],
    endocrinology: ["Presenting Complaint", "History", "Examination", "Investigations", "Assessment & Plan"],
    rheumatology: ["Presenting Complaint", "History", "Examination", "Investigations", "Assessment & Plan"],
    "medical-oncology": ["Presenting Complaint", "Cancer History", "Current Status", "Examination", "Investigations", "Treatment Plan", "Assessment & Plan"],
    psychiatry: ["Presenting Complaint", "History", "Mental Status Examination", "Risk Assessment", "Rating Scales", "Assessment & Plan"],
    urology: ["Presenting Complaint", "History", "Examination", "Investigations", "Assessment & Plan"],
    dental: ["Presenting Complaint", "History", "Extra-oral & Intra-oral Examination", "Teeth", "Investigations", "Assessment & Plan"],
    anaesthesiology: ["Planned Procedure", "History", "Airway & Examination", "Investigations", "Assessment & Plan"],
    physiotherapy: ["Presenting Complaint", "History", "Assessment", "Goals", "Assessment & Plan"],
  };
  expect(Object.keys(SECTIONS)).toEqual(NEW.map((n) => n.key));
  for (const n of NEW) {
    const t = getTemplate(n.key);
    expect(t.sections.map((s) => s.title), n.key).toEqual(SECTIONS[n.key]);
    expect(t.roundSections?.map((s) => s.title), n.key).toEqual(["Progress", "Examination", "Plan"]);
    for (const mode of ["consult", "round"] as const) {
      const fields = templateSections(t, mode).flatMap((s) => s.fields);
      const keys = fields.map((f) => f.key);
      expect(new Set(keys).size, `${n.key} ${mode}: keys unique`).toBe(keys.length);
      // Two fields with one label read the same on the signed note and to a screen reader (General Surgery had two "Tenderness").
      const labels = fields.map((f) => f.label);
      expect(new Set(labels).size, `${n.key} ${mode}: labels unique`).toBe(labels.length);
      expect(keys, `${n.key} ${mode}`).toContain("plan");
    }
    for (const s of [...t.sections, ...(t.roundSections ?? [])]) expect(s.fields.length, `${n.key} › ${s.title}`).toBeGreaterThan(0);
    for (const f of allFields(t)) {
      const where = `${n.key} › ${f.key}`;
      expect(f.key, where).toMatch(/^[a-z][a-z0-9_]*$/);
      expect(["text", "textarea", "select", "number"], where).toContain(f.type);
      expect(Number.isInteger(f.span) && f.span! >= 1 && f.span! <= 12, `${where}: span`).toBe(true);
      if (f.formSpan !== undefined) expect(Number.isInteger(f.formSpan) && f.formSpan >= 1 && f.formSpan <= 12, `${where}: formSpan`).toBe(true);
      expect(f.label.trim(), where).not.toBe("");
      expect(f.label, `${where}: no em dash in UI text`).not.toContain("—");
      if (f.type === "select") {
        expect(f.options?.length ?? 0, `${where}: options`).toBeGreaterThanOrEqual(2);
        expect(new Set(f.options).size, `${where}: options unique`).toBe(f.options!.length);
        for (const o of f.options!) expect(o, `${where}: no em dash in UI text`).not.toContain("—");
      } else {
        expect(f.options, `${where}: options only on a list`).toBeUndefined();
      }
      if (f.type === "number") {
        expect(typeof f.min === "number" && typeof f.max === "number" && f.min < f.max, `${where}: a range`).toBe(true);
      } else {
        expect(f.min ?? f.max ?? f.integer, `${where}: a range only on a number`).toBeUndefined();
      }
      expect(f.format, where).toBeUndefined();
    }
  }
});

test("the chief complaint and the diagnosis are required, and the print finds the diagnosis and the plan", () => {
  for (const n of NEW) {
    const t = getTemplate(n.key);
    const required = t.sections.flatMap((s) => s.fields).filter((f) => f.required).map((f) => f.key);
    expect(required, n.key).toEqual(["chief_complaint", "provisional_diagnosis"]);
    expect(t.sections[0].fields[0].key, n.key).toBe("chief_complaint");
    // The prescription quotes "the diagnosis" and "the advice" whatever the template (findNoteDiagnosis,
    // findNoteField /plan|advice/): the first matching field must be the diagnosis and the plan.
    const consult = { chief_complaint: "c", provisional_diagnosis: "d", plan: "p" };
    expect(findNoteDiagnosis(t, consult, "consult"), n.key).toEqual({ label: "Provisional Diagnosis", value: "d" });
    expect(findNoteField(t, consult, "consult", /plan|advice/)?.value, n.key).toBe("p");
    const everyConsultKey = Object.fromEntries(t.sections.flatMap((s) => s.fields).map((f) => [f.key, f.key]));
    expect(findNoteDiagnosis(t, everyConsultKey, "consult")?.value, `${n.key}: no earlier diagnosis field`).toBe("provisional_diagnosis");
    expect(findNoteField(t, everyConsultKey, "consult", /plan|advice/)?.value, `${n.key}: no earlier plan field`).toBe("plan");
    const everyRoundKey = Object.fromEntries((t.roundSections ?? []).flatMap((s) => s.fields).map((f) => [f.key, f.key]));
    expect(findNoteField(t, everyRoundKey, "round", /plan|advice/)?.value, `${n.key}: round plan`).toBe("plan");
    // The medical records coder's keys (CODING_KEYS) the templates share.
    expect(Object.keys(everyConsultKey), n.key).toEqual(expect.arrayContaining(["chief_complaint", "provisional_diagnosis", "past_history"]));
  }
});

test("the server's checks hold each template to its lists and ranges", () => {
  const sign = (key: string, v: Record<string, string>) => checkTemplateValues(getTemplate(key), "consult", v);
  const base = { chief_complaint: "Complaint.", provisional_diagnosis: "Diagnosis." };
  for (const n of NEW) {
    const missing = checkTemplateValues(getTemplate(n.key), "consult", {});
    expect(missing, n.key).toEqual({ ok: false, error: "Enter Chief Complaint and Provisional Diagnosis before signing: they are required." });
    expect(sign(n.key, base), n.key).toEqual({ ok: true, values: base });
  }
  // Every list and every range of the sixteen, in both forms: the first option and the
  // range's ends are accepted; a value off the list, or past either end, is refused.
  for (const n of NEW) {
    const t = getTemplate(n.key);
    for (const mode of ["consult", "round"] as const) {
      const check = (v: Record<string, string>) => checkTemplateValues(t, mode, mode === "consult" ? { ...base, ...v } : v);
      for (const f of templateSections(t, mode).flatMap((s) => s.fields)) {
        const where = `${n.key} ${mode} › ${f.key}`;
        if (f.type === "select") {
          expect(check({ [f.key]: f.options![0] }).ok, where).toBe(true);
          expect(check({ [f.key]: "Not on the list" }), where).toEqual({ ok: false, error: `Choose ${f.label} from its list.` });
        }
        if (f.type === "number") {
          for (const ok of [f.min!, f.max!]) expect(check({ [f.key]: String(ok) }).ok, `${where} = ${ok}`).toBe(true);
          const range = `${f.label} must be between ${f.min} and ${f.max}.`;
          expect(check({ [f.key]: String(f.max! + 1) }), where).toEqual({ ok: false, error: range });
          expect(check({ [f.key]: String(f.min! - 1) }), where).toEqual({ ok: false, error: range });
          if (f.integer) expect(check({ [f.key]: String(f.min! + 0.5) }), where).toEqual({ ok: false, error: `${f.label} must be a whole number.` });
        }
      }
    }
  }
  // Cardiology: NYHA class from its list; EF a whole percentage within range; BP whole mmHg.
  expect(sign("cardiology", { ...base, dyspnoea_nyha: "NYHA II: slight limitation, breathless on ordinary activity", echo_ef: "35", bp_right_systolic: "148", bp_left_systolic: "132" }).ok).toBe(true);
  expect(sign("cardiology", { ...base, dyspnoea_nyha: "Class 5" })).toEqual({ ok: false, error: "Choose Dyspnoea (NYHA Class) from its list." });
  expect(sign("cardiology", { ...base, echo_ef: "92" })).toEqual({ ok: false, error: "Echo: LV Ejection Fraction (%) must be between 5 and 85." });
  expect(sign("cardiology", { ...base, pulse_rate: "72.5" })).toEqual({ ok: false, error: "Pulse Rate (/min) must be a whole number." });
  // ENT: tonsil grade and tuning forks from their lists.
  expect(sign("ent", { ...base, tonsils: "Grade 3: beyond the pillars", right_rinne: "Negative", left_rinne: "Positive", weber: "Lateralised to right" }).ok).toBe(true);
  expect(sign("ent", { ...base, tonsils: "Grade 5" })).toEqual({ ok: false, error: "Choose Tonsils (Grade) from its list." });
  // General Surgery: surgery advised is Yes or No; urgency from its list.
  expect(sign("general-surgery", { ...base, surgery_advised: "Yes", urgency: "Elective", procedure: "Laparoscopic cholecystectomy" }).ok).toBe(true);
  expect(sign("general-surgery", { ...base, surgery_advised: "Maybe" })).toEqual({ ok: false, error: "Choose Surgery Advised from its list." });
  // Dermatology: body surface area 0 to 100 per cent; primary lesion from its list.
  expect(sign("dermatology", { ...base, primary_lesion: "Plaque", bsa_percent: "12.5" }).ok).toBe(true);
  expect(sign("dermatology", { ...base, bsa_percent: "120" })).toEqual({ ok: false, error: "Body Surface Area Involved (%) must be between 0 and 100." });
  // A few of 0037's, as a clinician would fill them (the browser spec signs one note in each).
  expect(sign("neurology", { ...base, gcs_eye: "4", gcs_verbal: "5", gcs_motor: "6", nihss: "6", mrs: "2" }).ok).toBe(true);
  expect(sign("nephrology", { ...base, egfr: "38", ckd_stage: "G3b: 30–44", potassium: "5.2" }).ok).toBe(true);
  expect(sign("psychiatry", { ...base, phq9: "18", gad7: "12", risk_self: "Medium" }).ok).toBe(true);
  expect(sign("urology", { ...base, ipss: "22", pvr: "140", surgery_advised: "Yes" }).ok).toBe(true);
  expect(sign("anaesthesiology", { ...base, asa_status: "ASA II: mild systemic disease", stop_bang: "3" }).ok).toBe(true);
  expect(sign("physiotherapy", { ...base, pain_vas: "6", sessions_per_week: "3", gait: "Antalgic" }).ok).toBe(true);
});

test("ENT examines each ear side by side: every right_ field has its left_ twin, each half a row", () => {
  const fields = getTemplate("ent").sections.flatMap((s) => s.fields);
  const right = fields.filter((f) => f.key.startsWith("right_"));
  expect(right.map((f) => f.key)).toEqual(["right_ear_canal", "right_tympanic_membrane", "right_rinne"]);
  for (const f of right) {
    const twin = fields.find((x) => x.key === `left_${f.key.slice(6)}`);
    expect(twin, `${f.key} has its left-ear twin`).toBeTruthy();
    expect([f.span, twin?.span], f.key).toEqual([6, 6]);
    expect(f.label, f.key).toMatch(/, Right Ear$/);
    expect(twin?.label, f.key).toBe(f.label.replace(/, Right Ear$/, ", Left Ear"));
    expect(twin?.type, f.key).toBe(f.type);
    expect(twin?.options, f.key).toEqual(f.options);
  }
});

/* ── The seed ────────────────────────────────────────────────────────────── */

test("the seed appends the sixteen specialties after the earlier five, with their templates and surgery flags", () => {
  expect(SEED_SPECIALTIES.map((s) => s.name)).toEqual([...EARLIER, ...NEW.map((n) => n.name)]);
  for (const n of NEW) {
    const s = SEED_SPECIALTIES.find((x) => x.name === n.name)!;
    expect(s.templateKey, n.name).toBe(n.key);
    expect(s.performsSurgery, n.name).toBe(n.surgery);
    expect(SEED_TEMPLATE[s.name], n.name).toBe(n.key);
    expect(isNoteTemplateKey(s.templateKey), n.name).toBe(true);
  }
  const index = read("src/lib/seed/index.ts");
  // Added inactive by 0021, 0036 and 0037 (draft templates); the demo turns on every one after the first four.
  expect(index).toContain(".where(inArray(s.specialty.name, SEED_SPECIALTIES.slice(4).map((sp) => sp.name)));");
  expect(SEED_SPECIALTIES.slice(4).map((s) => s.name)).toEqual(["Ophthalmology", ...NEW.map((n) => n.name)]);
  const specialties = read("src/lib/seed/specialties.ts");
  expect(specialties).toContain("drizzle/0036_specialty_templates.sql (the four after it)");
  expect(specialties).toContain("drizzle/0037_all_specialties.sql (the last twelve)");
});

/** The seed's CONSULTANTS, read from its source as written. */
function seededConsultants() {
  const index = read("src/lib/seed/index.ts");
  const block = index.slice(index.indexOf("export const CONSULTANTS"), index.indexOf("] as const;"));
  return [...block.matchAll(/\{ name: "([^"]+)", qualification: "([^"]+)", regNo: "([^"]+)", department: "([^"]+)", photo: ([^ ]+) \}/g)].map((m) => ({
    name: m[1],
    qualification: m[2],
    regNo: m[3],
    department: m[4],
    photo: m[5],
  }));
}

test("demo consultants: one per 0036 specialty, then two per 0037 specialty and a second for each of 0036's, appended so every earlier id stays", () => {
  const consultants = seededConsultants();
  expect(consultants).toHaveLength(42);
  expect(consultants.slice(0, 10).map((c) => c.department)).toEqual([
    "General Medicine", "General Medicine", "Orthopaedics", "Orthopaedics", "Obstetrics & Gynaecology",
    "Obstetrics & Gynaecology", "Paediatrics", "Paediatrics", "Ophthalmology", "Ophthalmology",
  ]);
  expect(consultants.slice(10, 14).map((c) => c.department)).toEqual(NEW_0036.map((n) => n.name));
  expect(consultants.slice(14, 38).map((c) => c.department)).toEqual(NEW_0037.flatMap((n) => [n.name, n.name]));
  expect(consultants.slice(38).map((c) => c.department)).toEqual(NEW_0036.map((n) => n.name));
  // So every specialty of the sixteen has two (the first is the one its browser spec signs in as).
  for (const n of NEW) expect(consultants.filter((c) => c.department === n.name), n.name).toHaveLength(2);
  for (const c of consultants.slice(10)) {
    expect(c.photo, c.name).toBe("null");
    if (c.department === "Physiotherapy") {
      // A physiotherapist is not a registered medical practitioner: no "Dr.", a physiotherapy degree.
      expect(c.name, c.department).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)+$/);
      expect(c.qualification, c.name).toMatch(/^BPT, MPT \(/);
    } else if (c.department === "Dental") {
      expect(c.name, c.department).toMatch(/^Dr\. [A-Z][a-z]+( [A-Z][a-z]+)+$/);
      expect(c.qualification, c.name).toMatch(/^BDS, MDS \(/);
    } else {
      expect(c.name, c.department).toMatch(/^Dr\. [A-Z][a-z]+( [A-Z][a-z]+)+$/);
      expect(c.qualification, c.name).toMatch(/^MBBS, /);
    }
  }
  // Surgeons of the operating specialties hold a surgical degree.
  for (const c of consultants.filter((x) => x.department === "Urology")) expect(c.qualification, c.name).toContain("MS (General Surgery)");
  expect(consultants.filter((x) => x.department === "Dental").map((c) => c.qualification)).toContain("BDS, MDS (Oral & Maxillofacial Surgery)");
  expect(new Set(consultants.map((c) => c.name)).size).toBe(42);
  // Registration numbers: the medical council's house form for doctors, the State Dental Council's for
  // dentists, the State Council for Occupational Therapy and Physiotherapy's for physiotherapists;
  // none shared (the test-data consultants' too), and none in the SMC/7xxxx block test-data keeps for itself.
  for (const c of consultants) {
    const form = c.department === "Dental" ? /^MSDC\/A-\d{5}$/ : c.department === "Physiotherapy" ? /^MSCOTPT\/P-\d{5}$/ : /^SMC\/\d{5}$/;
    expect(c.regNo, c.name).toMatch(form);
    expect(c.regNo, c.name).not.toMatch(/^SMC\/7/);
  }
  const testData = [...read("src/lib/seed/test-data.ts").matchAll(/regNo: "(SMC\/\d{5})"/g)].map((m) => m[1]);
  const regNos = [...consultants.map((c) => c.regNo), ...testData];
  expect(new Set(regNos).size).toBe(regNos.length);
});

test("a doctor login for each new consultant, in their order, appended after the Heads' logins; usernames are first names", () => {
  const index = read("src/lib/seed/index.ts");
  const consultants = seededConsultants();
  const logins = index.slice(index.indexOf("export const MORE_LOGINS"), index.indexOf("/** Bed counts per ward"));
  const rows = [...logins.matchAll(/\{ name: [^,]+, role: "([a-z_]+)", username: "([a-z]+)"(?:, consultant: CONSULTANTS\[(\d+)\]\.name)? \}/g)];
  const last = rows.slice(-32);
  expect(rows[rows.length - 33][2], "appended after the Heads' logins").toBe("rafiq");
  expect(last.map((m) => [m[1], m[3]])).toEqual(consultants.slice(10).map((_, i) => ["doctor", String(10 + i)]));
  expect(last.slice(0, 4).map((m) => m[2])).toEqual(["rajesh", "prashanth", "suresh", "ayesha"]);
  // usernameFor's rule: the first name after any title, lower case.
  for (const [i, m] of last.entries()) {
    const name = consultants[10 + i].name;
    expect(m[2], name).toBe(name.replace(/^(Dr|Sr)\.\s+/, "").split(/\s+/)[0].toLowerCase());
  }
  // Unique across every seeded login, the ten first ones (their first names) included.
  const ten = ["sujatha", "ramesh", "mary", "ravi", "kavitha", "arjun", "deepak", "meera", "priya", "admin"];
  const usernames = [...ten, ...rows.map((m) => m[2])];
  expect(new Set(usernames).size).toBe(usernames.length);
  // Every consultant has exactly one doctor login: so the login page lists 42 demo doctors.
  const linked = rows.filter((m) => m[3] !== undefined).map((m) => Number(m[3]));
  expect([0, ...linked].sort((a, b) => a - b)).toEqual(consultants.map((_, i) => i));
});

test("a consultation tariff for each of the sixteen, inserted by the seed", () => {
  const index = read("src/lib/seed/index.ts");
  // "<Specialty> Consultation" (consultationServiceName in @/lib/billing): one tariff each. Physiotherapy's is
  // the charge for one session, under the same name, so a physiotherapy visit is charged like any other.
  const tariffs = [...index.matchAll(/\{ name: "([^"]+) Consultation", rate: (\d+) \}/g)].map((m) => ({ specialty: m[1], rate: Number(m[2]) }));
  expect(tariffs.map((t) => t.specialty)).toEqual(NEW.map((n) => n.name));
  for (const t of tariffs) expect(t.rate, t.specialty).toBeGreaterThan(0);
  expect(index).toContain('await db.insert(s.service).values(NEW_SPECIALTY_TARIFFS.map((t) => ({ name: t.name, category: "Consultation" as const, rate: t.rate })));');
  const demoServices = [...read("src/lib/seed/demo-data.ts").matchAll(/\{ name: "([^"]+)", category: "Consultation"/g)].map((m) => m[1]);
  for (const t of tariffs) expect(demoServices, t.specialty).not.toContain(`${t.specialty} Consultation`);
});

/* ── Migrations 0036 and 0037 ────────────────────────────────────────────── */

/** The SQL without its comments. */
const code = (sql: string) => sql.replace(/--[^\n]*/g, "").trim();

const MIGRATIONS = [
  { tag: "0036_specialty_templates", idx: 36, prev: "0035_ai_assistants", rows: NEW_0036 },
  { tag: "0037_all_specialties", idx: 37, prev: "0036_specialty_templates", rows: NEW_0037 },
];

for (const m of MIGRATIONS) {
  const n = m.tag.slice(0, 4);

  test(`${n} only inserts its specialties, inactive, as the seed has them, and leaves any on file alone`, () => {
    const body = code(read(`drizzle/${m.tag}.sql`));
    expect(body).not.toMatch(/\b(CREATE|ALTER|DROP|UPDATE|DELETE|TRUNCATE|GRANT|REVOKE|EXECUTE)\b/i);
    expect(body, "no DO block").not.toContain("$$");
    expect(body.match(/\bINSERT INTO\b/g)).toHaveLength(1);
    expect(body).toMatch(/^INSERT INTO "specialty" \("name", "template_key", "performs_surgery", "active"\) VALUES\n/);
    expect(body).toMatch(/\nON CONFLICT DO NOTHING;$/);
    const rows = [...body.matchAll(/\('([^']+)', '([^']+)', (true|false), (true|false)\)/g)].map((r) => ({
      name: r[1],
      key: r[2],
      surgery: r[3] === "true",
      active: r[4] === "true",
    }));
    expect(rows).toEqual(m.rows.map((r) => ({ name: r.name, key: r.key, surgery: r.surgery, active: false })));
    // The same rows as the seed (keep in step).
    for (const r of rows) {
      const s = SEED_SPECIALTIES.find((x) => x.name === r.name);
      expect(s?.templateKey, r.name).toBe(r.key);
      expect(s?.performsSurgery, r.name).toBe(r.surgery);
    }
  });

  test(`${n} is in the journal after ${m.prev.slice(0, 4)} with a snapshot copied from it (data only); its rollback only retires the rows`, () => {
    const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: { idx: number; when: number; tag: string; breakpoints: boolean }[] };
    const at = journal.entries.findIndex((e) => e.tag === m.tag);
    expect(at).toBe(journal.entries.findIndex((e) => e.tag === m.prev) + 1);
    const entry = journal.entries[at];
    expect(entry.idx).toBe(m.idx);
    expect(entry.breakpoints).toBe(true);
    expect(entry.when, `dated after ${m.prev}, so the migrator does not skip it`).toBeGreaterThan(journal.entries[at - 1].when);
    type Snap = { id: string; prevId: string; tables: unknown };
    const prev = JSON.parse(read(`drizzle/meta/${m.prev.slice(0, 4)}_snapshot.json`)) as Snap;
    const snap = JSON.parse(read(`drizzle/meta/${n}_snapshot.json`)) as Snap;
    expect(snap.prevId).toBe(prev.id);
    expect(snap.tables, "schema.ts unchanged").toEqual(prev.tables);

    const down = read(`drizzle/rollback/${m.tag}.down.sql`);
    const body = code(down);
    expect(body).not.toMatch(/\b(CREATE|ALTER|DROP|DELETE|INSERT|TRUNCATE|GRANT|REVOKE)\b/i);
    expect(body.match(/\bUPDATE\b/g)).toHaveLength(1);
    expect(body).toMatch(/^UPDATE "specialty" SET "active" = false\nWHERE \("name", "template_key"\) IN \(/);
    const retired = [...body.matchAll(/\('([^']+)', '([^']+)'\)/g)].map((r) => `${r[1]}|${r[2]}`);
    expect(retired).toEqual(m.rows.map((r) => `${r.name}|${r.key}`));
    expect(down).toContain("DATA LOSS: none.");
  });
}
