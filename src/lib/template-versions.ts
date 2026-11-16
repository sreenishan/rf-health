import "server-only";
import { eq, inArray } from "drizzle-orm";
import { clinicalTemplateVersion, db, first } from "@/lib/db";
import { findTemplate, templateHash, type ClinicalTemplate } from "@/lib/templates";

/**
 * Signed notes keep the template definition they were written in (Specialty
 * EMR Phase 1, migration 0019). The signing actions call
 * `templateVersionId` inside their transaction; the screens and prints that
 * read a note call `storedTemplates` once for a page's notes and
 * `noteTemplateOf` per note. A note signed before 0019 (template_version_id
 * NULL) reads in the current template JSON, as before.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The id of this definition's `clinical_template_version` row, written the
 * first time a note is signed in it. Runs on the signing transaction, so the
 * row and the note commit together. Two signatures at once both end on the one
 * row: the second insert waits for the first and then does nothing.
 */
export async function templateVersionId(tx: Tx, t: ClinicalTemplate): Promise<number> {
  const contentHash = templateHash(t);
  const inserted = await tx
    .insert(clinicalTemplateVersion)
    .values({ templateKey: t.key, version: t.version, contentHash, definition: t })
    .onConflictDoNothing()
    .returning({ id: clinicalTemplateVersion.id });
  if (inserted[0]) return inserted[0].id;
  const row = await tx
    .select({ id: clinicalTemplateVersion.id })
    .from(clinicalTemplateVersion)
    .where(eq(clinicalTemplateVersion.contentHash, contentHash))
    .then(first);
  // Only when another definition already holds this key and version: a
  // template edited without a version bump that slipped past the load check.
  if (!row) throw new Error(`Template ${t.key} version ${t.version} is stored with different content.`);
  return row.id;
}

/** A stored definition, read defensively: only an object with sections is a template. */
function asTemplate(definition: unknown): ClinicalTemplate | null {
  const t = definition as ClinicalTemplate | null;
  return t && typeof t === "object" && typeof t.key === "string" && Array.isArray(t.sections) ? t : null;
}

/** The stored definitions these notes were signed in, by id (one read for a page's notes). */
export async function storedTemplates(
  notes: { templateVersionId: number | null }[]
): Promise<Map<number, ClinicalTemplate>> {
  const ids = [...new Set(notes.map((n) => n.templateVersionId).filter((id): id is number => typeof id === "number"))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: clinicalTemplateVersion.id, definition: clinicalTemplateVersion.definition })
    .from(clinicalTemplateVersion)
    .where(inArray(clinicalTemplateVersion.id, ids));
  const out = new Map<number, ClinicalTemplate>();
  for (const r of rows) {
    const t = asTemplate(r.definition);
    if (t) out.set(r.id, t);
  }
  return out;
}

/**
 * The template a saved note reads in: the definition it was signed in when it
 * has one, else the current template with its key, else `fallback` (the
 * visit's template, for a key the code no longer has).
 */
export function noteTemplateOf(
  n: { templateKey: string; templateVersionId: number | null },
  stored: Map<number, ClinicalTemplate>,
  fallback: ClinicalTemplate
): ClinicalTemplate {
  return (n.templateVersionId != null ? stored.get(n.templateVersionId) : undefined) ?? findTemplate(n.templateKey) ?? fallback;
}
