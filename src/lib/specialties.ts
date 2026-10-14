import "server-only";
import { cache } from "react";
import { and, asc, eq, ne } from "drizzle-orm";
import { clinicalNote, db, specialty, type Specialty } from "@/lib/db";
import {
  DISCHARGE_TEMPLATE_KEY,
  GENERIC_TEMPLATE_KEY,
  composeNotePayload,
  findTemplate,
  getTemplate,
  isNoteTemplateKey,
  parseSpecialtyFields,
  readShownFields,
  type ClinicalTemplate,
  type ComposedNote,
  type SpecialtySection,
} from "@/lib/templates";

/**
 * Specialties, read from the Specialties master (migration 0009). The shared
 * modules (patients, appointments, the EMR, prescriptions, investigations)
 * never name a specialty: they ask here which template a visit's notes use and
 * whether its specialty performs surgery.
 *
 * Records file a specialty by name (`department` on consultant, encounter and
 * appointment), so every lookup is by name. One read per request, shared by
 * every call below.
 */
const allSpecialties = cache(
  async (): Promise<Specialty[]> => await db.select().from(specialty).orderBy(asc(specialty.id))
);

/** Every specialty in master order (the order they were added), or only the active ones. */
export async function getSpecialties({ activeOnly = false }: { activeOnly?: boolean } = {}): Promise<Specialty[]> {
  const rows = await allSpecialties();
  return activeOnly ? rows.filter((s) => s.active) : rows;
}

/** The specialty with this exact name, active or not. */
export async function getSpecialty(name: string): Promise<Specialty | undefined> {
  return (await allSpecialties()).find((s) => s.name === name);
}

/**
 * Is this specialty offered for new bookings and new consultants? Only an
 * active specialty in the master is. Records already filed under an inactive
 * or unknown one keep it; only new ones are refused.
 */
export async function specialtyIsActive(department: string): Promise<boolean> {
  return (await getSpecialty(department))?.active ?? false;
}

/**
 * What a booking screen offers: the active specialties, in master order, that
 * have at least one of these consultants (a specialty with nobody to see would
 * be a dead end).
 */
export async function bookableSpecialties(consultants: { department: string }[]): Promise<string[]> {
  const staffed = new Set(consultants.map((c) => c.department));
  return (await getSpecialties({ activeOnly: true })).map((s) => s.name).filter((n) => staffed.has(n));
}

/**
 * The note template a NEW note in this department starts from: the specialty's
 * own template while it is active and the template is registered, otherwise the
 * generic consultation template (an unknown name, a deactivated specialty).
 */
export async function templateKeyFor(department: string): Promise<string> {
  const s = await getSpecialty(department);
  return s && s.active && isNoteTemplateKey(s.templateKey) ? s.templateKey : GENERIC_TEMPLATE_KEY;
}

export async function templateFor(department: string): Promise<ClinicalTemplate> {
  return getTemplate(await templateKeyFor(department));
}

/** Does this department's specialty perform surgery? False for an unknown name. */
export async function performsSurgery(department: string): Promise<boolean> {
  return (await getSpecialty(department))?.performsSurgery ?? false;
}

/**
 * Sort key that groups by specialty in master order; names not in the master
 * sort last.
 */
export async function specialtyRank(): Promise<(department: string) => number> {
  const names = (await allSpecialties()).map((s) => s.name);
  return (department) => {
    const i = names.indexOf(department);
    return i === -1 ? names.length : i;
  };
}

type NoteKey = { templateKey: string; createdAt: Date; id: number };

/**
 * The template an encounter's consultation and round notes are written in.
 *
 * Once a note exists, the encounter keeps the template that note was written
 * with, so changing a specialty's template in the master never changes how a
 * saved note reads, or which sections its later round notes use. Before the
 * first note it is the specialty's current template.
 *
 * Pass the encounter's notes when the caller has already read them.
 */
export async function encounterNoteTemplate(
  encounter: { id: number; department: string },
  notes?: NoteKey[]
): Promise<ClinicalTemplate> {
  const rows =
    notes ??
    (await db
      .select({ templateKey: clinicalNote.templateKey, createdAt: clinicalNote.createdAt, id: clinicalNote.id })
      .from(clinicalNote)
      .where(and(eq(clinicalNote.encounterId, encounter.id), ne(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY))));
  const firstNote = rows
    .filter((n) => n.templateKey !== DISCHARGE_TEMPLATE_KEY)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id - b.id)[0];
  const pinned = firstNote ? findTemplate(firstNote.templateKey) : undefined;
  return pinned ?? (await templateFor(encounter.department));
}

/* ── Specialty fields ────────────────────────────────────────────────────── */

/**
 * The section a NEW consultation or round note on a visit in this department
 * adds after its template's sections: the specialty's active fields, titled
 * with its name. None while the specialty is inactive (its new notes use the
 * general consultation template, see `templateKeyFor`), for an unknown name,
 * or when it has no active fields.
 *
 * Unlike the template, this is never pinned to the visit's first note: each
 * note asks for the fields as the master holds them when it is written, and
 * keeps a snapshot of exactly those (see `composeNotePayload`).
 */
export async function noteSpecialtySection(department: string): Promise<SpecialtySection | null> {
  const s = await getSpecialty(department);
  if (!s?.active) return null;
  const fields = parseSpecialtyFields(s.templateFields).filter((f) => f.active);
  return fields.length > 0 ? { title: s.name, fields } : null;
}

/**
 * The payload a consultation or round note on a visit in this department is
 * saved with: the template values its form posted, the specialty field values,
 * and the snapshot of the specialty field definitions the form showed.
 *
 * `shownRaw` is the form's `SHOWN_FIELDS_INPUT`. The master is read as it is
 * now and compared with it: refused, with a message for the clinician, when
 * the fields changed while the form was open (a label, unit, type or list
 * edited, a field added), when a required specialty field is empty, or when a
 * value does not fit its field. So a value is never saved under a definition
 * the clinician did not see, and a field the administrator made required while
 * the form was open is asked for.
 */
export async function composeNoteForDepartment(
  posted: Record<string, string>,
  department: string,
  shownRaw: string
): Promise<ComposedNote> {
  const s = await getSpecialty(department);
  const fields = s ? parseSpecialtyFields(s.templateFields) : [];
  return composeNotePayload(
    posted,
    s && fields.length > 0 ? { title: s.name, fields, asked: s.active } : null,
    readShownFields(shownRaw)
  );
}
