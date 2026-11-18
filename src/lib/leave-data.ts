import "server-only";
import { aliasedTable, and, asc, desc, eq, gte, inArray, isNull, lte, sql, type SQL } from "drizzle-orm";
import { appUser, db, department, first, leaveBalance, leaveRequest, leaveType, staff } from "@/lib/db";
import { auditEntries, type AuditEntry } from "@/lib/audit";
import { routeOf, type LeaveRoute, type LeaveStatus, type ManagerLink } from "@/lib/leave";
import { hasModule } from "@/lib/modules";

/**
 * Reads for the leave screens (hospital feedback step 5d). The rules are in
 * @/lib/leave (pure); the writes are src/app/actions/leave.ts.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const staffLogin = aliasedTable(appUser, "leave_staff_login");
const applier = aliasedTable(appUser, "leave_applier");
const decider = aliasedTable(appUser, "leave_decider");
const canceller = aliasedTable(appUser, "leave_canceller");

/** The staff record linked to this login (working here or left), with its department, or undefined. */
export async function staffOfLogin(userId: number) {
  return await db
    .select({
      id: staff.id,
      name: staff.name,
      status: staff.status,
      departmentId: staff.departmentId,
      department: department.name,
      designation: staff.designation,
      reportsTo: staff.reportsTo,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(eq(staff.userId, userId))
    .then(first);
}

/** Leave types by name; only the active ones when `activeOnly`. */
export async function leaveTypes(opts: { activeOnly?: boolean } = {}) {
  return await db
    .select()
    .from(leaveType)
    .where(opts.activeOnly ? eq(leaveType.active, true) : undefined)
    .orderBy(asc(leaveType.name));
}

const REQUEST = {
  id: leaveRequest.id,
  staffId: leaveRequest.staffId,
  staffName: staff.name,
  employeeNo: staff.employeeNo,
  staffStatus: staff.status,
  staffUserId: staff.userId,
  staffRole: staffLogin.role,
  departmentId: staff.departmentId,
  department: department.name,
  leaveTypeId: leaveRequest.leaveTypeId,
  typeName: leaveType.name,
  tracksBalance: leaveType.tracksBalance,
  fromDate: leaveRequest.fromDate,
  toDate: leaveRequest.toDate,
  halfDay: leaveRequest.halfDay,
  days: leaveRequest.days,
  reason: leaveRequest.reason,
  retrospective: leaveRequest.retrospective,
  status: leaveRequest.status,
  appliedBy: leaveRequest.appliedBy,
  appliedByName: applier.name,
  appliedAt: leaveRequest.appliedAt,
  decidedBy: leaveRequest.decidedBy,
  decidedByName: decider.name,
  decidedAt: leaveRequest.decidedAt,
  decisionComment: leaveRequest.decisionComment,
  cancelledByName: canceller.name,
  cancelledAt: leaveRequest.cancelledAt,
  cancelReason: leaveRequest.cancelReason,
  calendarEventId: leaveRequest.calendarEventId,
  // The reporting manager, read by scalar subqueries rather than a second
  // join of staff: drizzle's result type collapses to never when one query
  // joins a table and an alias of it.
  managerStaffId: staff.reportsTo,
  managerName: sql<string | null>`(select m.name from staff m where m.id = ${staff.reportsTo})`,
  managerStatus: sql<"active" | "left" | null>`(select m.status from staff m where m.id = ${staff.reportsTo})`,
  managerUserId: sql<number | null>`(select m.user_id from staff m where m.id = ${staff.reportsTo})`,
  managerUserActive: sql<boolean | null>`(select u.active from staff m join app_user u on u.id = m.user_id where m.id = ${staff.reportsTo})`,
};

function requestRows() {
  return db
    .select(REQUEST)
    .from(leaveRequest)
    .innerJoin(staff, eq(staff.id, leaveRequest.staffId))
    .innerJoin(department, eq(department.id, staff.departmentId))
    .innerJoin(leaveType, eq(leaveType.id, leaveRequest.leaveTypeId))
    .leftJoin(staffLogin, eq(staffLogin.id, staff.userId))
    .leftJoin(applier, eq(applier.id, leaveRequest.appliedBy))
    .leftJoin(decider, eq(decider.id, leaveRequest.decidedBy))
    .leftJoin(canceller, eq(canceller.id, leaveRequest.cancelledBy));
}

/** The rows of requestRows() under a condition (the type every list and page reads). */
async function fetchRequests(where: SQL | undefined) {
  return await requestRows().where(where);
}

type RawRequest = Awaited<ReturnType<typeof fetchRequests>>[number];
export type LeaveRow = RawRequest & { status: LeaveStatus; route: LeaveRoute };

/** The staff record's manager as @/lib/leave routes on it. */
function managerLink(r: Pick<RawRequest, "managerStaffId" | "managerName" | "managerStatus" | "managerUserId" | "managerUserActive">): ManagerLink {
  if (r.managerStaffId === null || r.managerName === null || r.managerStatus === null) return null;
  return { staffId: r.managerStaffId, name: r.managerName, status: r.managerStatus, userId: r.managerUserId, userActive: r.managerUserActive };
}

function withRoute(r: RawRequest): LeaveRow {
  return { ...r, status: r.status as LeaveStatus, route: routeOf(managerLink(r)) };
}

export type LeaveFilter = {
  staffId?: number;
  status?: LeaveStatus[];
  departmentId?: number;
  /** Requests whose dates fall (in part) between these days, inclusive. */
  between?: { first: string; last: string };
  /** Requests of the staff who report to this staff record. */
  reportsTo?: number;
  /** Order: newest application first (default), or by first day. */
  order?: "applied" | "dates";
  limit?: number;
};

/** Leave requests matching the filter, each with who decides it. */
export async function leaveList(f: LeaveFilter = {}): Promise<LeaveRow[]> {
  const conds: SQL[] = [];
  if (f.staffId) conds.push(eq(leaveRequest.staffId, f.staffId));
  if (f.status && f.status.length) conds.push(inArray(leaveRequest.status, f.status));
  if (f.departmentId) conds.push(eq(staff.departmentId, f.departmentId));
  if (f.reportsTo) conds.push(eq(staff.reportsTo, f.reportsTo));
  if (f.between) conds.push(lte(leaveRequest.fromDate, f.between.last), gte(leaveRequest.toDate, f.between.first));
  const q = requestRows()
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(
      ...(f.order === "dates"
        ? [asc(leaveRequest.fromDate), asc(staff.name), asc(leaveRequest.id)]
        : [desc(leaveRequest.appliedAt), desc(leaveRequest.id)])
    );
  const rows = f.limit ? await q.limit(f.limit) : await q;
  return rows.map(withRoute);
}

/** One request, with who decides it, or undefined. */
export async function leaveById(id: number): Promise<LeaveRow | undefined> {
  const r = await requestRows().where(eq(leaveRequest.id, id)).then(first);
  return r ? withRoute(r) : undefined;
}

/** A request's history: every audit row written for it, newest first. */
export async function leaveAudit(id: number): Promise<AuditEntry[]> {
  return await auditEntries({ entity: "leave_request", entityId: id });
}

/** How many staff records report to this one (working here or left). */
export async function reportCount(staffId: number): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(staff)
    .where(eq(staff.reportsTo, staffId))
    .then(first);
  return row?.n ?? 0;
}

/**
 * The pending requests this login may decide as a reporting manager: those
 * of staff whose manager is this login's staff record. (The administrator
 * and a Leave-granted login may decide every one; their list is leaveList.)
 */
export async function awaitingManager(myStaffId: number): Promise<LeaveRow[]> {
  return await leaveList({ reportsTo: myStaffId, status: ["pending"], order: "dates" });
}

export type BalanceLine = {
  leaveTypeId: number;
  typeName: string;
  /** False for Leave without pay: no balance. */
  tracksBalance: boolean;
  /** Null when the type tracks no balance. */
  allotted: number | null;
  used: number;
  /** Days of this type awaiting approval in the year. */
  pending: number;
  /** True when no balance row exists yet: the type's entitlement is shown, and the first approval or adjustment opens it. */
  opening: boolean;
};

/**
 * One staff member's balances for a year: every active type (and any type
 * with a balance or a request that year), each with what is allotted, used
 * and awaiting approval. A type with no balance row yet shows its annual
 * entitlement (the balance it opens with).
 */
export async function balancesOf(staffId: number, year: number): Promise<BalanceLine[]> {
  const [types, rows, pending] = await Promise.all([
    db.select().from(leaveType).orderBy(asc(leaveType.name)),
    db.select().from(leaveBalance).where(and(eq(leaveBalance.staffId, staffId), eq(leaveBalance.year, year))),
    db
      .select({ leaveTypeId: leaveRequest.leaveTypeId, days: sql<string>`sum(${leaveRequest.days})` })
      .from(leaveRequest)
      .where(
        and(
          eq(leaveRequest.staffId, staffId),
          eq(leaveRequest.status, "pending"),
          sql`date_part('year', ${leaveRequest.fromDate}) = ${year}`
        )
      )
      .groupBy(leaveRequest.leaveTypeId),
  ]);
  const byType = new Map(rows.map((r) => [r.leaveTypeId, r]));
  const pendingOf = new Map(pending.map((p) => [p.leaveTypeId, Number(p.days)]));
  return types
    .filter((t) => t.active || byType.has(t.id) || pendingOf.has(t.id))
    .map((t) => {
      const b = byType.get(t.id);
      return {
        leaveTypeId: t.id,
        typeName: t.name,
        tracksBalance: t.tracksBalance,
        allotted: t.tracksBalance ? (b?.allotted ?? t.annualEntitlement ?? 0) : null,
        used: b?.used ?? 0,
        pending: pendingOf.get(t.id) ?? 0,
        opening: t.tracksBalance && !b,
      };
    });
}

/** The days of this type awaiting approval for this staff member in this year (read in the caller's transaction). */
export async function pendingDays(tx: Tx, staffId: number, leaveTypeId: number, year: number): Promise<number> {
  const row = await tx
    .select({ days: sql<string | null>`sum(${leaveRequest.days})` })
    .from(leaveRequest)
    .where(
      and(
        eq(leaveRequest.staffId, staffId),
        eq(leaveRequest.leaveTypeId, leaveTypeId),
        eq(leaveRequest.status, "pending"),
        sql`date_part('year', ${leaveRequest.fromDate}) = ${year}`
      )
    )
    .then(first);
  return Number(row?.days ?? 0);
}

export type BalanceSheetRow = {
  staffId: number;
  name: string;
  employeeNo: string;
  department: string;
  hasLogin: boolean;
  cells: Map<number, { allotted: number; used: number; opening: boolean }>;
};

/**
 * Every active staff member's balances of the balance-tracking types for a
 * year (one department's when given), for Staff Leave's Balances. A missing
 * row reads as the type's entitlement, marked as not yet opened.
 */
export async function balanceSheet(year: number, departmentId?: number) {
  const types = (await db.select().from(leaveType).where(eq(leaveType.tracksBalance, true)).orderBy(asc(leaveType.name))).filter(
    (t) => t.active
  );
  const people = await db
    .select({ id: staff.id, name: staff.name, employeeNo: staff.employeeNo, department: department.name, userId: staff.userId })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(and(eq(staff.status, "active"), departmentId ? eq(staff.departmentId, departmentId) : undefined))
    .orderBy(asc(department.name), asc(staff.name));
  const rows = people.length
    ? await db
        .select()
        .from(leaveBalance)
        .where(and(eq(leaveBalance.year, year), inArray(leaveBalance.staffId, people.map((p) => p.id))))
    : [];
  const key = (s: number, t: number) => `${s}:${t}`;
  const byKey = new Map(rows.map((r) => [key(r.staffId, r.leaveTypeId), r]));
  const sheet: BalanceSheetRow[] = people.map((p) => ({
    staffId: p.id,
    name: p.name,
    employeeNo: p.employeeNo,
    department: p.department,
    hasLogin: p.userId !== null,
    cells: new Map(
      types.map((t) => {
        const b = byKey.get(key(p.id, t.id));
        return [t.id, b ? { allotted: b.allotted, used: b.used, opening: false } : { allotted: t.annualEntitlement ?? 0, used: 0, opening: true }];
      })
    ),
  }));
  return { types, sheet };
}

/** Active staff, by name, for the pickers (those without a login only, when `withoutLogin`). */
export async function staffChoices(opts: { withoutLogin?: boolean } = {}) {
  return await db
    .select({ id: staff.id, name: staff.name, employeeNo: staff.employeeNo, department: department.name })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(and(eq(staff.status, "active"), opts.withoutLogin ? isNull(staff.userId) : undefined))
    .orderBy(asc(staff.name));
}

/** Every department, by name (inactive ones too: a filter may name one). */
export async function leaveDepartments() {
  return await db.select({ id: department.id, name: department.name, active: department.active }).from(department).orderBy(asc(department.name));
}

export type LeaveViewer = {
  /** The login's own staff record, if it has one. */
  staff: Awaited<ReturnType<typeof staffOfLogin>>;
  /** The administrator, or a login granted Leave: every request, balances, applying on behalf of staff. */
  allLeave: boolean;
  /** Someone's reporting manager (a staff record reports to this login's record). */
  isManager: boolean;
  /** Pending requests this login may decide (not its own). */
  awaiting: number;
};

/**
 * What the leave screens show this login: its staff record, whether it sees
 * every request (the administrator or the Leave module), whether it manages
 * anyone, and how many pending requests wait for its decision.
 */
export async function leaveViewer(user: { id: number; role: string; active?: boolean | null }): Promise<LeaveViewer> {
  const [mine, allLeave] = await Promise.all([staffOfLogin(user.id), hasModule(user, "leave")]);
  const isManager = mine ? (await reportCount(mine.id)) > 0 : false;
  let awaiting = 0;
  if (allLeave) {
    const row = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(leaveRequest)
      .innerJoin(staff, eq(staff.id, leaveRequest.staffId))
      .where(and(eq(leaveRequest.status, "pending"), sql`${staff.userId} is distinct from ${user.id}`))
      .then(first);
    awaiting = row?.n ?? 0;
  } else if (mine && isManager) {
    awaiting = (await awaitingManager(mine.id)).filter((r) => r.route.kind === "manager" && r.route.userId === user.id).length;
  }
  return { staff: mine, allLeave, isManager, awaiting };
}

/** Who decides the leave of a staff record whose manager is `reportsTo` (null: none). */
export async function routeForManager(reportsTo: number | null): Promise<LeaveRoute> {
  if (reportsTo === null) return routeOf(null);
  const m = await db
    .select({ id: staff.id, name: staff.name, status: staff.status, userId: staff.userId, userActive: appUser.active })
    .from(staff)
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .where(eq(staff.id, reportsTo))
    .then(first);
  return routeOf(m ? { staffId: m.id, name: m.name, status: m.status, userId: m.userId, userActive: m.userActive } : null);
}

/** How many requests await a decision, hospital-wide. */
export async function pendingCount(): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(leaveRequest)
    .where(eq(leaveRequest.status, "pending"))
    .then(first);
  return row?.n ?? 0;
}
