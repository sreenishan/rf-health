import type { ClinicalTemplate } from "./types";
import generalConsultation from "./general-consultation.json";
import generalMedicine from "./general-medicine.json";
import orthopaedics from "./orthopaedics.json";
import obstetricsGynaecology from "./obstetrics-gynaecology.json";
import paediatrics from "./paediatrics.json";
import { DISCHARGE_TEMPLATE } from "./discharge-summary";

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
];

const TEMPLATES: Record<string, ClinicalTemplate> = Object.fromEntries(
  [
    ...NOTE_TEMPLATES,
    // Not specialty-scoped. Registered so a saved discharge note resolves its
    // title anywhere a screen looks up `clinical_note.templateKey`.
    DISCHARGE_TEMPLATE,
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
