import { findTemplate } from "./index";
import type { ClinicalTemplate } from "./types";

/**
 * The template a saved note reads in (Specialty EMR Phase 1): the definition
 * it was signed in when it has one (`clinical_note.template_version_id`, read
 * from clinical_template_version by `storedTemplates` in
 * @/lib/template-versions), else the current template with its key (a note
 * from before 0019), else `fallback` (the visit's template, for a key the code
 * no longer has). Pure, so the rule is checked without a database.
 */
export function noteTemplateOf(
  n: { templateKey: string; templateVersionId: number | null },
  stored: Map<number, ClinicalTemplate>,
  fallback: ClinicalTemplate
): ClinicalTemplate {
  return (n.templateVersionId != null ? stored.get(n.templateVersionId) : undefined) ?? findTemplate(n.templateKey) ?? fallback;
}
