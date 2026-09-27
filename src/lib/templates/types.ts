/**
 * Hardcoded clinical templates (§3). Four JSON files, one per specialty, each
 * describing sections and fields. One generic renderer reads them — there is
 * no versioning, no admin editor, and no schema builder.
 */

export type FieldType = "text" | "textarea" | "select" | "number";

export interface TemplateField {
  /** Stable key. Becomes the property name in `clinical_note.payload`. */
  key: string;
  label: string;
  type: FieldType;
  /** Columns out of 12 this field occupies. Defaults to 6. */
  span?: number;
  options?: string[];
  placeholder?: string;
  required?: boolean;
  /** Pre-filled on a blank form — keeps the demo moving without typing. */
  default?: string;
}

export interface TemplateSection {
  title: string;
  fields: TemplateField[];
}

export interface ClinicalTemplate {
  key: string;
  /** Department this template belongs to — must match DEPARTMENTS exactly. */
  department: string;
  /** Shown as the form's heading, e.g. "General Medicine — Consultation Note". */
  title: string;
  sections: TemplateSection[];
  /** Sections used for an inpatient round note rather than a first consultation. */
  roundSections?: TemplateSection[];
}

/** Every field key across a template, in render order. */
export function templateKeys(t: ClinicalTemplate, mode: "consult" | "round" = "consult"): string[] {
  const sections = mode === "round" ? (t.roundSections ?? t.sections) : t.sections;
  return sections.flatMap((sec) => sec.fields.map((f) => f.key));
}

export function templateSections(
  t: ClinicalTemplate,
  mode: "consult" | "round" = "consult"
): TemplateSection[] {
  return mode === "round" ? (t.roundSections ?? t.sections) : t.sections;
}
