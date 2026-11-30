import type { ClinicalTemplate } from "./types";
import generalConsultation from "./general-consultation.json";
import generalMedicine from "./general-medicine.json";
import orthopaedics from "./orthopaedics.json";
import obstetricsGynaecology from "./obstetrics-gynaecology.json";
import paediatrics from "./paediatrics.json";
import ophthalmology from "./ophthalmology.json";
import cardiology from "./cardiology.json";
import ent from "./ent.json";
import generalSurgery from "./general-surgery.json";
import dermatology from "./dermatology.json";
import neurology from "./neurology.json";
import nephrology from "./nephrology.json";
import gastroenterology from "./gastroenterology.json";
import pulmonology from "./pulmonology.json";
import endocrinology from "./endocrinology.json";
import rheumatology from "./rheumatology.json";
import medicalOncology from "./medical-oncology.json";
import psychiatry from "./psychiatry.json";
import urology from "./urology.json";
import dental from "./dental.json";
import anaesthesiology from "./anaesthesiology.json";
import physiotherapy from "./physiotherapy.json";
import generalMedicineV1 from "./v1/general-medicine.json";
import orthopaedicsV1 from "./v1/orthopaedics.json";
import obstetricsGynaecologyV1 from "./v1/obstetrics-gynaecology.json";
import paediatricsV1 from "./v1/paediatrics.json";
import { DISCHARGE_TEMPLATE } from "./discharge-summary";
import { SPECIALTY_FIELD_KEY_PREFIX } from "./specialty-fields";
import { assertTemplateVersion } from "./version";

/**
 * The specialty-neutral consultation template. Any specialty without a template
 * of its own uses it, and so does a visit whose specialty is unknown or has
 * been deactivated (see `templateKeyFor` in `@/lib/specialties`).
 */
export const GENERIC_TEMPLATE_KEY = "general-consultation";

/**
 * Templates a specialty can write its consultation and ward-round notes in.
 * Which one a specialty uses is data (Masters, Specialties), never code.
 */
const NOTE_TEMPLATES: ClinicalTemplate[] = [
  generalConsultation as ClinicalTemplate,
  generalMedicine as ClinicalTemplate,
  orthopaedics as ClinicalTemplate,
  obstetricsGynaecology as ClinicalTemplate,
  paediatrics as ClinicalTemplate,
  // Specialty EMR Phase 3: a draft, to be reviewed by an ophthalmologist before production use.
  ophthalmology as ClinicalTemplate,
  // Owner request, 30 Nov 2026 (migration 0036): drafts, each to be reviewed by
  // a consultant of its specialty before production use.
  cardiology as ClinicalTemplate,
  ent as ClinicalTemplate,
  generalSurgery as ClinicalTemplate,
  dermatology as ClinicalTemplate,
  // Owner request, 30 Nov 2026 (migration 0037): every clinical department its
  // own template; drafts, each to be reviewed by a consultant of its specialty
  // (a dental surgeon, a physiotherapist) before production use.
  neurology as ClinicalTemplate,
  nephrology as ClinicalTemplate,
  gastroenterology as ClinicalTemplate,
  pulmonology as ClinicalTemplate,
  endocrinology as ClinicalTemplate,
  rheumatology as ClinicalTemplate,
  medicalOncology as ClinicalTemplate,
  psychiatry as ClinicalTemplate,
  urology as ClinicalTemplate,
  dental as ClinicalTemplate,
  anaesthesiology as ClinicalTemplate,
  physiotherapy as ClinicalTemplate,
].map((t) => assertTemplateVersion(assertNoPrefill(t)));

/**
 * Owner decision: a new note holds nothing clinical that the clinician did not
 * type or choose. A field may offer normal findings (`normalText`, a text or
 * textarea field only, inserted when the clinician clicks "Normal") but never
 * a default value. Checked when the registry loads, so a template that brings
 * a default back fails loudly instead of quietly pre-filling notes. Keys
 * starting with "_" or "sf_" are reserved for specialty fields and their
 * snapshot (see ./specialty-fields).
 */
function assertNoPrefill(t: ClinicalTemplate): ClinicalTemplate {
  for (const section of [...t.sections, ...(t.roundSections ?? [])]) {
    for (const f of section.fields) {
      if ("default" in f) {
        throw new Error(`Template ${t.key}, field ${f.key}: templates may not pre-fill a value.`);
      }
      if (f.normalText !== undefined && f.type !== "text" && f.type !== "textarea") {
        throw new Error(`Template ${t.key}, field ${f.key}: only text fields offer normal findings.`);
      }
      if (f.key.startsWith("_") || f.key.startsWith(SPECIALTY_FIELD_KEY_PREFIX)) {
        throw new Error(`Template ${t.key}, field ${f.key}: that key prefix is reserved.`);
      }
    }
  }
  return t;
}

const TEMPLATES: Record<string, ClinicalTemplate> = Object.fromEntries(
  [
    ...NOTE_TEMPLATES,
    // Not specialty-scoped. Registered so a saved discharge note resolves its
    // title anywhere a screen looks up `clinical_note.templateKey`.
    assertTemplateVersion(assertNoPrefill(DISCHARGE_TEMPLATE)),
  ].map((t) => [t.key, t])
);

export function getTemplate(key: string): ClinicalTemplate {
  const t = TEMPLATES[key];
  if (!t) throw new Error(`Unknown clinical template: ${key}`);
  return t;
}

/** The registered template with this key, or undefined (a key from older data). */
export function findTemplate(key: string): ClinicalTemplate | undefined {
  return TEMPLATES[key];
}

/**
 * Version 1 of each template whose current version is later (Specialty EMR
 * Phase 3 bumped four). Exactly the definitions in use before 0019, with
 * `"version": 1` added, so their hashes are the version-1 entries in
 * ./versions.ts (checked here when the registry loads). A note signed before
 * 0019 stores no definition (template_version_id NULL) and was written in
 * these, so it reads in them, never in a later version that moved its fields.
 * Never edit these files.
 */
const FIRST_VERSIONS: Record<string, ClinicalTemplate> = Object.fromEntries(
  [generalMedicineV1, orthopaedicsV1, obstetricsGynaecologyV1, paediatricsV1]
    .map((t) => assertTemplateVersion(assertNoPrefill(t as ClinicalTemplate)))
    .map((t) => {
      if (t.version !== 1) throw new Error(`Template ${t.key}: ./v1 holds version 1 only.`);
      return [t.key, t];
    })
);

/**
 * The definition a note signed before 0019 (no stored definition) was written
 * in: version 1 of its key. A template that had no version 1 before 0019
 * (Ophthalmology, new with Phase 3, and those added on 30 Nov 2026:
 * Cardiology, ENT, General Surgery, Dermatology, and the twelve of 0037)
 * reads in its current version. Undefined
 * for a key the code no longer has.
 */
export function firstVersionTemplate(key: string): ClinicalTemplate | undefined {
  const current = TEMPLATES[key];
  if (current?.version === 1) return current;
  return FIRST_VERSIONS[key] ?? current;
}

/** The keys whose version 1 is kept in ./v1 (for the rules specs). */
export function firstVersionKeys(): string[] {
  return Object.keys(FIRST_VERSIONS);
}

/** Can a specialty be set to write its notes in this template? */
export function isNoteTemplateKey(key: string): boolean {
  return NOTE_TEMPLATES.some((t) => t.key === key);
}

/** The note templates as choices for the Specialties master, generic first. */
export function noteTemplateOptions(): { key: string; label: string }[] {
  return NOTE_TEMPLATES.map((t) => ({
    key: t.key,
    label: t.key === GENERIC_TEMPLATE_KEY ? `${t.title} (any specialty)` : t.title,
  }));
}

export * from "./types";
export * from "./discharge-summary";
export * from "./specialty-fields";
export * from "./validate";
export { assertTemplateVersion, templateHash } from "./version";
