import "server-only";
import { aliasedTable, and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { appUser, asset, db, department, first, maintenanceEvent, maintenancePlan, maintenanceTicket, moduleAccessGrant } from "@/lib/db";
import { addIsoDays } from "@/lib/assets";
import {
  DUE_SOON_DAYS,
  OPEN_TICKET_STATUSES,
  PRIORITY_RANK,
  coverStatus,
  type CoverStatus,
  type MaintenancePlanKind,
  type MaintenancePriority,
  type MaintenanceTicketKind,
  type MaintenanceTicketStatus,
} from "@/lib/maintenance";

/**
 * Reads for the Maintenance screens and Report a Fault (owner decisions, 29
 * Nov 2026; migration 0033). Writes are the actions' (@/app/actions/maintenance).
 */

const reporter = aliasedTable(appUser, "reporter");
const assignee = aliasedTable(appUser, "assignee");
const resolver = aliasedTable(appUser, "resolver");

/** The transaction type, so the actions read under their own locks. */
type Reader = Pick<typeof db, "select">;

export type TicketRow = {
  id: number;
  assetId: number;
  assetTag: string;
  assetName: string;
  departmentId: number;
  department: string;
  location: string | null;
  planId: number | null;
  kind: MaintenanceTicketKind;
  status: MaintenanceTicketStatus;
  priority: MaintenancePriority;
  problem: string;
  reportedBy: number;
  reportedByName: string | null;
  reportedAt: Date;
  assignedTo: number | null;
  assignedToName: string | null;
  resolution: string | null;
  cost: number | null;
  vendor: string | null;
  resolvedByName: string | null;
  resolvedAt: Date | null;
  updatedAt: Date;
};

function ticketQuery(reader: Reader = db) {
  return reader
    .select({
      id: maintenanceTicket.id,
      assetId: maintenanceTicket.assetId,
      assetTag: asset.assetTag,
      assetName: asset.name,
      departmentId: asset.departmentId,
      department: department.name,
      location: asset.location,
      planId: maintenanceTicket.planId,
      kind: maintenanceTicket.kind,
      status: maintenanceTicket.status,
      priority: maintenanceTicket.priority,
      problem: maintenanceTicket.problem,
      reportedBy: maintenanceTicket.reportedBy,
      reportedByName: reporter.name,
      reportedAt: maintenanceTicket.reportedAt,
      assignedTo: maintenanceTicket.assignedTo,
      assignedToName: assignee.name,
      resolution: maintenanceTicket.resolution,
      cost: maintenanceTicket.cost,
      vendor: maintenanceTicket.vendor,
      resolvedByName: resolver.name,
      resolvedAt: maintenanceTicket.resolvedAt,
      updatedAt: maintenanceTicket.updatedAt,
    })
    .from(maintenanceTicket)
    .innerJoin(asset, eq(asset.id, maintenanceTicket.assetId))
    .innerJoin(department, eq(department.id, asset.departmentId))
    .leftJoin(reporter, eq(reporter.id, maintenanceTicket.reportedBy))
    .leftJoin(assignee, eq(assignee.id, maintenanceTicket.assignedTo))
    .leftJoin(resolver, eq(resolver.id, maintenanceTicket.resolvedBy))
    .$dynamic();
}

const openTickets = inArray(maintenanceTicket.status, [...OPEN_TICKET_STATUSES]);

/** Urgent first, then normal, then low; the oldest report first within each. */
function byQueueOrder(rows: TicketRow[]): TicketRow[] {
  return [...rows].sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.reportedAt.getTime() - b.reportedAt.getTime() || a.id - b.id);
}

/** Every open ticket (open, in progress, on hold), in queue order. At most 300. */
export async function openQueue(): Promise<TicketRow[]> {
  const rows = await ticketQuery().where(openTickets).orderBy(asc(maintenanceTicket.reportedAt)).limit(300);
  return byQueueOrder(rows);
}

/** The most recently closed tickets (resolved or cancelled), newest first. */
export async function recentlyClosed(limit = 10): Promise<TicketRow[]> {
  return await ticketQuery()
    .where(inArray(maintenanceTicket.status, ["resolved", "cancelled"]))
    .orderBy(desc(maintenanceTicket.updatedAt), desc(maintenanceTicket.id))
    .limit(limit);
}

/** One ticket with its asset, department and the names of who reported, has and resolved it; undefined when not on record. */
export async function ticketRecord(id: number): Promise<TicketRow | undefined> {
  return await ticketQuery().where(eq(maintenanceTicket.id, id)).then(first);
}

/** A ticket's steps, oldest first, with who took each. */
export async function ticketEvents(ticketId: number) {
  return await db
    .select({
      id: maintenanceEvent.id,
      action: maintenanceEvent.action,
      note: maintenanceEvent.note,
      at: maintenanceEvent.at,
      byName: appUser.name,
    })
    .from(maintenanceEvent)
    .leftJoin(appUser, eq(appUser.id, maintenanceEvent.byUser))
    .where(eq(maintenanceEvent.ticketId, ticketId))
    .orderBy(asc(maintenanceEvent.at), asc(maintenanceEvent.id));
}

/** One asset's tickets, newest report first (its maintenance history). */
export async function assetTickets(assetId: number): Promise<TicketRow[]> {
  return await ticketQuery()
    .where(eq(maintenanceTicket.assetId, assetId))
    .orderBy(desc(maintenanceTicket.reportedAt), desc(maintenanceTicket.id))
    .limit(200);
}

/** The tickets this login reported, newest first. At most 50. */
export async function myReports(userId: number): Promise<TicketRow[]> {
  return await ticketQuery()
    .where(eq(maintenanceTicket.reportedBy, userId))
    .orderBy(desc(maintenanceTicket.reportedAt), desc(maintenanceTicket.id))
    .limit(50);
}

/** The open tickets on a department's equipment, in queue order. */
export async function departmentOpenTickets(departmentId: number): Promise<TicketRow[]> {
  const rows = await ticketQuery()
    .where(and(openTickets, eq(asset.departmentId, departmentId)))
    .orderBy(asc(maintenanceTicket.reportedAt))
    .limit(200);
  return byQueueOrder(rows);
}

/**
 * A department's equipment still held (not disposed), by tag, with the open
 * breakdown on each if there is one: the Report a Fault form's choices.
 */
export async function departmentAssets(departmentId: number) {
  const open = aliasedTable(maintenanceTicket, "open_breakdown");
  return await db
    .select({
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      location: asset.location,
      condition: asset.condition,
      openBreakdownId: open.id,
    })
    .from(asset)
    .leftJoin(open, and(eq(open.assetId, asset.id), eq(open.kind, "breakdown"), inArray(open.status, [...OPEN_TICKET_STATUSES])))
    .where(and(eq(asset.departmentId, departmentId), ne(asset.status, "disposed")))
    .orderBy(asc(asset.assetTag));
}

/** The asset's open breakdown, if any. Read by reportFault under the asset's lock. */
export async function openBreakdownOf(assetId: number, reader: Reader = db) {
  return await reader
    .select({ id: maintenanceTicket.id, status: maintenanceTicket.status })
    .from(maintenanceTicket)
    .where(and(eq(maintenanceTicket.assetId, assetId), eq(maintenanceTicket.kind, "breakdown"), openTickets))
    .for("update")
    .then(first);
}

/** The plan's open job, if any. Read under the plan's lock. */
export async function openJobOf(planId: number, reader: Reader = db) {
  return await reader
    .select({ id: maintenanceTicket.id, status: maintenanceTicket.status })
    .from(maintenanceTicket)
    .where(and(eq(maintenanceTicket.planId, planId), openTickets))
    .then(first);
}

/* ── Plans ───────────────────────────────────────────────────────────────── */

export type PlanRow = {
  id: number;
  assetId: number;
  assetTag: string;
  assetName: string;
  assetStatus: string;
  department: string;
  kind: MaintenancePlanKind;
  intervalDays: number;
  nextDue: string;
  vendor: string | null;
  notes: string | null;
  active: boolean;
  openJobId: number | null;
};

function planQuery() {
  const job = aliasedTable(maintenanceTicket, "open_job");
  return db
    .select({
      id: maintenancePlan.id,
      assetId: maintenancePlan.assetId,
      assetTag: asset.assetTag,
      assetName: asset.name,
      assetStatus: asset.status,
      department: department.name,
      kind: maintenancePlan.kind,
      intervalDays: maintenancePlan.intervalDays,
      nextDue: maintenancePlan.nextDue,
      vendor: maintenancePlan.vendor,
      notes: maintenancePlan.notes,
      active: maintenancePlan.active,
      openJobId: job.id,
    })
    .from(maintenancePlan)
    .innerJoin(asset, eq(asset.id, maintenancePlan.assetId))
    .innerJoin(department, eq(department.id, asset.departmentId))
    .leftJoin(job, and(eq(job.planId, maintenancePlan.id), inArray(job.status, [...OPEN_TICKET_STATUSES])))
    .$dynamic();
}

/** Plans by next due date: the active ones (default), or every plan. */
export async function planList(filter: { active: boolean | "all" }): Promise<PlanRow[]> {
  return await planQuery()
    .where(filter.active === "all" ? undefined : eq(maintenancePlan.active, filter.active))
    .orderBy(asc(maintenancePlan.nextDue), asc(asset.assetTag), asc(maintenancePlan.id));
}

/**
 * Active plans due within DUE_SOON_DAYS of `today` or overdue, on equipment
 * still held, by due date.
 */
export async function duePlans(today: string): Promise<PlanRow[]> {
  return await planQuery()
    .where(and(eq(maintenancePlan.active, true), lte(maintenancePlan.nextDue, addIsoDays(today, DUE_SOON_DAYS)), ne(asset.status, "disposed")))
    .orderBy(asc(maintenancePlan.nextDue), asc(asset.assetTag));
}

/** One plan, or undefined. */
export async function planRecord(id: number): Promise<PlanRow | undefined> {
  return await planQuery().where(eq(maintenancePlan.id, id)).then(first);
}

/** One asset's plans, active first. */
export async function assetPlans(assetId: number): Promise<PlanRow[]> {
  return await planQuery()
    .where(eq(maintenancePlan.assetId, assetId))
    .orderBy(desc(maintenancePlan.active), asc(maintenancePlan.nextDue));
}

/** Equipment a plan may be made for: every asset still held, by tag, with its department. */
export async function plannableAssets() {
  return await db
    .select({ id: asset.id, assetTag: asset.assetTag, name: asset.name, department: department.name })
    .from(asset)
    .innerJoin(department, eq(department.id, asset.departmentId))
    .where(ne(asset.status, "disposed"))
    .orderBy(asc(asset.assetTag));
}

/* ── Reminders ───────────────────────────────────────────────────────────── */

export type Reminder = {
  key: string;
  kind: "warranty" | "amc" | MaintenancePlanKind;
  assetId: number;
  assetTag: string;
  assetName: string;
  department: string;
  date: string;
  /** For a warranty or AMC: ending soon or ended. */
  cover: CoverStatus | null;
  /** For a plan: its id and open job, if any. */
  planId: number | null;
  openJobId: number | null;
};

/**
 * What the team is reminded of, by date: each warranty or AMC ending within
 * 30 days or ended (coverStatus), and each active preventive or calibration
 * plan due within 7 days or overdue, on equipment still held.
 */
export async function maintenanceReminders(today: string): Promise<Reminder[]> {
  const until = addIsoDays(today, 30);
  const covers = await db
    .select({
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      status: asset.status,
      department: department.name,
      warrantyEnd: asset.warrantyEnd,
      amcEnd: asset.amcEnd,
    })
    .from(asset)
    .innerJoin(department, eq(department.id, asset.departmentId))
    .where(and(ne(asset.status, "disposed"), or(lte(asset.warrantyEnd, until), lte(asset.amcEnd, until))))
    .orderBy(asc(asset.assetTag));
  const out: Reminder[] = [];
  for (const a of covers) {
    for (const kind of ["warranty", "amc"] as const) {
      const date = kind === "warranty" ? a.warrantyEnd : a.amcEnd;
      const cover = date ? coverStatus(kind, date, today, a.status) : null;
      if (!date || !cover) continue;
      out.push({ key: `${kind}-${a.id}`, kind, assetId: a.id, assetTag: a.assetTag, assetName: a.name, department: a.department, date, cover, planId: null, openJobId: null });
    }
  }
  for (const p of await duePlans(today)) {
    out.push({
      key: `plan-${p.id}`,
      kind: p.kind,
      assetId: p.assetId,
      assetTag: p.assetTag,
      assetName: p.assetName,
      department: p.department,
      date: p.nextDue,
      cover: null,
      planId: p.id,
      openJobId: p.openJobId,
    });
  }
  return out.sort((x, y) => x.date.localeCompare(y.date) || x.assetTag.localeCompare(y.assetTag));
}

/* ── The team ────────────────────────────────────────────────────────────── */

/**
 * The maintenance team a ticket may be assigned to: every enabled login that
 * is the administrator or holds an active grant of the Maintenance module, by
 * name. (hasModule asks the same of one login.)
 */
export async function maintenanceTeam(reader: Reader = db) {
  const granted = reader
    .select({ userId: moduleAccessGrant.userId })
    .from(moduleAccessGrant)
    .where(and(eq(moduleAccessGrant.module, "maintenance"), isNull(moduleAccessGrant.revokedAt)));
  return await reader
    .select({ id: appUser.id, name: appUser.name, role: appUser.role })
    .from(appUser)
    .where(and(eq(appUser.active, true), or(eq(appUser.role, "admin"), inArray(appUser.id, granted))))
    .orderBy(asc(appUser.name));
}

/* ── Figures ─────────────────────────────────────────────────────────────── */

/**
 * The dashboard's figures: open tickets, urgent open tickets, overdue active
 * plans (on equipment still held), and what resolved jobs cost this calendar
 * month (from the first of `today`'s month).
 */
export async function maintenanceTotals(today: string) {
  const monthStart = `${today.slice(0, 7)}-01`;
  const [tickets, plans, spend] = await Promise.all([
    db
      .select({
        open: sql<number>`count(*)::int`,
        urgent: sql<number>`(count(*) filter (where ${maintenanceTicket.priority} = 'urgent'))::int`,
      })
      .from(maintenanceTicket)
      .where(openTickets)
      .then(first),
    db
      .select({ overdue: sql<number>`count(*)::int` })
      .from(maintenancePlan)
      .innerJoin(asset, eq(asset.id, maintenancePlan.assetId))
      .where(and(eq(maintenancePlan.active, true), sql`${maintenancePlan.nextDue} < ${today}::date`, ne(asset.status, "disposed")))
      .then(first),
    db
      .select({ cost: sql<number>`coalesce(sum(${maintenanceTicket.cost}), 0)::bigint` })
      .from(maintenanceTicket)
      .where(and(eq(maintenanceTicket.status, "resolved"), gte(maintenanceTicket.resolvedAt, new Date(`${monthStart}T00:00:00`))))
      .then(first),
  ]);
  return {
    open: tickets?.open ?? 0,
    urgent: tickets?.urgent ?? 0,
    overduePlans: plans?.overdue ?? 0,
    monthCost: Number(spend?.cost ?? 0),
  };
}
