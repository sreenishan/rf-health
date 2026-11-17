/**
 * Clinical note templates (§3). JSON files describing sections and fields: one
 * specialty-neutral consultation template plus the templates some specialties
 * have of their own. Which template a specialty writes its notes in is set in
 * Masters, Specialties. One generic renderer reads them all; there is no
 * template editor and no schema builder.
 *
 * Each template carries a `version` (Specialty EMR Phase 1): its content is
 * hashed and recorded per version in ./versions.ts, and a signed note keeps
 * the definition it was written in (`clinical_note.template_version_id`). A
 * change to a template is a version bump that only ADDS fields: an existing
 * field key is never removed or renamed, so notes signed before still read.
 */

export type FieldType = "text" | "textarea" | "select" | "number";

export interface TemplateField {
  /** Stable key. Becomes the property name in `clinical_note.payload`. */
  key: string;
  label: string;
  type: FieldType;
  /** Columns out of 12 this field occupies. Defaults to 6. */
  span?: number;
  /**
   * Columns out of 12 the field takes in the note form, where its prompt or its
   * longest choice needs more room than `span` (which the signed note and its
   * print keep). The form is narrowest at 1280px, where the note column leaves
   * about 487px for fields: a select or a one-line field cannot wrap, so it is
   * set wide enough to show its whole prompt and every choice (UI-03). Unset:
   * the form uses `span`.
   */
  formSpan?: number;
  options?: string[];
  placeholder?: string;
  required?: boolean;
  /**
   * Normal examination findings for a text or textarea field. Never pre-filled:
   * the form offers a "Normal" button beside the field, and the text goes in
   * only when the clinician clicks it (owner decision: nothing clinical is in a
   * new note unless the clinician typed it or chose it). Templates carry no
   * default values at all; `assertNoPrefill` in ./index refuses one.
   */
  normalText?: string;
  /** A number field's lowest and highest accepted value (checked by the server when the note is signed). */
  min?: number;
  max?: number;
  /** A number field that takes whole numbers only (a count, a score). */
  integer?: boolean;
  /**
   * A text field holding a lens power in dioptres ("+1.25", "-0.50", "0.00"):
   * the server accepts a signed number in 0.25 steps between `min` and `max`
   * and stores it with its sign and two decimals.
   */
  format?: "dioptre";
}

export interface TemplateSection {
  title: string;
  fields: TemplateField[];
}

export interface ClinicalTemplate {
  /**
   * The template's header note, e.g. that a draft clinical template must be
   * reviewed by a qualified clinician of its specialty before production use.
   * Never shown on a note; part of the content its version hash covers.
   */
  $comment?: string;
  key: string;
  /**
   * The template's version, 1 or more. Bumped with every change to its content;
   * the content hash of each version is recorded in ./versions.ts and checked
   * when the registry loads (`assertTemplateVersion`).
   */
  version: number;
  /**
   * The specialty the template was written for, or "All" for a specialty-neutral
   * one. Informational only: the Specialties master decides who uses it.
   */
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
