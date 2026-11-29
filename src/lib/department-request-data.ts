import "server-only";
import { aliasedTable, and, asc, desc, eq, inArray, ne, sql, type SQL } from "drizzle-orm";
import { appUser, asset, db, department, departmentRequest, departmentRequestStep, first } from "@/lib/db";
import { auditEntries, type AuditEntry } from "@/lib/audit";
import { hasModule } from "@/lib/modules";
import { hodRoleOf, type HodAssignment } from "@/lib/hod";
import { DEPT_OPEN_STATUSES, type DeptRequestAction, type DeptRequestKind, type DeptRequestStatus, type DeptStepRole, type DeptUrgency } from "@/lib/department-requests";

/**
 * Reads for the department request screens (owner decisions, 29 Nov 2026;
 * migration 0033). The rules are in @/lib/department-requests (pure); the
 * writes are src/app/actions/department-requests.ts. The walk up the
 * reporting line reads chainPeople from @/lib/request-data, as staff
 * requests do.
 */

const raiserLogin = aliasedTable(appUser, "dept_request_raiser_login");

const ROW = {
  id: departmentRequest.id,
  departmentId: departmentRequest.departmentId,
  department: department.name,
  kind: departmentRequest.kind,
  assetId: departmentRequest.assetId,
  assetTag: asset.assetTag,
  assetName: asset.name,
  assetCondition: asset.condition,
  assetStatus: asset.status,
  itemName: departmentRequest.itemName,
  quantity: departmentRequest.quantity,
  estimatedAmount: departmentRequest.estimatedAmount,
  justification: departmentRequest.justification,
  urgency: departmentRequest.urgency,
  status: departmentRequest.status,
  currentApprover: departmentRequest.currentApprover,
  // Read by scalar subqueries rather than more joins of staff and app_user:
  // drizzle's result type collapses when one query joins a table and an alias of it.
  currentName: sql<string | null>`coalesce((select m.name from staff m where m.user_id = ${departmentRequest.currentApprover}), (select u.name from app_user u where u.id = ${departmentRequest.currentApprover}))`,
  currentDesignation: sql<string | null>`(select m.designation from staff m where m.user_id = ${departmentRequest.currentApprover})`,
  currentApprovalLimit: sql<number | null>`(select m.approval_limit from staff m where m.user_id = ${departmentRequest.currentApprover})`,
  // False when the approver it waits on has left, lost their staff record or had
  // their login disabled since it was routed to them (the administrator decides it then).
  currentCanAct: sql<boolean | null>`(select coalesce(bool_and(m.status = 'active' and u.active), false) from app_user u left join staff m on m.user_id = u.id where u.id = ${departmentRequest.currentApprover})`,
  raisedBy: departmentRequest.raisedBy,
  raiserLoginName: raiserLogin.name,
  raiserName: sql<string | null>`(select m.name from staff m where m.user_id = ${departmentRequest.raisedBy})`,
  raiserDesignation: sql<string | null>`(select m.designation from staff m where m.user_id = ${departmentRequest.raisedBy})`,
  raisedAt: departmentRequest.raisedAt,
  updatedAt: departmentRequest.updatedAt,
  decidedAt: departmentRequest.decidedAt,
  /** When it was last raised or resubmitted. */
  submittedAt: sql<Date>`(select max(s.at) from department_request_step s where s.request_id = ${departmentRequest.id} and s.action in ('raised', 'resubmitted'))`.mapWith(departmentRequestStep.at),
  /** The last step's action, by whom and its comment (what closed it, or returned it). */
  lastAction: sql<string | null>`(select s.action from department_request_step s where s.request_id = ${departmentRequest.id} order by s.at desc, s.id desc limit 1)`,
  lastComment: sql<string | null>`(select s.comment from department_request_step s where s.request_id = ${departmentRequest.id} order by s.at desc, s.id desc limit 1)`,
  lastByName: sql<string | null>`(select coalesce(m.name, u.name) from department_request_step s join app_user u on u.id = s.by_user left join staff m on m.user_id = u.id where s.request_id = ${departmentRequest.id} order by s.at desc, s.id desc limit 1)`,
};

function rows() {
  return db
    .select(ROW)
    .from(departmentRequest)
    .innerJoin(department, eq(department.id, departmentRequest.departmentId))
    .leftJoin(asset, eq(asset.id, departmentRequest.assetId))
    .leftJoin(raiserLogin, eq(raiserLogin.id, departmentRequest.raisedBy));
}

async function fetchRows(where: SQL | undefined) {
  return await rows().where(where);
}

type Raw = Awaited<ReturnType<typeof fetchRows>>[number];
export type DeptRequestRow = Omit<Raw, "kind" | "status" | "urgency" | "lastAction"> & {
  kind: DeptRequestKind;
  status: DeptRequestStatus;
  urgency: DeptUrgency;
  lastAction: DeptRequestAction | null;
};

const typed = (r: Raw): DeptRequestRow => ({
  ...r,
  kind: r.kind as DeptRequestKind,
  status: r.status as DeptRequestStatus,
  urgency: r.urgency as DeptUrgency,
  lastAction: r.lastAction as DeptRequestAction | null,
});

export type DeptRequestFilter = {
  /** Requests of these departments (an HOD's own). */
  departmentIds?: number[];
  status?: readonly DeptRequestStatus[];
  kind?: DeptRequestKind;
  /** Pending requests waiting on this login as an approver (never its own). */
  awaitingUserId?: number;
  /** Pending requests waiting on the administrator (no approver named; never this login's own). */
  atAdminFor?: number;
  /** Replacements waiting for the maintenance check. */
  maintenanceCheck?: boolean;
  /** Leave out the requests this login raised. */
  notRaisedBy?: number;
  order?: "raised" | "oldest";
  limit?: number;
};

/**
 * Waiting on the administrator: no approver named, or the approver named can no
 * longer act (left, no login, or a disabled login; the same test as currentCanAct).
 * The administrator decides those, so they are in the administrator's queue and count.
 */
const waitsOnAdmin = sql`(${departmentRequest.currentApprover} is null or not exists (select 1 from app_user u join staff m on m.user_id = u.id where u.id = ${departmentRequest.currentApprover} and m.status = 'active' and u.active))`;

/** Requests matching the filter, newest first (or oldest first, "oldest": a work queue). */
export async function deptRequestList(f: DeptRequestFilter = {}): Promise<DeptRequestRow[]> {
  const conds: SQL[] = [];
  if (f.departmentIds) {
    if (f.departmentIds.length === 0) return [];
    conds.push(inArray(departmentRequest.departmentId, f.departmentIds));
  }
  if (f.status && f.status.length) conds.push(inArray(departmentRequest.status, [...f.status]));
  if (f.kind) conds.push(eq(departmentRequest.kind, f.kind));
  if (f.awaitingUserId) {
    conds.push(eq(departmentRequest.status, "pending"), eq(departmentRequest.currentApprover, f.awaitingUserId), ne(departmentRequest.raisedBy, f.awaitingUserId));
  }
  if (f.atAdminFor) conds.push(eq(departmentRequest.status, "pending"), waitsOnAdmin, ne(departmentRequest.raisedBy, f.atAdminFor));
  if (f.maintenanceCheck) conds.push(eq(departmentRequest.status, "maintenance_check"));
  if (f.notRaisedBy) conds.push(ne(departmentRequest.raisedBy, f.notRaisedBy));
  const q = rows()
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(
      ...(f.order === "oldest"
        ? [asc(departmentRequest.updatedAt), asc(departmentRequest.id)]
        : [desc(departmentRequest.raisedAt), desc(departmentRequest.id)])
    );
  const out = f.limit ? await q.limit(f.limit) : await q;
  return out.map(typed);
}

/** One request, or undefined. */
export async function deptRequestById(id: number): Promise<DeptRequestRow | undefined> {
  const r = await rows().where(eq(departmentRequest.id, id)).then(first);
  return r ? typed(r) : undefined;
}

/**
 * The requests waiting on this login's decision: as the approver named, and
 * for the administrator also those waiting on the administrator. Never its own.
 */
export async function awaitingMyDecision(user: { id: number; role: string }): Promise<DeptRequestRow[]> {
  const [mine, atAdmin] = await Promise.all([
    deptRequestList({ awaitingUserId: user.id, order: "oldest" }),
    user.role === "admin" ? deptRequestList({ atAdminFor: user.id, order: "oldest" }) : Promise.resolve([]),
  ]);
  const seen = new Set(mine.map((r) => r.id));
  return [...mine, ...atAdmin.filter((r) => !seen.has(r.id))];
}

/** Replacement checks waiting on the maintenance team, oldest first. */
export async function replacementChecks(): Promise<DeptRequestRow[]> {
  return await deptRequestList({ maintenanceCheck: true, order: "oldest" });
}

/** The maintenance team's recent checks (confirmed or repairable), newest first. */
export async function recentChecks(limit = 20) {
  const checker = aliasedTable(appUser, "dept_check_by");
  return await db
    .select({
      requestId: departmentRequestStep.requestId,
      action: departmentRequestStep.action,
      comment: departmentRequestStep.comment,
      at: departmentRequestStep.at,
      byName: checker.name,
      itemName: departmentRequest.itemName,
      department: department.name,
      assetTag: asset.assetTag,
    })
    .from(departmentRequestStep)
    .innerJoin(departmentRequest, eq(departmentRequest.id, departmentRequestStep.requestId))
    .innerJoin(department, eq(department.id, departmentRequest.departmentId))
    .leftJoin(asset, eq(asset.id, departmentRequest.assetId))
    .leftJoin(checker, eq(checker.id, departmentRequestStep.byUser))
    .where(inArray(departmentRequestStep.action, ["replace_confirmed", "repairable"]))
    .orderBy(desc(departmentRequestStep.at), desc(departmentRequestStep.id))
    .limit(limit);
}

const actor = aliasedTable(appUser, "dept_step_actor");

export type DeptStepRow = {
  id: number;
  action: DeptRequestAction;
  role: DeptStepRole;
  comment: string | null;
  byUser: number;
  byName: string | null;
  byStaffName: string | null;
  byDesignation: string | null;
  at: Date;
};

/** A request's steps, oldest first. */
export async function deptRequestSteps(requestId: number): Promise<DeptStepRow[]> {
  const out = await db
    .select({
      id: departmentRequestStep.id,
      action: departmentRequestStep.action,
      role: departmentRequestStep.role,
      comment: departmentRequestStep.comment,
      byUser: departmentRequestStep.byUser,
      byName: actor.name,
      byStaffName: sql<string | null>`(select m.name from staff m where m.user_id = ${departmentRequestStep.byUser})`,
      byDesignation: sql<string | null>`(select m.designation from staff m where m.user_id = ${departmentRequestStep.byUser})`,
      at: departmentRequestStep.at,
    })
    .from(departmentRequestStep)
    .leftJoin(actor, eq(actor.id, departmentRequestStep.byUser))
    .where(eq(departmentRequestStep.requestId, requestId))
    .orderBy(asc(departmentRequestStep.at), asc(departmentRequestStep.id));
  return out.map((r) => ({ ...r, action: r.action as DeptRequestAction, role: r.role as DeptStepRole }));
}

/** Has this login acted on this request (any step)? */
export async function actedOnDept(requestId: number, userId: number): Promise<boolean> {
  const row = await db
    .select({ id: departmentRequestStep.id })
    .from(departmentRequestStep)
    .where(and(eq(departmentRequestStep.requestId, requestId), eq(departmentRequestStep.byUser, userId)))
    .limit(1)
    .then(first);
  return !!row;
}

/** A request's audit rows, newest first. */
export async function deptRequestAudit(id: number): Promise<AuditEntry[]> {
  return await auditEntries({ entity: "department_request", entityId: id });
}

export type DeptViewer = {
  /** The departments this login heads or deputises for. */
  hod: HodAssignment[];
  /** The administrator, or a login granted Department Requests: every request. */
  allRequests: boolean;
  /** The administrator, or a login granted Maintenance: checks replacements. */
  maintenanceTeam: boolean;
  isAdmin: boolean;
  /** Requests waiting on this login's decision (not its own). */
  awaiting: number;
  /** Replacements waiting on the maintenance team (counted for the team only). */
  checks: number;
};

/** What the department request screens show this login. */
export async function deptRequestViewer(user: { id: number; role: string; active?: boolean | null }): Promise<DeptViewer> {
  const isAdmin = user.role === "admin";
  const count = (where: SQL | undefined) =>
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(departmentRequest)
      .where(where)
      .then((r) => r[0]?.n ?? 0);
  const [hod, allRequests, maintenanceTeam] = await Promise.all([hodRoleOf(user.id), hasModule(user, "department_requests"), hasModule(user, "maintenance")]);
  const [toMe, toAdmin, checks] = await Promise.all([
    count(and(eq(departmentRequest.status, "pending"), eq(departmentRequest.currentApprover, user.id), ne(departmentRequest.raisedBy, user.id))),
    isAdmin ? count(and(eq(departmentRequest.status, "pending"), waitsOnAdmin, ne(departmentRequest.raisedBy, user.id), sql`${departmentRequest.currentApprover} is distinct from ${user.id}`)) : Promise.resolve(0),
    maintenanceTeam ? count(and(eq(departmentRequest.status, "maintenance_check"), ne(departmentRequest.raisedBy, user.id))) : Promise.resolve(0),
  ]);
  return { hod, allRequests, maintenanceTeam, isAdmin, awaiting: toMe + toAdmin, checks };
}

/** How many requests are open, hospital-wide. */
export async function openDeptRequestCount(): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(departmentRequest)
    .where(inArray(departmentRequest.status, [...DEPT_OPEN_STATUSES]))
    .then(first);
  return row?.n ?? 0;
}

export type DeptAssetChoice = { id: number; assetTag: string; name: string; condition: string; departmentId: number; openRequest: boolean };

/**
 * The assets these departments may ask to replace: not disposed, by tag,
 * each marked when it already has an open replacement request (the action
 * refuses a second one).
 */
export async function replaceableAssets(departmentIds: number[]): Promise<DeptAssetChoice[]> {
  if (departmentIds.length === 0) return [];
  return await db
    .select({
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      condition: asset.condition,
      departmentId: asset.departmentId,
      openRequest: sql<boolean>`exists (select 1 from department_request r where r.asset_id = ${asset.id} and r.status in ('maintenance_check', 'pending', 'returned'))`,
    })
    .from(asset)
    .where(and(inArray(asset.departmentId, departmentIds), ne(asset.status, "disposed")))
    .orderBy(asc(asset.assetTag));
}

/** Every department, by name (inactive ones too: a filter may name one). */
export async function deptRequestDepartments() {
  return await db.select({ id: department.id, name: department.name, active: department.active }).from(department).orderBy(asc(department.name));
}
