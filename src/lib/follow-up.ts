import { aliasedTable, and, asc, desc, eq, gte, ilike, inArray, isNull, lt, ne, notInArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, appointment, consultant, db, encounter, first, followUp, patient } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import type { Tone } from "@/components/ui/badge";
import { CLOSED_VISIT_STATUSES, isClosedVisit } from "@/lib/visit-closure";
import {
  CANCELLED,
  NO_SHOW,
  addDays,
  isoDate,
  startOfDay,
  withParams,
  type AppointmentStatus,
} from "@/app/(app)/appointments/_lib/scheduling";

/**
 * Follow-up management: one vocabulary and one set of queries for the
 * consultation screen, the worklist, the patient record, the booking form and
 * the dashboard, so "overdue" means the same thing everywhere.
 *
 * Lifecycle, forward-only:
 *   recommended  the consultant asked for a review; nothing booked yet
 *   booked       an appointment holds it (`appointmentId`)
 *   attended     that appointment's patient arrived at the desk
 *   cancelled    withdrawn from recommended, booked or lapsed, with a reason
 *
 * One owner-approved exception to forward-only (docs/CONVENTIONS.md): an
 * attended follow-up whose visit was then closed as Entered in Error or Left
 * Without Being Seen goes back to booked when the review is booked again
 * (`linkFollowUp`), with an audit row naming the closed visit and its reason.
 *
 * Derived, never stored:
 *   lapsed    booked or attended, but its appointment was cancelled or missed,
 *             or the visit that appointment opened was closed without a
 *             consultation (Entered in Error, Left Without Being Seen): the
 *             consultant's review never happened. It needs booking again, and
 *             the booking form accepts it (the follow-up is booked on the new
 *             appointment, with an audit row). The stored row is not rewritten
 *             when the appointment or the visit ends that way.
 *   to book   recommended, or lapsed. These are the worklist's first three tabs.
 *   overdue   to book, and due before today.
 *   late      booked for an appointment on a day after the due day.
 */

export const FOLLOW_UP_STATUS = {
  recommended: "Recommended",
  booked: "Booked",
  attended: "Attended",
  cancelled: "Cancelled",
} as const;
export type FollowUpStatus = keyof typeof FOLLOW_UP_STATUS;

export const RECOMMENDED = "recommended" satisfies FollowUpStatus;
export const FU_BOOKED = "booked" satisfies FollowUpStatus;
export const ATTENDED = "attended" satisfies FollowUpStatus;
export const FU_CANCELLED = "cancelled" satisfies FollowUpStatus;

/** Still open: can be booked (or is) and can be cancelled. A lapsed follow-up is open too (`followUpFlags`). */
export const OPEN_FOLLOW_UP: FollowUpStatus[] = [RECOMMENDED, FU_BOOKED];

export const FOLLOW_UP_TONE: Record<FollowUpStatus, Tone> = {
  recommended: "neutral",
  booked: "info",
  attended: "ok",
  cancelled: "critical",
};

/** Appointment outcomes that leave a booked follow-up without a visit. */
export const LAPSED_APPOINTMENT: AppointmentStatus[] = [CANCELLED, NO_SHOW];

/** Stored statuses a follow-up can lapse from: its appointment held it, or the patient arrived for it. */
export const LAPSABLE: FollowUpStatus[] = [FU_BOOKED, ATTENDED];

/**
 * Did the follow-up's appointment come to nothing? It was cancelled or missed,
 * or the visit its arrival opened was closed without a consultation. The same
 * rule as the worklist's SQL (`lapsedSql`), for one row already read.
 */
export function appointmentLapsed(appointmentStatus: string | null, visitStatus: string | null): boolean {
  return (
    (!!appointmentStatus && LAPSED_APPOINTMENT.includes(appointmentStatus as AppointmentStatus)) ||
    (!!visitStatus && isClosedVisit(visitStatus))
  );
}

/**
 * Encounter stages a follow-up can be recorded at: the consultation has begun
 * and the visit is still open. Earlier, nobody has seen the patient yet; later,
 * the visit has turned into an admission or been billed.
 */
export const RECORDABLE_STAGES: EncounterStatus[] = ["in_consultation", "consulted"];

/** "Due in" choices on the consultation screen, in days. */
export const DUE_PRESETS = [7, 14, 30] as const;

/** The reason a front-desk booking carries when it comes from a follow-up. */
export const FOLLOW_UP_REASON = "Follow-up review";

/* ── Days ────────────────────────────────────────────────────────────────── */

/** `YYYY-MM-DD` as a local midnight, or undefined (unlike parseIsoDate, no fallback to today). */
export function parseDay(raw: string | undefined | null): Date | undefined {
  const value = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  return isoDate(day) === value ? day : undefined;
}

/** Today, tomorrow and the end of "this week" (the seven days from today). */
export function followUpWindows(now: Date = new Date()) {
  const today = startOfDay(now);
  return { today, tomorrow: addDays(today, 1), weekEnd: addDays(today, 7) };
}
type Windows = ReturnType<typeof followUpWindows>;

/* ── Worklist views ──────────────────────────────────────────────────────── */

export const FOLLOW_UP_VIEWS = {
  overdue: "Overdue",
  week: "Due this week",
  upcoming: "Upcoming",
  booked: "Booked",
  all: "All",
} as const;
export type FollowUpView = keyof typeof FOLLOW_UP_VIEWS;

/**
 * The visit the follow-up's appointment opened on arrival (not the visit the
 * follow-up was recorded at), left-joined after the appointment wherever the
 * conditions below are used.
 */
const appointmentVisit = alias(encounter, "follow_up_visit");

/**
 * Booked or attended, but its appointment was cancelled or missed, or the visit
 * it opened was closed without a consultation (see `appointmentLapsed`). Needs
 * the appointment and appointment-visit joins.
 */
const lapsedSql: SQL = and(
  inArray(followUp.status, LAPSABLE),
  or(inArray(appointment.status, LAPSED_APPOINTMENT), inArray(appointmentVisit.status, CLOSED_VISIT_STATUSES))
)!;

/** The database or a transaction: anything that can run a select. */
type Reader = Pick<typeof db, "select">;

/**
 * Does this visit already have an open follow-up: recommended, booked, or
 * lapsed (back on the to-book list, and booked again as itself)? A visit has at
 * most one (follow_up_encounter_open_uniq), so a second one is refused while
 * any of these exists. `exceptId` leaves one follow-up out of the check.
 */
export async function hasOpenFollowUp(reader: Reader, encounterId: number, exceptId?: number): Promise<boolean> {
  const row = await reader
    .select({ id: followUp.id })
    .from(followUp)
    .leftJoin(appointment, eq(appointment.id, followUp.appointmentId))
    .leftJoin(appointmentVisit, eq(appointmentVisit.id, appointment.encounterId))
    .where(
      and(
        eq(followUp.encounterId, encounterId),
        or(inArray(followUp.status, OPEN_FOLLOW_UP), lapsedSql),
        exceptId === undefined ? undefined : ne(followUp.id, exceptId)
      )
    )
    .then(first);
  return !!row;
}

/** Recommended, or lapsed. Needs the appointment and appointment-visit joins. */
const toBook: SQL = or(eq(followUp.status, RECOMMENDED), lapsedSql)!;

/** Booked, with the appointment still standing and its visit, if any, not closed without a consultation. */
const bookedLive: SQL = and(
  eq(followUp.status, FU_BOOKED),
  notInArray(appointment.status, LAPSED_APPOINTMENT),
  or(isNull(appointmentVisit.id), notInArray(appointmentVisit.status, CLOSED_VISIT_STATUSES))
)!;

function viewWhere(view: FollowUpView, w: Windows): SQL | undefined {
  switch (view) {
    case "overdue":
      return and(toBook, lt(followUp.dueOn, w.today));
    case "week":
      return and(toBook, gte(followUp.dueOn, w.today), lt(followUp.dueOn, w.weekEnd));
    case "upcoming":
      return and(toBook, gte(followUp.dueOn, w.weekEnd));
    case "booked":
      return bookedLive;
    case "all":
      return undefined;
  }
}

export type FollowUpFilters = {
  consultantId?: number;
  /** Due on or after this local midnight. */
  from?: Date;
  /** Due on or before this local midnight (the whole day is included). */
  to?: Date;
  /** Patient name, UHID or mobile. */
  q?: string;
};

function filterWhere(f: FollowUpFilters): SQL | undefined {
  const term = f.q?.trim().replace(/[%_]/g, "");
  return and(
    f.consultantId ? eq(followUp.consultantId, f.consultantId) : undefined,
    f.from ? gte(followUp.dueOn, f.from) : undefined,
    f.to ? lt(followUp.dueOn, addDays(f.to, 1)) : undefined,
    term
      ? inArray(
          followUp.patientId,
          db
            .select({ id: patient.id })
            .from(patient)
            .where(or(ilike(patient.name, `%${term}%`), ilike(patient.uhid, `%${term}%`), ilike(patient.phone, `%${term}%`)))
        )
      : undefined
  );
}

const countWhere = (cond: SQL | undefined) =>
  cond ? sql<number>`(count(*) filter (where ${cond}))::int` : sql<number>`count(*)::int`;

/**
 * How many follow-ups fall in each worklist tab (plus "due today", the part of
 * "due this week" that is today), under the same filters the list applies.
 */
export async function countFollowUps(now: Date = new Date(), filters: FollowUpFilters = {}) {
  const w = followUpWindows(now);
  const row = await db
    .select({
      overdue: countWhere(viewWhere("overdue", w)),
      dueToday: countWhere(and(toBook, gte(followUp.dueOn, w.today), lt(followUp.dueOn, w.tomorrow))),
      week: countWhere(viewWhere("week", w)),
      upcoming: countWhere(viewWhere("upcoming", w)),
      booked: countWhere(viewWhere("booked", w)),
      all: countWhere(undefined),
    })
    .from(followUp)
    .leftJoin(appointment, eq(appointment.id, followUp.appointmentId))
    .leftJoin(appointmentVisit, eq(appointmentVisit.id, appointment.encounterId))
    .where(filterWhere(filters))
    .then(first);
  return {
    overdue: row?.overdue ?? 0,
    dueToday: row?.dueToday ?? 0,
    week: row?.week ?? 0,
    upcoming: row?.upcoming ?? 0,
    booked: row?.booked ?? 0,
    all: row?.all ?? 0,
  };
}

/**
 * For the dashboard. Follow-ups still to be booked: past their due day
 * (`overdue`, the worklist's Overdue tab), due today (`dueToday`), and due in
 * the seven days from today (`dueThisWeek`, the Due this week tab; it includes
 * today's). Computed by the same conditions as /follow-ups.
 */
export async function getFollowUpCounts(now: Date = new Date()): Promise<{ overdue: number; dueToday: number; dueThisWeek: number }> {
  const c = await countFollowUps(now);
  return { overdue: c.overdue, dueToday: c.dueToday, dueThisWeek: c.week };
}

/* ── Rows ────────────────────────────────────────────────────────────────── */

const creator = aliasedTable(appUser, "follow_up_creator");

const ROW = {
  id: followUp.id,
  status: followUp.status,
  dueOn: followUp.dueOn,
  instructions: followUp.instructions,
  cancelReason: followUp.cancelReason,
  createdAt: followUp.createdAt,
  statusAt: followUp.statusAt,
  encounterId: followUp.encounterId,
  patientId: followUp.patientId,
  patientName: patient.name,
  uhid: patient.uhid,
  consultantId: followUp.consultantId,
  consultantName: consultant.name,
  department: consultant.department,
  appointmentId: followUp.appointmentId,
  appointmentSlotAt: appointment.slotAt,
  appointmentStatus: appointment.status,
  /** The status of the visit the appointment opened on arrival, if it has. */
  appointmentVisitStatus: appointmentVisit.status,
  visitAt: encounter.startedAt,
  createdByName: creator.name,
};

function rowsQuery() {
  return db
    .select(ROW)
    .from(followUp)
    .innerJoin(patient, eq(patient.id, followUp.patientId))
    .innerJoin(consultant, eq(consultant.id, followUp.consultantId))
    .innerJoin(encounter, eq(encounter.id, followUp.encounterId))
    .leftJoin(appointment, eq(appointment.id, followUp.appointmentId))
    .leftJoin(appointmentVisit, eq(appointmentVisit.id, appointment.encounterId))
    .leftJoin(creator, eq(creator.id, followUp.createdBy));
}

export type FollowUpRow = Awaited<ReturnType<typeof followUpsForPatient>>[number];

/** One page of the worklist, in the order each tab is worked. */
export async function listFollowUps(opts: {
  view: FollowUpView;
  filters: FollowUpFilters;
  now?: Date;
  limit: number;
  offset: number;
}) {
  const w = followUpWindows(opts.now);
  const order =
    opts.view === "booked"
      ? [asc(appointment.slotAt), asc(followUp.id)]
      : opts.view === "all"
        ? [desc(followUp.dueOn), desc(followUp.id)]
        : [asc(followUp.dueOn), asc(followUp.id)];
  return await rowsQuery()
    .where(and(viewWhere(opts.view, w), filterWhere(opts.filters)))
    .orderBy(...order)
    .limit(opts.limit)
    .offset(opts.offset);
}

/** Every follow-up of one patient, newest first. */
export async function followUpsForPatient(patientId: number) {
  return await rowsQuery()
    .where(eq(followUp.patientId, patientId))
    .orderBy(desc(followUp.createdAt), desc(followUp.id));
}

export async function followUpById(id: number) {
  return await rowsQuery().where(eq(followUp.id, id)).then(first);
}

/** The follow-up an appointment was booked for, if any. */
export async function followUpForAppointment(appointmentId: number) {
  return await rowsQuery().where(eq(followUp.appointmentId, appointmentId)).then(first);
}

/* ── Derived state ───────────────────────────────────────────────────────── */

type Derivable = {
  status: string;
  dueOn: Date;
  appointmentStatus: string | null;
  appointmentVisitStatus: string | null;
  appointmentSlotAt: Date | null;
};

export function followUpFlags(f: Derivable, now: Date = new Date()) {
  const { today } = followUpWindows(now);
  const lapsed =
    (LAPSABLE as string[]).includes(f.status) && appointmentLapsed(f.appointmentStatus, f.appointmentVisitStatus);
  const needsBooking = f.status === RECOMMENDED || lapsed;
  return {
    // A lapsed follow-up is back on the to-book list, so it can be cancelled too.
    open: (OPEN_FOLLOW_UP as string[]).includes(f.status) || lapsed,
    lapsed,
    needsBooking,
    overdue: needsBooking && f.dueOn.getTime() < today.getTime(),
    late:
      f.status === FU_BOOKED &&
      !lapsed &&
      !!f.appointmentSlotAt &&
      startOfDay(f.appointmentSlotAt).getTime() > f.dueOn.getTime(),
  };
}

/**
 * The booking form, filled in for this follow-up: its patient, its consultant,
 * its due day (or today, if that has passed: a slot in the past cannot be kept).
 * The reason is filled in by the form itself, so no free text rides in the URL.
 */
export function followUpBookHref(
  f: { id: number; patientId: number; consultantId: number; dueOn: Date },
  now: Date = new Date()
): string {
  const { today } = followUpWindows(now);
  const day = f.dueOn.getTime() < today.getTime() ? today : f.dueOn;
  return withParams("/appointments/new", {
    patientId: f.patientId,
    consultantId: f.consultantId,
    date: isoDate(day),
    followUpId: f.id,
  });
}
