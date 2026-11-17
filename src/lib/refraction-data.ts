import "server-only";
import { and, asc, desc, eq, gte, inArray, lt } from "drizzle-orm";
import { consultant, db, encounter, patient, refraction, type Refraction } from "@/lib/db";
import { getSpecialties } from "@/lib/specialties";
import { REFRACTION_TEMPLATE_KEY } from "@/lib/refraction";
import { isClosedVisit } from "@/lib/visit-closure";

/**
 * Reads behind the Refraction Queue, its form and the eye consultation
 * (Specialty EMR Phase 3, migration 0021).
 */

/** The specialties whose visits take a refraction: those writing their notes in the ophthalmology template. */
export async function eyeClinicSpecialties(): Promise<string[]> {
  return (await getSpecialties()).filter((s) => s.templateKey === REFRACTION_TEMPLATE_KEY).map((s) => s.name);
}

/** Is a visit in this specialty one the refraction queue serves? */
export async function isEyeClinic(department: string): Promise<boolean> {
  return (await eyeClinicSpecialties()).includes(department);
}

/** A visit's refractions, newest first. */
export async function refractionsFor(encounterId: number): Promise<Refraction[]> {
  return await db
    .select()
    .from(refraction)
    .where(eq(refraction.encounterId, encounterId))
    .orderBy(desc(refraction.recordedAt), desc(refraction.id));
}

export type RefractionQueueRow = {
  encounterId: number;
  status: string;
  department: string;
  startedAt: Date;
  patientId: number;
  name: string;
  uhid: string;
  age: number;
  sex: string;
  consultantName: string;
  /** When the latest refraction was recorded on the visit, if one was. */
  refractedAt: Date | null;
};

/**
 * Today's eye clinic OPD visits, in the order they were booked: still open
 * (not closed as entered in error or left unseen, not ended or billed), each
 * with its latest refraction time. The queue shows those awaiting a refraction
 * first; a refracted visit stays listed (a repeat reading is a new row).
 */
export async function refractionQueue(now: Date = new Date()): Promise<RefractionQueueRow[]> {
  const departments = await eyeClinicSpecialties();
  if (departments.length === 0) return [];
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  const rows = await db
    .select({
      encounterId: encounter.id,
      status: encounter.status,
      endedAt: encounter.endedAt,
      department: encounter.department,
      startedAt: encounter.startedAt,
      patientId: patient.id,
      name: patient.name,
      uhid: patient.uhid,
      age: patient.age,
      sex: patient.sex,
      consultantName: consultant.name,
    })
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(
      and(
        eq(encounter.type, "opd"),
        inArray(encounter.department, departments),
        gte(encounter.startedAt, dayStart),
        lt(encounter.startedAt, dayEnd)
      )
    )
    .orderBy(asc(encounter.startedAt), asc(encounter.id));
  const open = rows.filter((r) => !isClosedVisit(r.status) && !r.endedAt && r.status !== "billed");
  const ids = open.map((r) => r.encounterId);
  const latest = new Map<number, Date>();
  if (ids.length > 0) {
    for (const r of await db
      .select({ encounterId: refraction.encounterId, recordedAt: refraction.recordedAt })
      .from(refraction)
      .where(inArray(refraction.encounterId, ids))) {
      const was = latest.get(r.encounterId);
      if (!was || r.recordedAt > was) latest.set(r.encounterId, r.recordedAt);
    }
  }
  return open.map(({ endedAt: _ended, ...r }) => ({ ...r, refractedAt: latest.get(r.encounterId) ?? null }));
}
