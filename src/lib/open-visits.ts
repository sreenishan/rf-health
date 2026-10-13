import "server-only";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { appointment, consultant, db, encounter, patient, first } from "@/lib/db";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { AWAITING, dayBounds } from "@/app/(app)/appointments/_lib/scheduling";
import { fmtTime } from "@/lib/utils";

/**
 * Same-day OPD visits (owner decision).
 *
 * A patient's OPD visit is "open" while the encounter it opened today is still
 * in one of OPEN_VISIT_STATUSES. While one is open:
 *
 * - with the SAME consultant, no second visit is opened: a walk-in booking is
 *   refused, and an appointment that arrives is linked to the open visit;
 * - with a DIFFERENT consultant, a second visit is opened only when the clerk
 *   confirms it after a warning that names the open one.
 *
 * Both writers (bookOpdVisit, markArrived) take the patient's row lock first
 * (`lockPatient`) and read the open visits after it, so two submissions for one
 * patient, a double click included, are decided one after the other.
 */

export const OPEN_VISIT_STATUSES: EncounterStatus[] = [
  "waiting",
  "vitals_done",
  "in_consultation",
  "admission_advised",
];

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database or a transaction: anything that can run a select. */
type Reader = Pick<Tx, "select">;

export type OpenVisit = {
  id: number;
  consultantId: number;
  consultantName: string;
  department: string;
  startedAt: Date;
  status: string;
};

/**
 * Inside a transaction: lock this patient's row until it ends. Every writer that
 * opens or links a same-day visit takes it before reading the open visits, so
 * their decisions serialise per patient. False when there is no such patient.
 */
export async function lockPatient(tx: Tx, patientId: number): Promise<boolean> {
  const row = await tx
    .select({ id: patient.id })
    .from(patient)
    .where(eq(patient.id, patientId))
    .for("update")
    .then(first);
  return !!row;
}

/** The patient's visits opened today and still open, oldest first. */
export async function openVisitsToday(
  patientId: number,
  reader: Reader = db,
  now: Date = new Date()
): Promise<OpenVisit[]> {
  const { start, end } = dayBounds(now);
  return await reader
    .select({
      id: encounter.id,
      consultantId: encounter.consultantId,
      consultantName: consultant.name,
      department: encounter.department,
      startedAt: encounter.startedAt,
      status: encounter.status,
    })
    .from(encounter)
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(
      and(
        eq(encounter.patientId, patientId),
        gte(encounter.startedAt, start),
        lt(encounter.startedAt, end),
        inArray(encounter.status, OPEN_VISIT_STATUSES)
      )
    )
    .orderBy(asc(encounter.startedAt), asc(encounter.id));
}

export type AwaitingAppointment = {
  id: number;
  consultantId: number;
  consultantName: string;
  department: string;
  slotAt: Date;
  status: string;
};

/** The patient's appointments for today still waiting for them (booked or confirmed), earliest first. */
export async function awaitingAppointmentsToday(
  patientId: number,
  reader: Reader = db,
  now: Date = new Date()
): Promise<AwaitingAppointment[]> {
  const { start, end } = dayBounds(now);
  return await reader
    .select({
      id: appointment.id,
      consultantId: appointment.consultantId,
      consultantName: consultant.name,
      department: appointment.department,
      slotAt: appointment.slotAt,
      status: appointment.status,
    })
    .from(appointment)
    .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
    .where(
      and(
        eq(appointment.patientId, patientId),
        gte(appointment.slotAt, start),
        lt(appointment.slotAt, end),
        inArray(appointment.status, AWAITING)
      )
    )
    .orderBy(asc(appointment.slotAt), asc(appointment.id));
}

/** "Orthopaedics with Dr. Rao, opened at 9:40 am, Waiting": names an open visit for a warning. */
export function describeVisit(v: Pick<OpenVisit, "department" | "consultantName" | "startedAt" | "status">): string {
  const stage = ENCOUNTER_STATUS[v.status as EncounterStatus] ?? v.status;
  return `${v.department} with ${v.consultantName}, opened at ${fmtTime(v.startedAt)}, ${stage}`;
}
