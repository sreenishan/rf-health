import { and, asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, consultant, db, encounter, first, patient, surgery, surgeryEvent } from "@/lib/db";
import { LAB_ORDER_STATUS, RADIOLOGY_STATUS } from "@/lib/constants";
import { activeConsultants, specialtiesByConsultant, specialtiesOf } from "@/lib/consultant-specialties";
import { getSpecialties, getSpecialty, specialtyRank } from "@/lib/specialties";
import type { Tone } from "@/components/ui/badge";
import {
  AWAITING_REVIEW,
  CANCELLED,
  COMPLETED,
  FIT,
  NOT_FIT,
  ON_THE_LIST,
  PENDING_FOLLOW_UP,
  SCHEDULED,
  type InvestigationLink,
  type SurgeryStatus,
} from "@/lib/surgery";
import { addDays, startOfDay } from "@/app/(app)/appointments/_lib/scheduling";
import { LAB_STAGE_TONE, labRows } from "@/app/(app)/lab/_lib/queries";
import { addendaFor, radiologyRows } from "@/app/(app)/radiology/_lib/queries";

/**
 * Reading surgery cases: the surgery list, one case's record, a patient's
 * cases, who can be planned for, and the two dashboard helpers. Every screen
 * reads through here, so a count on the dashboard always matches the list its
 * card links to.
 */

/** One row of any surgery list: the case with its patient and surgeon. */
const listColumns = {
  id: surgery.id,
  status: surgery.status,
  procedureName: surgery.procedureName,
  specialty: surgery.specialty,
  tentativeDate: surgery.tentativeDate,
  preferredTheatre: surgery.preferredTheatre,
  theatre: surgery.theatre,
  scheduledAt: surgery.scheduledAt,
  durationMinutes: surgery.durationMinutes,
  decision: surgery.decision,
  decisionAt: surgery.decisionAt,
  reviewOn: surgery.reviewOn,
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
};

export type SurgeryRow = {
  id: number;
  status: string;
  procedureName: string;
  /** The surgeon's specialty when the case was planned. */
  specialty: string;
  tentativeDate: Date | null;
  preferredTheatre: string | null;
  theatre: string | null;
  scheduledAt: Date | null;
  durationMinutes: number | null;
  decision: string | null;
  decisionAt: Date | null;
  reviewOn: Date | null;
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
};

function listQuery() {
  return db
    .select(listColumns)
    .from(surgery)
    .innerJoin(patient, eq(patient.id, surgery.patientId))
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId));
}

/* ── The surgery list ────────────────────────────────────────────────────── */

export const LIST_TABS = {
  awaiting: "Awaiting review",
  pending: "Decisions pending follow-up",
  ready: "Ready to schedule",
  scheduled: "Scheduled",
  completed: "Completed",
  closed: "Cancelled / Not fit",
} as const;
export type ListTab = keyof typeof LIST_TABS;

export function isListTab(value: string | undefined): value is ListTab {
  return !!value && Object.hasOwn(LIST_TABS, value);
}

/** The statuses each tab holds. */
export const TAB_STATUSES: Record<ListTab, SurgeryStatus[]> = {
  awaiting: AWAITING_REVIEW,
  pending: PENDING_FOLLOW_UP,
  ready: [FIT],
  scheduled: [SCHEDULED],
  completed: [COMPLETED],
  closed: [CANCELLED, NOT_FIT],
};

/**
 * The date each tab's range filter and order read:
 *   Awaiting review     when the case was planned (longest waiting first)
 *   Pending follow-up   the review-on day of a deferral, else when the
 *                       investigations were asked for (soonest first)
 *   Ready to schedule   when it was found fit (longest waiting first)
 *   Scheduled           the scheduled start (soonest first)
 *   Completed           the scheduled start (newest first)
 *   Cancelled / Not fit when it was closed (newest first)
 */
const tabDate: Record<ListTab, SQL> = {
  awaiting: sql`${surgery.createdAt}`,
  pending: sql`coalesce(${surgery.reviewOn}, ${surgery.decisionAt})`,
  ready: sql`${surgery.decisionAt}`,
  scheduled: sql`${surgery.scheduledAt}`,
  completed: sql`${surgery.scheduledAt}`,
  closed: sql`${surgery.statusAt}`,
};

export const TAB_RANGE_LABEL: Record<ListTab, string> = {
  awaiting: "Range: date planned",
  pending: "Range: review-on date, or date investigations were asked for",
  ready: "Range: date found fit",
  scheduled: "Range: scheduled date",
  completed: "Range: scheduled date",
  closed: "Range: date closed",
};

const NEWEST_FIRST: ListTab[] = ["completed", "closed"];

export type ListFilter = {
  tab: ListTab;
  /** Local midnight of the first day, inclusive. */
  from?: Date;
  /** Local midnight of the last day, inclusive (the day itself is included). */
  to?: Date;
  surgeonId?: number;
};

function whereFor(filter: ListFilter): SQL | undefined {
  const at = tabDate[filter.tab];
  const toEnd = filter.to ? addDays(filter.to, 1) : undefined;
  return and(
    inArray(surgery.status, TAB_STATUSES[filter.tab]),
    filter.from ? sql`${at} >= ${filter.from.toISOString()}::timestamptz` : undefined,
    toEnd ? sql`${at} < ${toEnd.toISOString()}::timestamptz` : undefined,
    filter.surgeonId ? eq(surgery.surgeonId, filter.surgeonId) : undefined
  );
}

function orderFor(tab: ListTab) {
  const at = tabDate[tab];
  return NEWEST_FIRST.includes(tab) ? [sql`${at} desc nulls last`, desc(surgery.id)] : [sql`${at} asc nulls last`, asc(surgery.id)];
}

export const LIST_LIMIT = 200;

export async function listSurgeries(filter: ListFilter): Promise<SurgeryRow[]> {
  return await listQuery()
    .where(whereFor(filter))
    .orderBy(...orderFor(filter.tab))
    .limit(LIST_LIMIT);
}

/** How many cases each tab holds under the same filters. */
export async function countSurgeries(filter: Omit<ListFilter, "tab">): Promise<Record<ListTab, number>> {
  const tabs = Object.keys(LIST_TABS) as ListTab[];
  const row = await db
    .select(
      Object.fromEntries(
        tabs.map((tab) => [tab, sql<number>`(count(*) filter (where ${whereFor({ ...filter, tab })}))::int`])
      ) as Record<ListTab, SQL<number>>
    )
    .from(surgery)
    .then(first);
  return Object.fromEntries(tabs.map((t) => [t, row?.[t] ?? 0])) as Record<ListTab, number>;
}

/* ── Who can be planned for ──────────────────────────────────────────────── */

export type PlannableSurgeon = { id: number; name: string; department: string };

/**
 * The consultants a surgery can be planned with right now: the active ones
 * who practise at least one specialty that is active and performs surgery
 * (Masters, Specialties; any of their specialties since 0020, primary first),
 * shown under that specialty, in master order, then by name. Empty when no
 * specialty is set up for surgery; then no screen offers "Plan Surgery".
 */
export async function plannableSurgeons(): Promise<PlannableSurgeon[]> {
  const capable = new Set(
    (await getSpecialties({ activeOnly: true })).filter((s) => s.performsSurgery).map((s) => s.name)
  );
  if (capable.size === 0) return [];
  const active = await activeConsultants();
  const [practised, rank] = await Promise.all([specialtiesByConsultant(active), specialtyRank()]);
  const rows = active.flatMap((c) => {
    const department = (practised.get(c.id) ?? []).find((d) => capable.has(d));
    return department ? [{ id: c.id, name: c.name, department }] : [];
  });
  return rows.sort((a, b) => rank(a.department) - rank(b.department) || a.name.localeCompare(b.name));
}

/**
 * Can this surgeon operate right now: does any specialty they practise (0020;
 * their department alone for a consultant with no specialty links) perform
 * surgery while active? What scheduling and rescheduling check too.
 */
export async function surgeonOperatesNow(surgeon: { id: number; department: string }): Promise<boolean> {
  const list = await specialtiesOf(surgeon);
  for (const d of list) if (await specialtyPerformsSurgeryNow(d)) return true;
  return false;
}

/** Is this specialty, right now, active and performing surgery? */
export async function specialtyPerformsSurgeryNow(department: string): Promise<boolean> {
  const s = await getSpecialty(department);
  return !!s && s.active && s.performsSurgery;
}

/* ── One case ────────────────────────────────────────────────────────────── */

const createdByUser = alias(appUser, "created_by_user");
const decisionByUser = alias(appUser, "decision_by_user");

export async function getSurgery(surgeryId: number) {
  return await db
    .select({
      surgery,
      patient,
      surgeon: consultant,
      createdByName: createdByUser.name,
      decisionByName: decisionByUser.name,
    })
    .from(surgery)
    .innerJoin(patient, eq(patient.id, surgery.patientId))
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId))
    .leftJoin(createdByUser, eq(createdByUser.id, surgery.createdBy))
    .leftJoin(decisionByUser, eq(decisionByUser.id, surgery.decisionBy))
    .where(eq(surgery.id, surgeryId))
    .then(first);
}

/** A case's status history, oldest first, with who made each move. */
export async function surgeryEvents(surgeryId: number) {
  return await db
    .select({
      id: surgeryEvent.id,
      fromStatus: surgeryEvent.fromStatus,
      toStatus: surgeryEvent.toStatus,
      reason: surgeryEvent.reason,
      detail: surgeryEvent.detail,
      at: surgeryEvent.at,
      userName: appUser.name,
    })
    .from(surgeryEvent)
    .leftJoin(appUser, eq(appUser.id, surgeryEvent.byUser))
    .where(eq(surgeryEvent.surgeryId, surgeryId))
    .orderBy(asc(surgeryEvent.at), asc(surgeryEvent.id));
}
export type SurgeryEventRow = Awaited<ReturnType<typeof surgeryEvents>>[number];

/** One case as a list row (the clash named on a refused scheduling). */
export async function surgeryRow(surgeryId: number): Promise<SurgeryRow | undefined> {
  return await listQuery().where(eq(surgery.id, surgeryId)).then(first);
}

/** The visit or admission a case belongs to, for its record. */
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

/** Every case of one patient, newest first (by start, else tentative date, else when planned). */
export async function patientSurgeries(patientId: number): Promise<SurgeryRow[]> {
  return await listQuery()
    .where(eq(surgery.patientId, patientId))
    .orderBy(desc(sql`coalesce(${surgery.scheduledAt}, ${surgery.tentativeDate}, ${surgery.createdAt})`), desc(surgery.id));
}

/* ── The patient's existing orders, for an investigations decision ───────── */

export type PatientOrder = InvestigationLink & {
  name: string;
  orderedAt: Date;
  stage: string;
  tone: Tone;
  /** The released report, when there is one. */
  reportHref: string | null;
  /**
   * How the report was corrected after the fact (GAP-008): "Amended" for a lab
   * result amended after release, "Addendum" (or "2 addenda") for a signed
   * imaging report with addenda; null otherwise.
   */
  correction: string | null;
};

/** "Addendum", "2 addenda", or null for a report with none. */
function addendaLabel(n: number): string | null {
  if (n === 0) return null;
  return n === 1 ? "Addendum" : `${n} addenda`;
}

const RADIOLOGY_TONE: Record<string, Tone> = { ordered: "neutral", performed: "info", reported: "ok" };

/**
 * The patient's lab and radiology orders, newest first, with where each
 * stands, read through the lab and radiology modules' own queries so the stage
 * is the one those screens show.
 */
export async function patientOrders(patientId: number): Promise<PatientOrder[]> {
  const [labs, imaging] = await Promise.all([labRows(), radiologyRows()]);
  const addenda = await addendaFor(imaging.filter((r) => r.patient.id === patientId && r.report).map((r) => r.order.id));
  const lab: PatientOrder[] = labs
    .filter((r) => r.patient.id === patientId)
    .map((r) => ({
      kind: "lab",
      orderId: r.order.id,
      name: r.order.testName,
      orderedAt: r.order.orderedAt,
      stage: LAB_ORDER_STATUS[r.stage],
      tone: LAB_STAGE_TONE[r.stage],
      reportHref: r.stage === "validated" ? `/print/lab-report/${r.order.id}` : null,
      correction: r.order.amendedAt ? "Amended" : null,
    }));
  const rad: PatientOrder[] = imaging
    .filter((r) => r.patient.id === patientId)
    .map((r) => ({
      kind: "radiology",
      orderId: r.order.id,
      name: r.order.studyName,
      orderedAt: r.order.orderedAt,
      stage: RADIOLOGY_STATUS[r.order.status as keyof typeof RADIOLOGY_STATUS] ?? r.order.status,
      tone: RADIOLOGY_TONE[r.order.status] ?? "neutral",
      reportHref: r.report ? `/print/radiology-report/${r.order.id}` : null,
      correction: addendaLabel(addenda.get(r.order.id)?.length ?? 0),
    }));
  return [...lab, ...rad].sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime() || b.orderId - a.orderId);
}

/* ── Dashboard ───────────────────────────────────────────────────────────── */

/**
 * The figures for a dashboard card, counted exactly as the surgery list's tabs
 * count them (with no filters):
 *   awaitingReview   tentative or under review (Awaiting review)
 *   readyToSchedule  found fit, not yet scheduled (Ready to schedule)
 *   today            scheduled, starting today (the Scheduled tab for today)
 *   upcoming7        scheduled, starting in the 7 days after today
 */
export async function getSurgeryCounts(
  now: Date = new Date()
): Promise<{ awaitingReview: number; readyToSchedule: number; today: number; upcoming7: number }> {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const weekOut = addDays(tomorrow, 7);
  const t0 = today.toISOString();
  const t1 = tomorrow.toISOString();
  const t8 = weekOut.toISOString();
  const row = await db
    .select({
      awaitingReview: sql<number>`(count(*) filter (where ${whereFor({ tab: "awaiting" })}))::int`,
      readyToSchedule: sql<number>`(count(*) filter (where ${whereFor({ tab: "ready" })}))::int`,
      today: sql<number>`(count(*) filter (where ${surgery.status} = ${SCHEDULED} and ${surgery.scheduledAt} >= ${t0}::timestamptz and ${surgery.scheduledAt} < ${t1}::timestamptz))::int`,
      upcoming7: sql<number>`(count(*) filter (where ${surgery.status} = ${SCHEDULED} and ${surgery.scheduledAt} >= ${t1}::timestamptz and ${surgery.scheduledAt} < ${t8}::timestamptz))::int`,
    })
    .from(surgery)
    .then(first);
  return {
    awaitingReview: row?.awaitingReview ?? 0,
    readyToSchedule: row?.readyToSchedule ?? 0,
    today: row?.today ?? 0,
    upcoming7: row?.upcoming7 ?? 0,
  };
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
  specialty: string;
};

/**
 * Today's theatre list in start order (scheduled and completed), for a dashboard card. `surgeonId`
 * narrows it to one surgeon's cases (the doctor's dashboard), as the list's surgeon filter does.
 */
export async function getTodaysSurgeries(now: Date = new Date(), limit = 8, surgeonId?: number | null): Promise<TodaysSurgery[]> {
  const today = startOfDay(now);
  const tomorrow = addDays(today, 1);
  const rows = await listQuery()
    .where(
      and(
        inArray(surgery.status, ON_THE_LIST),
        sql`${surgery.scheduledAt} >= ${today.toISOString()}::timestamptz`,
        sql`${surgery.scheduledAt} < ${tomorrow.toISOString()}::timestamptz`,
        surgeonId ? eq(surgery.surgeonId, surgeonId) : undefined
      )
    )
    .orderBy(asc(surgery.scheduledAt), asc(surgery.id))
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
    specialty: r.specialty,
  }));
}
