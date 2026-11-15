import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, lt, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  admission,
  appUser,
  appointment,
  bedOccupancy,
  clinicalNote,
  consultant,
  db,
  encounter,
  first,
  labOrder,
  labResult,
  patient,
  radiologyOrder,
  radiologyReport,
} from "@/lib/db";
import { countFollowUps, listFollowUps } from "@/lib/follow-up";
import { COMPLETED } from "@/lib/surgery";
import { addDays, dayKey, eachDay, resolveRange, startOfDay, type DateRange } from "../../reports/_lib/range";
import { SEEN_BY, beganAsOpdVisit } from "../../reports/_lib/report-data";
import { CRITICAL_WINDOW_HOURS, countFlags, criticalOrders, type CriticalOrder, type FlagCounts } from "../../lab/_lib/queries";
import { isImaging } from "../../lab/_lib/analytes";
import { countSurgeries, getTodaysSurgeries, type TodaysSurgery } from "../../surgeries/_lib/queries";
import { casualtyBoard } from "../../emergency/_lib/board";
import { CANCELLED, HOLDS_SLOT } from "../../appointments/_lib/scheduling";
import { PENDING, doctorQueueRows } from "./queue";

/**
 * The doctor's dashboard, read (owner approval, 15 Nov 2026). Every figure is
 * read through the module its own screen reads, narrowed in SQL to one
 * consultant when the scope is the doctor's own patients:
 *
 *   OPD waiting and seen   the OPD Queue's read (./queue), split as its summary splits it
 *   Inpatients             open stays (no discharge recorded), as Inpatients lists them
 *   Surgeries today        the Surgeries list's Scheduled and Completed tabs for today
 *   Casualty waiting       the casualty board's read, its "waiting" rows
 *   Appointments today     today's bookings that hold their slot (every status but cancelled)
 *   Follow-ups due         the Follow-ups worklist's counts (due today, overdue)
 *
 * "Mine" is the visit's (or stay's) consultant now, the surgery's surgeon,
 * the appointment's and the follow-up's consultant: the same rule as the
 * "You" marker on the OPD Queue and Inpatients (D-42).
 */

/** How far back a result counts as new: the window of the critical alerts and the header bell. */
export const REVIEW_WINDOW_HOURS = CRITICAL_WINDOW_HOURS;

/** How many rows a list on the dashboard shows before it says how many more there are. */
export const SHOWN = 8;

const mineOn = (col: SQLWrapper, consultantId: number | null) =>
  consultantId ? sql`${col} = ${consultantId}` : undefined;

/* ── Today at a glance ───────────────────────────────────────────────────── */

export type Glance = {
  opdWaiting: number;
  opdSeen: number;
  inpatients: number;
  surgeriesScheduled: number;
  surgeriesCompleted: number;
  casualtyWaiting: number;
  appointments: number;
  followUpsDueToday: number;
  followUpsOverdue: number;
};

/** The OPD Queue's read for the scope, read once and shared by the glance and the unsigned consultations. */
export type QueueRead = Awaited<ReturnType<typeof doctorQueueRows>>;

export function readQueue(now: Date, consultantId: number | null): Promise<QueueRead> {
  return doctorQueueRows(now, consultantId);
}

export async function getGlance(now: Date, consultantId: number | null, queue: QueueRead): Promise<Glance> {
  const today = startOfDay(now);
  const [inpatients, surgeries, casualty, appts, followUps] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .where(and(isNull(admission.dischargedAt), mineOn(encounter.consultantId, consultantId)))
      .then(first),
    countSurgeries({ from: today, to: today, surgeonId: consultantId ?? undefined }),
    casualtyBoard(now, { consultantId }),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(
        and(
          gte(appointment.slotAt, today),
          lt(appointment.slotAt, addDays(today, 1)),
          inArray(appointment.status, HOLDS_SLOT),
          mineOn(appointment.consultantId, consultantId)
        )
      )
      .then(first),
    countFollowUps(now, { consultantId: consultantId ?? undefined }),
  ]);
  const waiting = queue.rows.filter((r) => (PENDING as string[]).includes(r.status)).length;
  return {
    opdWaiting: waiting,
    opdSeen: queue.rows.length - waiting,
    inpatients: inpatients?.n ?? 0,
    surgeriesScheduled: surgeries.scheduled,
    surgeriesCompleted: surgeries.completed,
    casualtyWaiting: casualty.filter((r) => r.waiting).length,
    appointments: appts?.n ?? 0,
    followUpsDueToday: followUps.dueToday,
    followUpsOverdue: followUps.overdue,
  };
}

/* ── Needs my action ─────────────────────────────────────────────────────── */

type Who = { patientId: number; patientName: string; uhid: string; age: number; sex: string };

export type ReleasedResult = Who & { orderId: number; testName: string; releasedAt: Date; flags: FlagCounts };
export type ReportedStudy = Who & { orderId: number; studyName: string; modality: string; reportedAt: Date };
export type AwaitingNote = Who & { noteId: number; admissionId: number; enteredAt: Date; nurseName: string | null; onBehalfOf: string | null };
export type UnsignedConsult = Who & { encounterId: number; startedAt: Date; department: string };
export type PendingDischarge = Who & { admissionId: number; dischargedAt: Date };

export type Actions = {
  critical: CriticalOrder[];
  released: ReleasedResult[];
  reported: ReportedStudy[];
  awaitingNotes: AwaitingNote[];
  unsigned: UnsignedConsult[];
  discharges: PendingDischarge[];
};

const who = {
  patientId: patient.id,
  patientName: patient.name,
  uhid: patient.uhid,
  age: patient.age,
  sex: patient.sex,
};

const nurse = alias(appUser, "entered_by_nurse");
const dictating = alias(consultant, "on_behalf_of");

export async function getActions(now: Date, consultantId: number | null, queue: QueueRead): Promise<Actions> {
  const since = new Date(now.getTime() - REVIEW_WINDOW_HOURS * 3_600_000);

  const [critical, releasedRows, reported, awaitingNotes, discharges] = await Promise.all([
    // The header bell's read (criticalOrders), narrowed to the consultant's visits.
    criticalOrders(since, { consultantId }),

    // Lab reports released in the window: every order whose results carry the
    // release stamp (the lab's own "validated" stage), newest release first.
    db
      .select({
        orderId: labOrder.id,
        testName: labOrder.testName,
        releasedAt: sql<Date>`max(${labResult.validatedAt})`.mapWith(labResult.validatedAt),
        ...who,
      })
      .from(labResult)
      .innerJoin(labOrder, eq(labOrder.id, labResult.labOrderId))
      .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      // The window in WHERE as well as HAVING: a release stamps every row of an order at once.
      .where(and(gte(labResult.validatedAt, since), mineOn(encounter.consultantId, consultantId)))
      .groupBy(labOrder.id, labOrder.testName, patient.id, patient.name, patient.uhid, patient.age, patient.sex)
      .having(
        and(
          sql`count(${labResult.validatedAt}) > 0`,
          sql`max(${labResult.validatedAt}) >= ${since.toISOString()}::timestamptz`
        )
      )
      .orderBy(desc(sql`max(${labResult.validatedAt})`), desc(labOrder.id)),

    // Imaging reports signed in the window.
    db
      .select({
        orderId: radiologyOrder.id,
        studyName: radiologyOrder.studyName,
        modality: radiologyOrder.modality,
        reportedAt: radiologyReport.reportedAt,
        ...who,
      })
      .from(radiologyReport)
      .innerJoin(radiologyOrder, eq(radiologyOrder.id, radiologyReport.radiologyOrderId))
      .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(gte(radiologyReport.reportedAt, since), mineOn(encounter.consultantId, consultantId)))
      .orderBy(desc(radiologyReport.reportedAt), desc(radiologyOrder.id)),

    // Round notes a nurse entered that no doctor has confirmed (awaitingConfirmation in
    // @/lib/ward-notes), on stays still open: a note can only be confirmed while the
    // patient is admitted. Mine: dictated by this consultant, or on this consultant's stay.
    db
      .select({
        noteId: clinicalNote.id,
        admissionId: admission.id,
        enteredAt: clinicalNote.createdAt,
        nurseName: nurse.name,
        onBehalfOf: dictating.name,
        ...who,
      })
      .from(clinicalNote)
      .innerJoin(encounter, eq(encounter.id, clinicalNote.encounterId))
      .innerJoin(admission, eq(admission.encounterId, encounter.id))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .leftJoin(nurse, eq(nurse.id, clinicalNote.enteredBy))
      .leftJoin(dictating, eq(dictating.id, clinicalNote.onBehalfOf))
      .where(
        and(
          isNotNull(clinicalNote.enteredBy),
          isNull(clinicalNote.confirmedAt),
          isNull(admission.dischargedAt),
          consultantId ? or(eq(clinicalNote.onBehalfOf, consultantId), eq(encounter.consultantId, consultantId)) : undefined
        )
      )
      .orderBy(asc(clinicalNote.createdAt), asc(clinicalNote.id)),

    // Discharge pending, as the bed board says it: the discharge is recorded but the
    // patient still holds the bed (an open occupancy on a discharged stay).
    db
      .select({ admissionId: admission.id, dischargedAt: admission.dischargedAt, ...who })
      .from(bedOccupancy)
      .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(and(isNull(bedOccupancy.toTs), isNotNull(admission.dischargedAt), mineOn(encounter.consultantId, consultantId)))
      .orderBy(asc(admission.dischargedAt), asc(admission.id)),
  ]);

  // Consultations opened and not yet signed, on the OPD Queue as it stands (today's visits and casualty
  // arrivals still to be seen; the same read, so nothing older and nothing the queue does not list). A note
  // is signed as it is saved, so a visit still "in consultation" is the unsigned draft the consultation shows.
  const unsigned = queue.rows
    .filter((r) => r.status === "in_consultation")
    .sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || a.id - b.id)
    .map((r) => ({
      encounterId: r.id,
      startedAt: r.startedAt,
      department: r.department,
      patientId: r.patientId,
      patientName: r.name,
      uhid: r.uhid,
      age: r.age,
      sex: r.sex,
    }));

  // Laboratory tests only: an older imaging study raised as a lab order is read with imaging.
  const releasedLab = releasedRows.filter((r) => !isImaging(r.testName));
  const ids = releasedLab.map((r) => r.orderId);
  // Their out-of-range values, flagged as the lab's own lists flag them (released, so the flag may show).
  const flagged = ids.length
    ? await db
        .select({ labOrderId: labResult.labOrderId, analyte: labResult.analyte, flag: labResult.flag, value: labResult.value })
        .from(labResult)
        .where(and(inArray(labResult.labOrderId, ids), sql`${labResult.flag} <> 'normal'`))
    : [];
  const released = releasedLab.map((r) => ({
    ...r,
    flags: countFlags(
      r.testName,
      flagged.filter((f) => f.labOrderId === r.orderId)
    ),
  }));

  return {
    critical,
    released,
    reported,
    awaitingNotes,
    unsigned,
    discharges: discharges.map((d) => ({ ...d, dischargedAt: d.dischargedAt as Date })),
  };
}

/* ── My schedule ─────────────────────────────────────────────────────────── */

export type ScheduleAppointment = Who & {
  id: number;
  slotAt: Date;
  status: string;
  reason: string | null;
  consultantName: string;
};

export type ScheduleFollowUp = {
  id: number;
  dueOn: Date;
  instructions: string;
  consultantName: string;
  patientName: string;
  uhid: string;
  overdue: boolean;
};

export type Schedule = {
  appointments: ScheduleAppointment[];
  surgeries: TodaysSurgery[];
  followUps: ScheduleFollowUp[];
};

export async function getSchedule(now: Date, consultantId: number | null): Promise<Schedule> {
  const today = startOfDay(now);
  const filters = { consultantId: consultantId ?? undefined };
  const [appointments, surgeries, dueToday, overdue] = await Promise.all([
    db
      .select({
        id: appointment.id,
        slotAt: appointment.slotAt,
        status: appointment.status,
        reason: appointment.reason,
        consultantName: consultant.name,
        ...who,
      })
      .from(appointment)
      .innerJoin(patient, eq(patient.id, appointment.patientId))
      .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
      .where(
        and(
          gte(appointment.slotAt, today),
          lt(appointment.slotAt, addDays(today, 1)),
          sql`${appointment.status} <> ${CANCELLED}`,
          mineOn(appointment.consultantId, consultantId)
        )
      )
      .orderBy(asc(appointment.slotAt), asc(appointment.id))
      .limit(SHOWN),
    getTodaysSurgeries(now, SHOWN, consultantId),
    // The Follow-ups worklist's own reads: due today (the "Due this week" tab for today), then overdue.
    listFollowUps({ view: "week", filters: { ...filters, from: today, to: today }, now, limit: SHOWN, offset: 0 }),
    listFollowUps({ view: "overdue", filters, now, limit: SHOWN, offset: 0 }),
  ]);
  const fu = (r: (typeof dueToday)[number], overdue: boolean): ScheduleFollowUp => ({
    id: r.id,
    dueOn: r.dueOn,
    instructions: r.instructions,
    consultantName: r.consultantName,
    patientName: r.patientName,
    uhid: r.uhid,
    overdue,
  });
  return {
    appointments,
    surgeries,
    followUps: [...dueToday.map((r) => fu(r, false)), ...overdue.map((r) => fu(r, true))].slice(0, SHOWN),
  };
}

/* ── My 30-day figures ───────────────────────────────────────────────────── */

export type Figure = { total: number; series: number[] };
export type Figures = { range: DateRange; seen: Figure; admissions: Figure; discharges: Figure; surgeries: Figure };

/** The last 30 days, today included: the Reports & MIS "30 days" period. */
export function last30Days(now: Date): DateRange {
  const today = startOfDay(now);
  return resolveRange({ from: dayKey(addDays(today, -29)), to: dayKey(today) });
}

/** One count per day of the period, grouped in SQL by the hospital's (IST) calendar day. */
async function perDay(range: DateRange, at: SQL, from: SQL, where: SQL | undefined): Promise<Figure> {
  const day = sql<string>`to_char(${at} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;
  const { rows } = await db.execute<{ day: string; n: number }>(
    sql`select ${day} as day, count(*)::int as n from ${from} where ${and(
      sql`${at} >= ${range.from.toISOString()}::timestamptz`,
      sql`${at} < ${range.end.toISOString()}::timestamptz`,
      where
    )} group by 1`
  );
  const byDay = new Map(rows.map((r) => [r.day, Number(r.n)]));
  const series = eachDay(range).map((d) => byDay.get(dayKey(d)) ?? 0);
  return { total: series.reduce((a, b) => a + b, 0), series };
}

/**
 * Patients seen, admissions, discharges and surgeries over the last 30 days,
 * counted as Reports & MIS and the administrator's dashboard count them:
 *   Patients seen  OPD visits (beganAsOpdVisit), by the consultant who saw the
 *                  visit (SEEN_BY, Reports' "By consultant")
 *   Admissions     stays admitted in the period, by the consultant admitted under (SEEN_BY)
 *   Discharges     stays discharged in the period, by the treating consultant at discharge
 *   Surgeries      cases completed, by scheduled date (the Surgeries list's Completed tab)
 */
export async function getFigures(now: Date, consultantId: number | null): Promise<Figures> {
  const range = last30Days(now);
  const seenBy = consultantId ? sql`${SEEN_BY} = ${consultantId}` : undefined;
  const [seen, admissions, discharges, surgeries] = await Promise.all([
    perDay(range, sql`"encounter"."started_at"`, sql`"encounter"`, and(beganAsOpdVisit(), seenBy)),
    perDay(
      range,
      sql`"admission"."admitted_at"`,
      sql`"admission" inner join "encounter" on "encounter"."id" = "admission"."encounter_id"`,
      seenBy
    ),
    perDay(
      range,
      sql`"admission"."discharged_at"`,
      sql`"admission" inner join "encounter" on "encounter"."id" = "admission"."encounter_id"`,
      consultantId ? sql`"encounter"."consultant_id" = ${consultantId}` : undefined
    ),
    perDay(
      range,
      sql`"surgery"."scheduled_at"`,
      sql`"surgery"`,
      and(sql`"surgery"."status" = ${COMPLETED}`, consultantId ? sql`"surgery"."surgeon_id" = ${consultantId}` : undefined)
    ),
  ]);
  return { range, seen, admissions, discharges, surgeries };
}
