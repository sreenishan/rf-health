import "server-only";
import { aliasedTable, and, asc, desc, eq, inArray, isNull, ne, notInArray, sql, type SQL } from "drizzle-orm";
import {
  appUser,
  approvalRequest,
  approvalRequestStep,
  asset,
  assetTransfer,
  db,
  department,
  first,
  staff,
} from "@/lib/db";
import { auditEntries, type AuditEntry } from "@/lib/audit";
import { hasModule } from "@/lib/modules";
import { staffOfLogin } from "@/lib/leave-data";
import { OPEN_TRANSFER_STATUSES } from "@/lib/assets";
import type { ChainPerson, RequestStatus, RequestType, StepAction } from "@/lib/requests";

/**
 * Reads for the approval request screens (hospital feedback step 5e). The
 * rules are in @/lib/requests (pure); the writes are
 * src/app/actions/requests.ts.
 */

type Reader = Pick<typeof db, "select">;

const closer = aliasedTable(appUser, "request_closer");
const raiserLogin = aliasedTable(appUser, "request_raiser_login");

const REQUEST = {
  id: approvalRequest.id,
  type: approvalRequest.type,
  title: approvalRequest.title,
  details: approvalRequest.details,
  amount: approvalRequest.amount,
  status: approvalRequest.status,
  level: approvalRequest.level,
  raisedAt: approvalRequest.raisedAt,
  submittedAt: approvalRequest.submittedAt,
  raisedBy: approvalRequest.raisedBy,
  raisedByName: raiserLogin.name,
  raisedByStaffId: approvalRequest.raisedByStaffId,
  raiserName: staff.name,
  employeeNo: staff.employeeNo,
  designation: staff.designation,
  departmentId: staff.departmentId,
  department: department.name,
  currentStaffId: approvalRequest.currentStaffId,
  currentApproverId: approvalRequest.currentApproverId,
  // Read by scalar subqueries rather than more joins of staff and
  // department: drizzle's result type collapses to never when one query
  // joins a table and an alias of it.
  currentName: sql<string | null>`(select m.name from staff m where m.id = ${approvalRequest.currentStaffId})`,
  currentDesignation: sql<string | null>`(select m.designation from staff m where m.id = ${approvalRequest.currentStaffId})`,
  currentApprovalLimit: sql<number | null>`(select m.approval_limit from staff m where m.id = ${approvalRequest.currentStaffId})`,
  // False when the manager it waits for has left, lost or changed their login,
  // or had it disabled since it was routed to them (the administrator decides it then).
  currentCanAct: sql<boolean | null>`(select m.status = 'active' and m.user_id is not distinct from ${approvalRequest.currentApproverId} and coalesce(u.active, false) from staff m left join app_user u on u.id = m.user_id where m.id = ${approvalRequest.currentStaffId})`,
  closedBy: approvalRequest.closedBy,
  closedByName: closer.name,
  closedAt: approvalRequest.closedAt,
  closingComment: approvalRequest.closingComment,
  assetId: approvalRequest.assetId,
  assetTag: asset.assetTag,
  assetName: asset.name,
  assetStatus: asset.status,
  fromDepartmentId: approvalRequest.fromDepartmentId,
  fromDepartment: sql<string | null>`(select d.name from department d where d.id = ${approvalRequest.fromDepartmentId})`,
  toDepartmentId: approvalRequest.toDepartmentId,
  toDepartment: sql<string | null>`(select d.name from department d where d.id = ${approvalRequest.toDepartmentId})`,
  assetTransferId: approvalRequest.assetTransferId,
  transferStatus: assetTransfer.status,
};

function requestRows() {
  return db
    .select(REQUEST)
    .from(approvalRequest)
    .innerJoin(staff, eq(staff.id, approvalRequest.raisedByStaffId))
    .innerJoin(department, eq(department.id, staff.departmentId))
    .leftJoin(raiserLogin, eq(raiserLogin.id, approvalRequest.raisedBy))
    .leftJoin(closer, eq(closer.id, approvalRequest.closedBy))
    .leftJoin(asset, eq(asset.id, approvalRequest.assetId))
    .leftJoin(assetTransfer, eq(assetTransfer.id, approvalRequest.assetTransferId));
}

async function fetchRequests(where: SQL | undefined) {
  return await requestRows().where(where);
}

type RawRequest = Awaited<ReturnType<typeof fetchRequests>>[number];
export type RequestRow = RawRequest & { type: RequestType; status: RequestStatus };

const typed = (r: RawRequest): RequestRow => ({ ...r, type: r.type as RequestType, status: r.status as RequestStatus });

export type RequestFilter = {
  /** The requests this staff record raised. */
  raisedByStaffId?: number;
  status?: RequestStatus[];
  type?: RequestType;
  /** The raiser's department. */
  departmentId?: number;
  /** Pending requests waiting for this login as a manager. */
  awaitingUserId?: number;
  /** Pending requests waiting for the administrator (no manager able to decide). */
  atAdmin?: boolean;
  /** Leave out the requests this login raised. */
  notRaisedBy?: number;
  order?: "raised" | "submitted";
  limit?: number;
};

/** Requests matching the filter, newest first (or oldest submission first, "submitted"). */
export async function requestList(f: RequestFilter = {}): Promise<RequestRow[]> {
  const conds: SQL[] = [];
  if (f.raisedByStaffId) conds.push(eq(approvalRequest.raisedByStaffId, f.raisedByStaffId));
  if (f.status && f.status.length) conds.push(inArray(approvalRequest.status, f.status));
  if (f.type) conds.push(eq(approvalRequest.type, f.type));
  if (f.departmentId) conds.push(eq(staff.departmentId, f.departmentId));
  if (f.awaitingUserId) conds.push(eq(approvalRequest.status, "pending"), eq(approvalRequest.currentApproverId, f.awaitingUserId));
  if (f.atAdmin) conds.push(eq(approvalRequest.status, "pending"), isNull(approvalRequest.currentApproverId));
  if (f.notRaisedBy) conds.push(sql`${approvalRequest.raisedBy} <> ${f.notRaisedBy}`);
  const q = requestRows()
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(
      ...(f.order === "submitted"
        ? [asc(approvalRequest.submittedAt), asc(approvalRequest.id)]
        : [desc(approvalRequest.raisedAt), desc(approvalRequest.id)])
    );
  const rows = f.limit ? await q.limit(f.limit) : await q;
  return rows.map(typed);
}

/** One request, or undefined. */
export async function requestById(id: number): Promise<RequestRow | undefined> {
  const r = await requestRows().where(eq(approvalRequest.id, id)).then(first);
  return r ? typed(r) : undefined;
}

const actor = aliasedTable(appUser, "step_actor");

export type StepRow = {
  id: number;
  action: StepAction;
  actedBy: number;
  actorName: string | null;
  actedAs: "raiser" | "manager" | "admin";
  actorStaffName: string | null;
  actorDesignation: string | null;
  actedAt: Date;
  comment: string | null;
  final: boolean;
  routedTo: "manager" | "admin" | null;
  nextName: string | null;
  nextDesignation: string | null;
  routingNote: string | null;
};

/** A request's steps, oldest first. */
export async function requestSteps(requestId: number): Promise<StepRow[]> {
  const rows = await db
    .select({
      id: approvalRequestStep.id,
      action: approvalRequestStep.action,
      actedBy: approvalRequestStep.actedBy,
      actorName: actor.name,
      actedAs: approvalRequestStep.actedAs,
      actorStaffName: sql<string | null>`(select m.name from staff m where m.id = ${approvalRequestStep.actorStaffId})`,
      actorDesignation: sql<string | null>`(select m.designation from staff m where m.id = ${approvalRequestStep.actorStaffId})`,
      actedAt: approvalRequestStep.actedAt,
      comment: approvalRequestStep.comment,
      final: approvalRequestStep.final,
      routedTo: approvalRequestStep.routedTo,
      nextName: sql<string | null>`(select m.name from staff m where m.id = ${approvalRequestStep.nextStaffId})`,
      nextDesignation: sql<string | null>`(select m.designation from staff m where m.id = ${approvalRequestStep.nextStaffId})`,
      routingNote: approvalRequestStep.routingNote,
    })
    .from(approvalRequestStep)
    .leftJoin(actor, eq(actor.id, approvalRequestStep.actedBy))
    .where(eq(approvalRequestStep.requestId, requestId))
    .orderBy(asc(approvalRequestStep.actedAt), asc(approvalRequestStep.id));
  return rows.map((r) => ({ ...r, action: r.action as StepAction }));
}

/** Has this login acted on this request (any step)? */
export async function actedOn(requestId: number, userId: number): Promise<boolean> {
  const row = await db
    .select({ id: approvalRequestStep.id })
    .from(approvalRequestStep)
    .where(and(eq(approvalRequestStep.requestId, requestId), eq(approvalRequestStep.actedBy, userId)))
    .limit(1)
    .then(first);
  return !!row;
}

/** A request's audit rows, newest first. */
export async function requestAudit(id: number): Promise<AuditEntry[]> {
  return await auditEntries({ entity: "approval_request", entityId: id });
}

/**
 * Every staff record as the walk up the reporting line reads it, by id
 * (read in the caller's transaction when given).
 */
export async function chainPeople(reader: Reader = db): Promise<Map<number, ChainPerson>> {
  const rows = await reader
    .select({
      id: staff.id,
      name: staff.name,
      designation: staff.designation,
      status: staff.status,
      reportsTo: staff.reportsTo,
      userId: staff.userId,
      userActive: appUser.active,
      approvalLimit: staff.approvalLimit,
    })
    .from(staff)
    .leftJoin(appUser, eq(appUser.id, staff.userId));
  return new Map(rows.map((r) => [r.id, r]));
}

export type RequestViewer = {
  /** The login's own staff record, if it has one. */
  staff: Awaited<ReturnType<typeof staffOfLogin>>;
  /** The administrator, or a login granted Requests: every request. */
  allRequests: boolean;
  isAdmin: boolean;
  /** Requests waiting for this login's decision (not its own). */
  awaiting: number;
};

/** What the request screens show this login. */
export async function requestViewer(user: { id: number; role: string; active?: boolean | null }): Promise<RequestViewer> {
  const isAdmin = user.role === "admin";
  const [mine, allRequests, toMe, toAdmin] = await Promise.all([
    staffOfLogin(user.id),
    hasModule(user, "requests"),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(approvalRequest)
      .where(and(eq(approvalRequest.status, "pending"), eq(approvalRequest.currentApproverId, user.id), sql`${approvalRequest.raisedBy} <> ${user.id}`))
      .then(first),
    isAdmin
      ? db
          .select({ n: sql<number>`count(*)::int` })
          .from(approvalRequest)
          .where(and(eq(approvalRequest.status, "pending"), isNull(approvalRequest.currentApproverId), sql`${approvalRequest.raisedBy} <> ${user.id}`))
          .then(first)
      : Promise.resolve(undefined),
  ]);
  return { staff: mine, allRequests, isAdmin, awaiting: (toMe?.n ?? 0) + (toAdmin?.n ?? 0) };
}

/** How many requests await a decision, hospital-wide. */
export async function pendingRequestCount(): Promise<number> {
  const row = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(approvalRequest)
    .where(eq(approvalRequest.status, "pending"))
    .then(first);
  return row?.n ?? 0;
}

/**
 * Assets a transfer may be requested for: not disposed, with no open 5b
 * transfer, by department and tag, with their department's name.
 */
export async function transferableAssets() {
  const open = db
    .select({ assetId: assetTransfer.assetId })
    .from(assetTransfer)
    .where(inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES]));
  return await db
    .select({ id: asset.id, assetTag: asset.assetTag, name: asset.name, departmentId: asset.departmentId, department: department.name })
    .from(asset)
    .innerJoin(department, eq(department.id, asset.departmentId))
    .where(and(ne(asset.status, "disposed"), notInArray(asset.id, open)))
    .orderBy(asc(department.name), asc(asset.assetTag));
}

/** Active departments, by name, for the receiving-department picker. */
export async function activeDepartments() {
  return await db.select({ id: department.id, name: department.name }).from(department).where(eq(department.active, true)).orderBy(asc(department.name));
}

/** Every department, by name (inactive ones too: a filter may name one). */
export async function requestDepartments() {
  return await db.select({ id: department.id, name: department.name, active: department.active }).from(department).orderBy(asc(department.name));
}

export type LimitRow = {
  staffId: number;
  name: string;
  employeeNo: string;
  designation: string;
  department: string;
  approvalLimit: number | null;
  reports: number;
  loginName: string | null;
  loginActive: boolean | null;
};

/**
 * Active staff for the Approval Limits screen: everyone who manages someone
 * or holds a limit, managers first by department, each with how many report
 * to them and whether they have a login (a manager without one is skipped
 * when routing, whatever their limit).
 */
export async function limitSheet(): Promise<LimitRow[]> {
  const rows = await db
    .select({
      staffId: staff.id,
      name: staff.name,
      employeeNo: staff.employeeNo,
      designation: staff.designation,
      department: department.name,
      approvalLimit: staff.approvalLimit,
      reports: sql<number>`(select count(*)::int from staff r where r.reports_to = ${staff.id} and r.status = 'active')`,
      loginName: appUser.name,
      loginActive: appUser.active,
    })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .where(eq(staff.status, "active"))
    .orderBy(asc(department.name), asc(staff.name));
  return rows.filter((r) => r.reports > 0 || r.approvalLimit !== null);
}

/** Active staff, by name, for the Approval Limits picker. */
export async function limitChoices() {
  return await db
    .select({ id: staff.id, name: staff.name, designation: staff.designation, department: department.name, approvalLimit: staff.approvalLimit })
    .from(staff)
    .innerJoin(department, eq(department.id, staff.departmentId))
    .where(eq(staff.status, "active"))
    .orderBy(asc(staff.name));
}
