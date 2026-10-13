import "server-only";
import { cache } from "react";
import { and, asc, eq, ne } from "drizzle-orm";
import { clinicalNote, db, specialty, type Specialty } from "@/lib/db";
import {
  DISCHARGE_TEMPLATE_KEY,
  GENERIC_TEMPLATE_KEY,
  findTemplate,
  getTemplate,
  isNoteTemplateKey,
  type ClinicalTemplate,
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
