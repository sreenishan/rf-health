import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { acuityMeta, acuityRank, dayBounds } from "@/app/(app)/appointments/_lib/scheduling";
import { fmtDateTime, fmtTime } from "@/lib/utils";
import { isClosedVisit } from "@/lib/visit-closure";

/**
 * Casualty acuity on the worklists, and casualty arrivals across midnight
 * (HMIS-004, HMIS-005).
 *
 * A casualty arrival is an OPD encounter with a triage row. These rules decide
 * where it shows and in what order:
 *
 * - The casualty board shows every arrival of today, plus every earlier
 *   arrival whose consultation is not finished, with its real wait. A red case
 *   that came in at 23:50 is still on the board, the queues and the dashboard
 *   count at 00:10.
 * - The doctor's and the nurse's OPD queues show every visit started today, as
 *   before, plus those carried-over casualty arrivals. A booked OPD visit from
 *   an earlier day is not carried over here (HMIS-055 is a separate decision).
 * - On those queues, red and then amber casualty patients still to be seen go
 *   ahead of everyone else. Everything else keeps the screen's own order.
 * - A visit closed as Entered in Error or Left Without Being Seen (see
 *   @/lib/visit-closure) is on none of them, today's included.
 *
 * Pure: no database and no server-only imports, so the screens, the alerts and
 * a pure spec all decide the same way.
 */

const CONSULTED = ENCOUNTER_STATUS_ORDER.indexOf("consulted");

/** Before the consultation is finished: waiting, vitals done, in consultation. */
export const STILL_TO_BE_SEEN: EncounterStatus[] = ENCOUNTER_STATUS_ORDER.slice(0, CONSULTED);

export function stillToBeSeen(status: string): boolean {
  return STILL_TO_BE_SEEN.includes(status as EncounterStatus);
}

function isToday(at: Date, now: Date): boolean {
  const { start, end } = dayBounds(now);
  return at.getTime() >= start.getTime() && at.getTime() < end.getTime();
}

/** Arrived before today's midnight and not yet consulted: it must not drop off. */
export function carriedOver(arrivedAt: Date, status: string, now: Date): boolean {
  return arrivedAt.getTime() < dayBounds(now).start.getTime() && stillToBeSeen(status);
}

/** On the casualty board: every arrival of today, and earlier ones still to be seen; never a closed visit. */
export function onCasualtyBoard(arrivedAt: Date, status: string, now: Date): boolean {
  if (isClosedVisit(status)) return false;
  return isToday(arrivedAt, now) || carriedOver(arrivedAt, status, now);
}

/** A row of an OPD queue: `level` is the triage acuity, null for a booked OPD visit. */
export type QueueVisit = { startedAt: Date; status: string; level: string | null };

/**
 * On the doctor's and the nurse's OPD queues: every visit started today, and
 * casualty arrivals from earlier days still to be seen; never a closed visit.
 */
export function onOpdQueue(row: QueueVisit, now: Date): boolean {
  if (isClosedVisit(row.status)) return false;
  if (isToday(row.startedAt, now)) return true;
  return row.level !== null && carriedOver(row.startedAt, row.status, now);
}

/** Started before today: on a queue only because it is a casualty arrival carried over. */
export function fromEarlierDay(startedAt: Date, now: Date): boolean {
  return startedAt.getTime() < dayBounds(now).start.getTime();
}

/**
 * 0 for a red casualty patient still to be seen, 1 for amber, 2 for everyone
 * else (green, a booked OPD visit, anyone already consulted).
 */
export function acuityTier(level: string | null, status: string): number {
  if (level === null || !stillToBeSeen(status)) return 2;
  if (level === "red") return 0;
  if (level === "amber") return 1;
  return 2;
}

/**
 * A queue's order with red, then amber, casualty patients still to be seen in
 * front. Rows in the same tier keep the screen's own order (`then`).
 */
export function acuityFirst<T extends { level: string | null; status: string }>(
  then: (a: T, b: T) => number
): (a: T, b: T) => number {
  return (a, b) => acuityTier(a.level, a.status) - acuityTier(b.level, b.status) || then(a, b);
}

/** The casualty board's order: acuity first, then the earliest arrival. */
export function boardOrder(
  a: { level: string; arrivedAt: Date },
  b: { level: string; arrivedAt: Date }
): number {
  return acuityRank(a.level) - acuityRank(b.level) || a.arrivedAt.getTime() - b.arrivedAt.getTime();
}

/** Not yet called in by the doctor. */
const NOT_CALLED_IN: EncounterStatus[] = ["waiting", "vitals_done"];

/**
 * The doctor's "Next up": the first patient on the queue not yet called in.
 * A red or amber case already in consultation keeps its place at the head of
 * the rows, but is named here only when nobody else is waiting, so the next
 * urgent patient is never hidden behind one already being seen.
 */
export function nextToCallIn<T extends { status: string }>(queue: T[]): T | undefined {
  return (
    queue.find((r) => NOT_CALLED_IN.includes(r.status as EncounterStatus)) ??
    queue.find((r) => r.status === "in_consultation")
  );
}

/**
 * The time a queue cue ("Next up", "Next to triage") shows: the clock time for
 * a visit of today, with the date for an arrival carried over from an earlier
 * day, so "11:50 pm" from last night is never read as later today.
 */
export function cueTime(startedAt: Date, now: Date): string {
  return fromEarlierDay(startedAt, now) ? fmtDateTime(startedAt) : fmtTime(startedAt);
}

/** "Red: immediate", "Amber: urgent", "Green: standard". */
export function acuityLabel(level: string): string {
  return acuityMeta(level).label;
}

/**
 * One open casualty arrival per patient (GAP-023, C-CAS-1). An arrival is open
 * while its visit is still to be seen (waiting, vitals done, in consultation)
 * and was not closed (Entered in Error, Left Without Being Seen), whatever day
 * it came in: the board still carries it. While a patient has one, a second
 * arrival is refused (registerCasualtyArrival, under the patient's row lock),
 * so two staff triaging the same patient at once put one arrival on the
 * board, not two red ones.
 */
export function openCasualtyArrival(status: string): boolean {
  return !isClosedVisit(status) && stillToBeSeen(status);
}

/** The refusal of a second arrival, naming the open one (the board highlights it). */
export function openArrivalRefusal(
  open: { patientName: string; level: string; arrivedAt: Date; status: string },
  now: Date
): string {
  const stage = ENCOUNTER_STATUS[open.status as EncounterStatus] ?? open.status;
  return `Not registered. ${open.patientName} already has an open casualty arrival (${acuityLabel(open.level)}, arrived ${cueTime(open.arrivedAt, now)}, ${stage}). It is highlighted on the board; a second arrival is not opened while it is still to be seen.`;
}

/**
 * One row per visit. A visit has one triage row; should a second ever exist,
 * the most acute one is kept, so a red case is never shown as green.
 */
export function onePerVisit<T extends { level: string | null }>(rows: T[], visitId: (r: T) => number): T[] {
  const kept = new Map<number, T>();
  for (const r of rows) {
    const id = visitId(r);
    const held = kept.get(id);
    if (!held || (r.level !== null && (held.level === null || acuityRank(r.level) < acuityRank(held.level)))) {
      kept.set(id, r);
    }
  }
  // Keep the input order of the first row of each visit.
  const seen = new Set<number>();
  const out: T[] = [];
  for (const r of rows) {
    const id = visitId(r);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(kept.get(id)!);
  }
  return out;
}
