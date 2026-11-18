import "server-only";
import { aliasedTable, and, asc, desc, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import { appUser, asset, assetConditionChange, assetTransfer, auditLog, db, department, first, staff } from "@/lib/db";
import type { AuditEntry } from "@/lib/audit";
import {
  ENDING_WITHIN_DAYS,
  OPEN_TRANSFER_STATUSES,
  addIsoDays,
  departmentHeads,
  endsSoon,
  type AssetCategory,
  type AssetStatus,
  type AssetTransferStatus,
} from "@/lib/assets";

/**
 * Reads for the Assets screens (hospital feedback step 5b). Writes are the
 * actions' (@/app/actions/assets).
 */

const fromDept = aliasedTable(department, "from_department");
const toDept = aliasedTable(department, "to_department");
const requester = aliasedTable(appUser, "requester");
const decider = aliasedTable(appUser, "decider");
const receiver = aliasedTable(appUser, "receiver");

/** The Assets list's status filter: the assets still held (default), one status, or every asset. */
export type AssetStatusFilter = "current" | AssetStatus | "all";

export type AssetListRow = {
  id: number;
  assetTag: string;
  name: string;
  category: AssetCategory;
  serialNo: string | null;
  departmentId: number;
  department: string;
  location: string | null;
  warrantyEnd: string | null;
  amcEnd: string | null;
  condition: string;
  status: AssetStatus;
  openTransferStatus: AssetTransferStatus | null;
};

/**
 * Assets by tag, filtered by department, category and status. `attention`
 * keeps only those the list flags (warranty or AMC ending within 30 days of
 * `today`, or needing repair), among assets still held.
 */
export async function assetList(filter: {
  departmentId?: number;
  category?: AssetCategory;
  status: AssetStatusFilter;
  attention?: boolean;
  today: string;
}): Promise<AssetListRow[]> {
  const conds: SQL[] = [];
  if (filter.departmentId) conds.push(eq(asset.departmentId, filter.departmentId));
  if (filter.category) conds.push(eq(asset.category, filter.category));
  if (filter.status === "current") conds.push(sql`${asset.status} <> 'disposed'`);
  else if (filter.status !== "all") conds.push(eq(asset.status, filter.status));
  const rows = await db
    .select({
      id: asset.id,
      assetTag: asset.assetTag,
      name: asset.name,
      category: asset.category,
      serialNo: asset.serialNo,
      departmentId: asset.departmentId,
      department: department.name,
      location: asset.location,
      warrantyEnd: asset.warrantyEnd,
      amcEnd: asset.amcEnd,
      condition: asset.condition,
      status: asset.status,
      openTransferStatus: assetTransfer.status,
    })
    .from(asset)
    .innerJoin(department, eq(department.id, asset.departmentId))
    .leftJoin(assetTransfer, and(eq(assetTransfer.assetId, asset.id), inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES])))
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(asc(asset.assetTag));
  if (!filter.attention) return rows;
  return rows.filter(
    (r) => r.status !== "disposed" && (r.condition === "needs_repair" || endsSoon(r.warrantyEnd, filter.today) || endsSoon(r.amcEnd, filter.today))
  );
}

/** One asset with its department's name and the names of who created and disposed of it, or undefined. */
export async function assetRecord(id: number) {
  const creator = aliasedTable(appUser, "creator");
  const disposer = aliasedTable(appUser, "disposer");
  return await db
    .select({
      asset,
      department: department.name,
      createdByName: creator.name,
      disposedByName: disposer.name,
    })
    .from(asset)
    .innerJoin(department, eq(department.id, asset.departmentId))
    .leftJoin(creator, eq(creator.id, asset.createdBy))
    .leftJoin(disposer, eq(disposer.id, asset.disposedBy))
    .where(eq(asset.id, id))
    .then(first);
}

export type TransferRow = {
  id: number;
  assetId: number;
  assetTag: string;
  assetName: string;
  fromDepartmentId: number;
  fromDepartment: string;
  toDepartmentId: number;
  toDepartment: string;
  reason: string;
  status: AssetTransferStatus;
  requestedBy: number;
  requestedByName: string | null;
  requestedAt: Date;
  decidedByName: string | null;
  decidedAt: Date | null;
  decisionComment: string | null;
  receivedByName: string | null;
  receivedAt: Date | null;
};

function transferQuery() {
  return db
    .select({
      id: assetTransfer.id,
      assetId: assetTransfer.assetId,
      assetTag: asset.assetTag,
      assetName: asset.name,
      fromDepartmentId: assetTransfer.fromDepartmentId,
      fromDepartment: fromDept.name,
      toDepartmentId: assetTransfer.toDepartmentId,
      toDepartment: toDept.name,
      reason: assetTransfer.reason,
      status: assetTransfer.status,
      requestedBy: assetTransfer.requestedBy,
      requestedByName: requester.name,
      requestedAt: assetTransfer.requestedAt,
      decidedByName: decider.name,
      decidedAt: assetTransfer.decidedAt,
      decisionComment: assetTransfer.decisionComment,
      receivedByName: receiver.name,
      receivedAt: assetTransfer.receivedAt,
    })
    .from(assetTransfer)
    .innerJoin(asset, eq(asset.id, assetTransfer.assetId))
    .innerJoin(fromDept, eq(fromDept.id, assetTransfer.fromDepartmentId))
    .innerJoin(toDept, eq(toDept.id, assetTransfer.toDepartmentId))
    .leftJoin(requester, eq(requester.id, assetTransfer.requestedBy))
    .leftJoin(decider, eq(decider.id, assetTransfer.decidedBy))
    .leftJoin(receiver, eq(receiver.id, assetTransfer.receivedBy))
    .$dynamic();
}

/** The Transfers list's filter: open (requested or approved, the default), one status, or all. */
export type TransferFilter = "open" | AssetTransferStatus | "all";

/** Transfers, newest request first, filtered by status and department (either end). At most 200. */
export async function transferList(filter: { status: TransferFilter; departmentId?: number }): Promise<TransferRow[]> {
  const conds: SQL[] = [];
  if (filter.status === "open") conds.push(inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES]));
  else if (filter.status !== "all") conds.push(eq(assetTransfer.status, filter.status));
  if (filter.departmentId) {
    conds.push(or(eq(assetTransfer.fromDepartmentId, filter.departmentId), eq(assetTransfer.toDepartmentId, filter.departmentId))!);
  }
  return await transferQuery()
    .where(conds.length ? and(...conds) : undefined)
    .orderBy(desc(assetTransfer.requestedAt), desc(assetTransfer.id))
    .limit(200);
}

/** One asset's transfers, newest first. */
export async function assetTransfers(assetId: number): Promise<TransferRow[]> {
  return await transferQuery()
    .where(eq(assetTransfer.assetId, assetId))
    .orderBy(desc(assetTransfer.requestedAt), desc(assetTransfer.id));
}

/** One asset's condition changes, newest first, with who recorded each. */
export async function conditionHistory(assetId: number) {
  return await db
    .select({
      id: assetConditionChange.id,
      fromCondition: assetConditionChange.fromCondition,
      toCondition: assetConditionChange.toCondition,
      note: assetConditionChange.note,
      changedAt: assetConditionChange.changedAt,
      changedByName: appUser.name,
    })
    .from(assetConditionChange)
    .leftJoin(appUser, eq(appUser.id, assetConditionChange.changedBy))
    .where(eq(assetConditionChange.assetId, assetId))
    .orderBy(desc(assetConditionChange.changedAt), desc(assetConditionChange.id));
}

/**
 * The asset's whole audit trail, newest first: the asset's own rows (created,
 * edited with old and new values, condition changed, disposed) and every step
 * of each of its transfers (`transferIds`).
 */
export async function assetAudit(assetId: number, transferIds: readonly number[]): Promise<AuditEntry[]> {
  const own = and(eq(auditLog.entity, "asset"), eq(auditLog.entityId, assetId));
  const where = transferIds.length
    ? or(own, and(eq(auditLog.entity, "asset_transfer"), inArray(auditLog.entityId, [...transferIds])))
    : own;
  return await db
    .select({
      id: auditLog.id,
      at: auditLog.at,
      entity: auditLog.entity,
      entityId: auditLog.entityId,
      patientId: auditLog.patientId,
      action: auditLog.action,
      summary: auditLog.summary,
      changes: auditLog.changes,
      reason: auditLog.reason,
      userName: appUser.name,
    })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.userId))
    .where(where)
    .orderBy(desc(auditLog.at), desc(auditLog.id))
    .limit(200);
}

/** Every department, by name (inactive ones too: a filter and a record may name one). */
export async function assetDepartments() {
  return await db.select().from(department).orderBy(asc(department.name));
}

/** The transaction type, so the actions read heads under their own locks. */
type Reader = Pick<typeof db, "select">;

/**
 * The heads of a department (departmentHeads in @/lib/assets) with the login
 * linked to each, when it is enabled. Read by the asset page to say who may
 * decide, and by decideAssetTransfer under its lock.
 */
export async function headsOf(departmentId: number, reader: Reader = db) {
  const members = await reader
    .select({
      id: staff.id,
      name: staff.name,
      designation: staff.designation,
      departmentId: staff.departmentId,
      status: staff.status,
      reportsTo: staff.reportsTo,
      userId: staff.userId,
      loginActive: appUser.active,
    })
    .from(staff)
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .where(eq(staff.departmentId, departmentId))
    .orderBy(asc(staff.name));
  return departmentHeads(members, departmentId).map((h) => ({
    ...h,
    userId: h.userId !== null && h.loginActive ? h.userId : null,
  }));
}

/** Is this login linked to an active staff record in this department? */
export async function worksIn(userId: number, departmentId: number, reader: Reader = db): Promise<boolean> {
  const row = await reader
    .select({ id: staff.id })
    .from(staff)
    .where(and(eq(staff.userId, userId), eq(staff.departmentId, departmentId), eq(staff.status, "active")))
    .then(first);
  return !!row;
}

/** The highest number after the last hyphen in any tag, plus one, as four digits: the Add form's example tag. */
export async function nextTagNumber(): Promise<string> {
  const row = await db
    .select({ n: sql<number | null>`max(nullif(substring(${asset.assetTag} from '-([0-9]{1,9})$'), '')::int)` })
    .from(asset)
    .then(first);
  return String((row?.n ?? 0) + 1).padStart(4, "0");
}

/**
 * The Assets list's figures, over the assets still held: how many, how many
 * need repair, how many have a warranty or AMC ending within 30 days of
 * `today`; and how many transfers are open.
 */
export async function assetSummary(today: string) {
  const until = addIsoDays(today, ENDING_WITHIN_DAYS);
  const held = sql`${asset.status} <> 'disposed'`;
  const ending = (col: typeof asset.warrantyEnd | typeof asset.amcEnd) => sql`(${col} >= ${today}::date and ${col} <= ${until}::date)`;
  const counts = await db
    .select({
      held: sql<number>`(count(*) filter (where ${held}))::int`,
      needsRepair: sql<number>`(count(*) filter (where ${held} and ${asset.condition} = 'needs_repair'))::int`,
      endingSoon: sql<number>`(count(*) filter (where ${held} and (${ending(asset.warrantyEnd)} or ${ending(asset.amcEnd)})))::int`,
    })
    .from(asset)
    .then(first);
  const open = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(assetTransfer)
    .where(inArray(assetTransfer.status, [...OPEN_TRANSFER_STATUSES]))
    .then(first);
  return {
    held: counts?.held ?? 0,
    needsRepair: counts?.needsRepair ?? 0,
    endingSoon: counts?.endingSoon ?? 0,
    openTransfers: open?.n ?? 0,
  };
}
