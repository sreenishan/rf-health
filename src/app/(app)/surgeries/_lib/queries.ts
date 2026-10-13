import { and, asc, desc, eq, gte, inArray, lt, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, consultant, db, encounter, first, patient, surgery, surgeryEvent } from "@/lib/db";
import { CANCELLED, COMPLETED, ON_THE_LIST, PLANNED, SCHEDULED } from "@/lib/surgery";
import { addDays, startOfDay } from "@/app/(app)/appointments/_lib/scheduling";

/**
 * Reading surgeries: the OT list, one surgery's record, a patient's surgeries,
 * and the two dashboard helpers. Every screen reads through here, so a count
 * on the dashboard always matches the list its card links to.
 */

/** One row of any surgery list: the surgery with its patient and surgeon. */
const listColumns = {
  id: surgery.id,
  status: surgery.status,
  procedureName: surgery.procedureName,
  theatre: surgery.theatre,
  scheduledAt: surgery.scheduledAt,
  durationMinutes: surgery.durationMinutes,
  statusAt: surgery.statusAt,
  statusReason: surgery.statusReason,
  createdAt: surgery.createdAt,
  patientId: patient.id,
  patientName: patient.name,
  uhid: patient.uhid,
  age: patient.age,
  sex: patient.sex,
  surgeonId: consultant.id,
  surgeonName: consultant.name,
  department: consultant.department,
};

export type SurgeryRow = {
  id: number;
  status: string;
  procedureName: string;
  theatre: string | null;
  scheduledAt: Date | null;
  durationMinutes: number | null;
  statusAt: Date | null;
  statusReason: string | null;
  createdAt: Date;
  patientId: number;
  patientName: string;
  uhid: string;
  age: number;
  sex: string;
  surgeonId: number;
  surgeonName: string;
  department: string;
};

function listQuery() {
  return db
    .select(listColumns)
    .from(surgery)
    .innerJoin(patient, eq(patient.id, surgery.patientId))
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId));
}

/* ── The OT list ─────────────────────────────────────────────────────────── */

export const LIST_TABS = {
  today: "Today",
  upcoming: "Upcoming",
  planned: "Planned",
  overdue: "Not closed",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;
export type ListTab = keyof typeof LIST_TABS;

/** Tabs that the date range narrows. Today is today; overdue is everything before it. */
export const RANGED_TABS: ListTab[] = ["upcoming", "planned", "completed", "cancelled"];

export type ListFilter = {
  tab: ListTab;
  /** Local midnight of the first day, inclusive. */
  from?: Date;
  /** Local midnight of the last day, inclusive (the day itself is included). */
  to?: Date;
  surgeonId?: number;
};

/**
 * What each tab holds.
 *   Today       scheduled or completed, starting today (the day's theatre list)
 *   Upcoming    scheduled, starting tomorrow or later
 *   Planned     planned, no theatre or time yet (range: when it was planned)
 *   Not closed  scheduled, but starting before today: done or not, it still
 *               needs recording as completed or cancelling
 *   Completed   range: the scheduled start
 *   Cancelled   range: when it was cancelled
 */
function whereFor(filter: ListFilter, now: Date): SQL | undefined {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const from = filter.from;
  const toEnd = filter.to ? addDays(filter.to, 1) : undefined;
  const bySurgeon = filter.surgeonId ? eq(surgery.surgeonId, filter.surgeonId) : undefined;
  const range = (col: typeof surgery.scheduledAt | typeof surgery.createdAt | typeof surgery.statusAt) =>
    and(from ? gte(col, from) : undefined, toEnd ? lt(col, toEnd) : undefined);

  switch (filter.tab) {
    case "today":
      return and(inArray(surgery.status, ON_THE_LIST), gte(surgery.scheduledAt, today), lt(surgery.scheduledAt, tomorrow), bySurgeon);
    case "upcoming":
      return and(
        eq(surgery.status, SCHEDULED),
        gte(surgery.scheduledAt, from && from > tomorrow ? from : tomorrow),
        toEnd ? lt(surgery.scheduledAt, toEnd) : undefined,
        bySurgeon
      );
    case "planned":
      return and(eq(surgery.status, PLANNED), range(surgery.createdAt), bySurgeon);
    case "overdue":
      return and(eq(surgery.status, SCHEDULED), lt(surgery.scheduledAt, today), bySurgeon);
    case "completed":
      return and(eq(surgery.status, COMPLETED), range(surgery.scheduledAt), bySurgeon);
    case "cancelled":
      return and(eq(surgery.status, CANCELLED), range(surgery.statusAt), bySurgeon);
  }
}

function orderFor(tab: ListTab) {
  switch (tab) {
    case "today":
    case "upcoming":
    case "overdue":
      return [asc(surgery.scheduledAt), asc(surgery.id)];
    case "planned":
      // Longest waiting first.
      return [asc(surgery.createdAt), asc(surgery.id)];
    case "completed":
      return [desc(surgery.scheduledAt), desc(surgery.id)];
    case "cancelled":
      return [desc(surgery.statusAt), desc(surgery.id)];
  }
}

export const LIST_LIMIT = 200;

export async function listSurgeries(filter: ListFilter, now: Date = new Date()): Promise<SurgeryRow[]> {
  return await listQuery()
    .where(whereFor(filter, now))
    .orderBy(...orderFor(filter.tab))
    .limit(LIST_LIMIT);
}

/** How many surgeries each tab holds under the same filters. */
export async function countSurgeries(
  filter: Omit<ListFilter, "tab">,
  now: Date = new Date()
): Promise<Record<ListTab, number>> {
  const tabs = Object.keys(LIST_TABS) as ListTab[];
  const counts = await Promise.all(
    tabs.map((tab) =>
      db
        .select({ n: sql<number>`count(*)::int` })
        .from(surgery)
        .where(whereFor({ ...filter, tab }, now))
        .then((r) => r[0]?.n ?? 0)
    )
  );
  return Object.fromEntries(tabs.map((t, i) => [t, counts[i]])) as Record<ListTab, number>;
}

/* ── One surgery ─────────────────────────────────────────────────────────── */

const createdByUser = alias(appUser, "created_by_user");

export async function getSurgery(surgeryId: number) {
  return await db
    .select({
      surgery,
      patient,
      surgeon: consultant,
      createdByName: createdByUser.name,
    })
    .from(surgery)
    .innerJoin(patient, eq(patient.id, surgery.patientId))
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId))
    .leftJoin(createdByUser, eq(createdByUser.id, surgery.createdBy))
    .where(eq(surgery.id, surgeryId))
    .then(first);
}

/** A surgery's status history, oldest first, with who made each move. */
export async function surgeryEvents(surgeryId: number) {
  return await db
    .select({
      id: surgeryEvent.id,
      fromStatus: surgeryEvent.fromStatus,
      toStatus: surgeryEvent.toStatus,
      reason: surgeryEvent.reason,
      at: surgeryEvent.at,
      userName: appUser.name,
    })
    .from(surgeryEvent)
    .leftJoin(appUser, eq(appUser.id, surgeryEvent.byUser))
    .where(eq(surgeryEvent.surgeryId, surgeryId))
    .orderBy(asc(surgeryEvent.at), asc(surgeryEvent.id));
}

/** One surgery as a list row (the clash named on a refused scheduling). */
export async function surgeryRow(surgeryId: number): Promise<SurgeryRow | undefined> {
  return await listQuery().where(eq(surgery.id, surgeryId)).then(first);
}

/** The visit or admission a surgery belongs to, for its record. */
export async function linkedEncounter(encounterId: number | null) {
  if (!encounterId) return undefined;
  return await db
    .select({
      id: encounter.id,
      type: encounter.type,
      department: encounter.department,
      startedAt: encounter.startedAt,
      status: encounter.status,
    })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .then(first);
}

/** Every surgery of one patient, newest first (planned ones by when they were planned). */
export async function patientSurgeries(patientId: number): Promise<SurgeryRow[]> {
  return await listQuery()
    .where(eq(surgery.patientId, patientId))
    .orderBy(desc(sql`coalesce(${surgery.scheduledAt}, ${surgery.createdAt})`), desc(surgery.id));
}

/* ── Dashboard ───────────────────────────────────────────────────────────── */

/**
 * The figures for a dashboard card, matching the OT list's tabs:
 *   today      scheduled or completed, starting today (the Today tab)
 *   upcoming7  scheduled, starting in the 7 days after today
 *   planned    planned, not yet scheduled (the Planned tab)
 */
export async function getSurgeryCounts(now: Date = new Date()): Promise<{ today: number; upcoming7: number; planned: number }> {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const weekOut = addDays(tomorrow, 7);
  const t0 = today.toISOString();
  const t1 = tomorrow.toISOString();
  const t8 = weekOut.toISOString();
  const row = await db
    .select({
      today: sql<number>`(count(*) filter (where ${surgery.status} in (${SCHEDULED}, ${COMPLETED}) and ${surgery.scheduledAt} >= ${t0}::timestamptz and ${surgery.scheduledAt} < ${t1}::timestamptz))::int`,
      upcoming7: sql<number>`(count(*) filter (where ${surgery.status} = ${SCHEDULED} and ${surgery.scheduledAt} >= ${t1}::timestamptz and ${surgery.scheduledAt} < ${t8}::timestamptz))::int`,
      planned: sql<number>`(count(*) filter (where ${surgery.status} = ${PLANNED}))::int`,
    })
    .from(surgery)
    .then(first);
  return { today: row?.today ?? 0, upcoming7: row?.upcoming7 ?? 0, planned: row?.planned ?? 0 };
}

export type TodaysSurgery = {
  id: number;
  scheduledAt: Date;
  durationMinutes: number | null;
  theatre: string | null;
  status: string;
  patientId: number;
  patientName: string;
  uhid: string;
  procedureName: string;
  surgeonName: string;
};

/** Today's theatre list in start order (scheduled and completed), for a dashboard card. */
export async function getTodaysSurgeries(now: Date = new Date(), limit = 8): Promise<TodaysSurgery[]> {
  const rows = await listQuery()
    .where(whereFor({ tab: "today" }, now))
    .orderBy(...orderFor("today"))
    .limit(limit);
  return rows.map((r) => ({
    id: r.id,
    scheduledAt: r.scheduledAt!,
    durationMinutes: r.durationMinutes,
    theatre: r.theatre,
    status: r.status,
    patientId: r.patientId,
    patientName: r.patientName,
    uhid: r.uhid,
    procedureName: r.procedureName,
    surgeonName: r.surgeonName,
  }));
}
