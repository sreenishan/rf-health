import type { ClinicalTemplate } from "./types";
import generalConsultation from "./general-consultation.json";
import generalMedicine from "./general-medicine.json";
import orthopaedics from "./orthopaedics.json";
import obstetricsGynaecology from "./obstetrics-gynaecology.json";
import paediatrics from "./paediatrics.json";
import ophthalmology from "./ophthalmology.json";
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
