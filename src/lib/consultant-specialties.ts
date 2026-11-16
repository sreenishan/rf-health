import "server-only";
import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";
import { consultant, consultantSpecialty, db, specialty, type Consultant } from "@/lib/db";
import { DESIGNATIONS, type Designation } from "@/lib/designations";

/**
 * A consultant's specialties (migration 0020; Specialty EMR Phase 2). A doctor
 * may practise several; one is primary, and `consultant.department` is kept
 * equal to the primary's name. Every screen and action that asks "which
 * specialties can this doctor see patients in" asks here, never
 * `consultant.department` alone.
 *
 * A consultant with no rows in `consultant_specialty` (a department that
 * matched no specialty when 0020 backfilled) keeps their department as their
 * one specialty, as before 0020.
 */

export { DESIGNATIONS, type Designation };

export type ConsultantSpecialtyLink = {
  consultantId: number;
  specialtyId: number;
  name: string;
  isPrimary: boolean;
  /** The link: withdrawn from this consultant when false. */
  active: boolean;
  /** The specialty itself, in the Specialties master. */
  specialtyActive: boolean;
  performsSurgery: boolean;
};

/** Every consultant's links, primary first then master order. One read per request. */
const allLinks = cache(async (): Promise<ConsultantSpecialtyLink[]> => {
  return await db
    .select({
      consultantId: consultantSpecialty.consultantId,
      specialtyId: consultantSpecialty.specialtyId,
      name: specialty.name,
      isPrimary: consultantSpecialty.isPrimary,
      active: consultantSpecialty.active,
      specialtyActive: specialty.active,
      performsSurgery: specialty.performsSurgery,
    })
    .from(consultantSpecialty)
    .innerJoin(specialty, eq(specialty.id, consultantSpecialty.specialtyId))
    .orderBy(asc(consultantSpecialty.consultantId), asc(specialty.id));
});

/** Each consultant's links, primary first, then in master order. */
export async function linksByConsultant(): Promise<Map<number, ConsultantSpecialtyLink[]>> {
  const out = new Map<number, ConsultantSpecialtyLink[]>();
  for (const l of await allLinks()) {
    const list = out.get(l.consultantId) ?? [];
    list.push(l);
    out.set(l.consultantId, list);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  return out;
}

/**
 * The specialties a consultant sees patients in now, primary first: the links
 * still active whose specialty is active in the master. Pure: give it the
 * consultant's links (`linksByConsultant`) and the active specialties' names.
 */
export function practisedSpecialties(
  c: { department: string },
  links: ConsultantSpecialtyLink[] | undefined,
  activeSpecialties: Set<string>
): string[] {
  if (!links || links.length === 0) return activeSpecialties.has(c.department) ? [c.department] : [];
  return links.filter((l) => l.active && l.specialtyActive).map((l) => l.name);
}

/** Active specialty names in the master. */
async function activeSpecialtyNames(): Promise<Set<string>> {
  const rows = await db.select({ name: specialty.name }).from(specialty).where(eq(specialty.active, true));
  return new Set(rows.map((r) => r.name));
}

/** Every consultant's practised specialties now (see `practisedSpecialties`), by id. */
export async function specialtiesByConsultant(
  consultants: { id: number; department: string }[]
): Promise<Map<number, string[]>> {
  const [links, active] = await Promise.all([linksByConsultant(), activeSpecialtyNames()]);
  return new Map(consultants.map((c) => [c.id, practisedSpecialties(c, links.get(c.id), active)]));
}

/** One consultant's practised specialties now, primary first. */
export async function specialtiesOf(c: { id: number; department: string }): Promise<string[]> {
  return (await specialtiesByConsultant([c])).get(c.id) ?? [];
}

/**
 * The specialty a new visit or appointment with this consultant is filed
 * under: the one asked for when the consultant practises it, else (nothing
 * asked) the primary. Null when the one asked for is not theirs, or they
 * practise no active specialty: the caller refuses.
 */
export async function visitSpecialtyFor(
  c: { id: number; department: string },
  asked: string
): Promise<string | null> {
  const list = await specialtiesOf(c);
  if (asked) return list.includes(asked) ? asked : null;
  return list[0] ?? null;
}

/** The consultants offered for new bookings, visits, surgeries and hand-overs: the active ones. */
export async function activeConsultants(): Promise<Consultant[]> {
  return await db.select().from(consultant).where(eq(consultant.active, true)).orderBy(asc(consultant.name));
}

/** Refusal wording for a consultant marked inactive in the Consultants master. */
export const inactiveConsultant = (name: string) =>
  `${name} is inactive in the Consultants master and is not offered for new bookings or visits. Choose another consultant.`;

/** Is this consultant on file and active? */
export async function consultantIsActive(id: number): Promise<boolean> {
  const row = await db
    .select({ id: consultant.id })
    .from(consultant)
    .where(and(eq(consultant.id, id), eq(consultant.active, true)))
    .then((r) => r[0]);
  return !!row;
}
