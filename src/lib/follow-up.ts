import { aliasedTable, and, asc, desc, eq, gte, ilike, inArray, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, appointment, consultant, db, encounter, first, followUp, patient } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import type { Tone } from "@/components/ui/badge";
import { CLOSED_VISIT_STATUSES, isClosedVisit } from "@/lib/visit-closure";
import { CANCELLED, NO_SHOW, addDays, isoDate, startOfDay, type AppointmentStatus } from "@/lib/scheduling";

/**
 * Follow-up management: one vocabulary and one set of queries for the
 * consultation screen, the worklist, the patient record and the dashboards,
 * so "overdue" and "attended" mean the same thing everywhere.
 *
 * Patient appointments were retired on 17 Nov 2026 (hospital feedback step 2,
 * owner decision): a follow-up is no longer booked. The patient comes in
 * person, the front desk books an OPD visit (bookOpdVisit), and the follow-up
 * counts as ATTENDED by itself:
 *
 *   A follow-up is attended by a visit when the patient has an OPD visit with
 *   the same consultant that started after the follow-up was recommended
 *   (`follow_up.created_at`), other than the consultation that recommended it,
 *   and not closed without a consultation (Entered in Error, Left Without
 *   Being Seen). The earliest such visit's start is its `seenAt`.
 *
 * Why "after it was recommended" and not "on or after the due day": that is
 * how the data model always worked. A follow-up was kept by an appointment on
 * whatever day the desk booked, and attended at its arrival, before the due
 * day or after it; the due day decides only "overdue" and "after the due day"
 * (late). A patient who comes back early to the same consultant has had the
 * review, and the desk is not left calling them.
 *
 * Computed when read, never written (no write to follow_up, no new lock in
 * bookOpdVisit): a visit booked at the desk, or a casualty arrival with the
 * same consultant, counts the moment it exists; a visit later closed as
 * Entered in Error or Left Without Being Seen stops counting by itself, so
 * the follow-up is back on the list with nothing to undo. (This replaces the
 * owner-approved "Attended back to Booked" exception, which only a new
 * appointment could trigger.)
 *
 * Stored lifecycle, forward-only (rows from before 17 Nov 2026 keep reading):
 *   recommended  the consultant asked for a review
 *   booked       (old rows only) an appointment held it (`appointmentId`)
 *   attended     (old rows only) that appointment's patient arrived at the desk
 *   cancelled    withdrawn with a reason
 *
 * Derived, never stored:
 *   lapsed    booked or attended, but its old appointment was cancelled or
 *             missed, or the visit that appointment opened was closed without
 *             a consultation: the review never happened.
 *   attended  stored attended (not lapsed), or attended by a visit (above).
 *   awaiting  recommended, booked or lapsed, and not attended by a visit:
 *             the worklist's first three tabs, by due day.
 *   overdue   awaiting, and due before today.
 *   late      attended on a day after the due day.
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

/** Stored statuses still open (awaiting the patient unless a visit attended them). A lapsed follow-up is open too. */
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

/** The worklist's tabs. "Booked" went with the appointments (17 Nov 2026); "Attended" took its place. */
export const FOLLOW_UP_VIEWS = {
  overdue: "Overdue",
  week: "Due this week",
  upcoming: "Upcoming",
  attended: "Attended",
  all: "All",
} as const;
export type FollowUpView = keyof typeof FOLLOW_UP_VIEWS;

/**
 * The visit the follow-up's (old) appointment opened on arrival (not the visit
 * the follow-up was recorded at), left-joined after the appointment wherever
 * the conditions below are used.
 */
const appointmentVisit = alias(encounter, "follow_up_visit");

/**
 * Booked or attended, but its appointment was cancelled or missed, or the visit
 * it opened was closed without a consultation (see `appointmentLapsed`). Needs
 * the appointment and appointment-visit joins. Never null (a row with no
 * appointment is simply not lapsed).
 */
const lapsedSql: SQL = sql`coalesce(${and(
  inArray(followUp.status, LAPSABLE),
  or(inArray(appointment.status, LAPSED_APPOINTMENT), inArray(appointmentVisit.status, CLOSED_VISIT_STATUSES))
)}, false)`;

const closedList = sql.join(
  CLOSED_VISIT_STATUSES.map((c) => sql`${c}`),
  sql`, `
);

/**
 * When a visit attended the follow-up: the start of the patient's earliest OPD
 * visit with the follow-up's consultant that began after it was recommended,
 * other than the consultation that recommended it, and not closed without a
 * consultation; null when there is none. Read for the follow_up row of the
 * outer query (the rule is in this module's header).
 */
const seenAtSql = sql<Date | null>`(select min(sv.started_at) from ${encounter} sv where sv.patient_id = ${followUp.patientId} and sv.consultant_id = ${followUp.consultantId} and sv.type = 'opd' and sv.id <> ${followUp.encounterId} and sv.started_at > ${followUp.createdAt} and sv.status not in (${closedList}))`.mapWith(
  followUp.createdAt
);

/** Attended by a visit (and not cancelled). */
const seenByVisitSql: SQL = and(ne(followUp.status, FU_CANCELLED), sql`${seenAtSql} is not null`)!;

/** Attended: at an old appointment's arrival (not lapsed), or by a visit. Needs the appointment joins. */
const attendedSql: SQL = or(and(eq(followUp.status, ATTENDED), sql`not ${lapsedSql}`), seenByVisitSql)!;

/** Still waiting for the patient: recommended, booked or lapsed, and no visit has attended it. */
const awaitingSql: SQL = and(or(inArray(followUp.status, OPEN_FOLLOW_UP), lapsedSql), sql`${seenAtSql} is null`)!;

/** The database or a transaction: anything that can run a select. */
type Reader = Pick<typeof db, "select">;

/**
 * Does this visit already have an open follow-up: recommended, booked, or
 * lapsed, by its STORED status (a visit has at most one recommended or booked
 * row, follow_up_encounter_open_uniq, whatever later visit attended it)? So a
 * second one is refused while any of these exists. `exceptId` leaves one
 * follow-up out of the check.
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

function viewWhere(view: FollowUpView, w: Windows): SQL | undefined {
  switch (view) {
    case "overdue":
      return and(awaitingSql, lt(followUp.dueOn, w.today));
    case "week":
      return and(awaitingSql, gte(followUp.dueOn, w.today), lt(followUp.dueOn, w.weekEnd));
    case "upcoming":
      return and(awaitingSql, gte(followUp.dueOn, w.weekEnd));
    case "attended":
      return attendedSql;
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
      dueToday: countWhere(and(awaitingSql, gte(followUp.dueOn, w.today), lt(followUp.dueOn, w.tomorrow))),
      week: countWhere(viewWhere("week", w)),
      upcoming: countWhere(viewWhere("upcoming", w)),
      attended: countWhere(viewWhere("attended", w)),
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
    attended: row?.attended ?? 0,
    all: row?.all ?? 0,
  };
}

/**
 * For the dashboard. Follow-ups still awaiting the patient: past their due day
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
  /** The status of the visit the old appointment opened on arrival, if it has. */
  appointmentVisitStatus: appointmentVisit.status,
  /** When a later visit with the consultant attended it (see the header), or null. */
  seenAt: seenAtSql,
  visitAt: encounter.startedAt,
  createdByName: creator.name,
};

function rowsQuery(reader: Reader = db) {
  return reader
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
    opts.view === "attended" || opts.view === "all"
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

/** One follow-up, read by the database or inside a transaction (cancelFollowUp reads it under its row lock). */
export async function followUpById(id: number, reader: Reader = db) {
  return await rowsQuery(reader).where(eq(followUp.id, id)).then(first);
}

/* ── Derived state ───────────────────────────────────────────────────────── */

type Derivable = {
  status: string;
  dueOn: Date;
  appointmentStatus: string | null;
  appointmentVisitStatus: string | null;
  appointmentSlotAt: Date | null;
  seenAt: Date | null;
};

export function followUpFlags(f: Derivable, now: Date = new Date()) {
  const { today } = followUpWindows(now);
  const lapsedAppointment =
    (LAPSABLE as string[]).includes(f.status) && appointmentLapsed(f.appointmentStatus, f.appointmentVisitStatus);
  const attendedAtArrival = f.status === ATTENDED && !lapsedAppointment;
  const seenByVisit = f.status !== FU_CANCELLED && !attendedAtArrival && !!f.seenAt;
  const attended = attendedAtArrival || seenByVisit;
  const awaitingVisit = !attended && ((OPEN_FOLLOW_UP as string[]).includes(f.status) || lapsedAppointment);
  const attendedOn = seenByVisit ? f.seenAt : attendedAtArrival ? f.appointmentSlotAt : null;
  return {
    /** Still waiting for the patient, so it can be cancelled too. */
    open: awaitingVisit,
    /** Its old appointment came to nothing and no visit has attended it since. */
    lapsed: lapsedAppointment && !seenByVisit,
    awaitingVisit,
    attended,
    /** Attended by a later visit with the consultant (not at an old appointment's arrival). */
    seenByVisit,
    /** The day it was attended, if it was. */
    attendedOn,
    overdue: awaitingVisit && f.dueOn.getTime() < today.getTime(),
    late: attended && !!attendedOn && startOfDay(attendedOn).getTime() > f.dueOn.getTime(),
  };
}

/**
 * Book OPD Visit for this follow-up's patient with its consultant: the front
 * desk's next step when the patient is at the counter. Nothing is booked
 * ahead; the patient joins today's queue.
 */
export function followUpVisitHref(f: { patientId: number; consultantId: number; department: string }): string {
  return `/patients/${f.patientId}/book-opd?department=${encodeURIComponent(f.department)}&consultantId=${f.consultantId}`;
}
