import "server-only";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { consultant, db, encounter, patient, first } from "@/lib/db";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { dayBounds } from "@/lib/scheduling";
import { fmtTime } from "@/lib/utils";

/**
 * Same-day OPD visits (owner decision).
 *
 * A patient's OPD visit is "open" while the encounter it opened today is still
 * in one of OPEN_VISIT_STATUSES. While one is open:
 *
 * - with the SAME consultant, no second visit is opened: a walk-in booking is
 *   refused;
 * - with a DIFFERENT consultant, a second visit is opened only when the clerk
 *   confirms it after a warning that names the open one.
 *
 * The writer (bookOpdVisit; the appointment arrival that also took it was
 * retired on 17 Nov 2026) takes the patient's row lock first
 * (`lockPatient`) and read the open visits after it, so two submissions for one
 * patient, a double click included, are decided one after the other.
 *
 * The confirmation is tied to what the warning named: the form posts the ids of
 * the open visits it listed (`acknowledgedVisits`), and the writer accepts it
 * only if every visit open under the lock is among them. A visit opened after
 * the warning was shown brings the warning back, naming it.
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
 *
 * FOR NO KEY UPDATE, not FOR UPDATE: it conflicts with itself, which is all the
 * serialising needs, but not with the FOR KEY SHARE lock every foreign-key check
 * on patient_id takes. A full FOR UPDATE would make each insert referencing this
 * patient (an audit row, a follow-up) wait on it, and a writer holding another
 * row this transaction needs would then deadlock with it.
 */
export async function lockPatient(tx: Tx, patientId: number): Promise<boolean> {
  const row = await tx
    .select({ id: patient.id })
    .from(patient)
    .where(eq(patient.id, patientId))
    .for("no key update")
    .then(first);
  return !!row;
}

/** The open-visit ids a confirmation was given for: the form's `acknowledgedVisits`, "12,15". */
export function acknowledgedVisits(raw: string): Set<number> {
  return new Set(
    raw
      .split(",")
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0)
  );
}

/**
 * True when a second visit may be opened beside `open`: none is open, or the
 * clerk confirmed after a warning that named every one of them.
 */
export function secondVisitConfirmed(open: Pick<OpenVisit, "id">[], confirmed: boolean, acknowledged: Set<number>): boolean {
  return open.length === 0 || (confirmed && open.every((v) => acknowledged.has(v.id)));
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

/** "Orthopaedics with Dr. Rao, opened at 9:40 am, Waiting": names an open visit for a warning. */
export function describeVisit(v: Pick<OpenVisit, "department" | "consultantName" | "startedAt" | "status">): string {
  const stage = ENCOUNTER_STATUS[v.status as EncounterStatus] ?? v.status;
  return `${v.department} with ${v.consultantName}, opened at ${fmtTime(v.startedAt)}, ${stage}`;
}
