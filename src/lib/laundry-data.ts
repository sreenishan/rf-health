import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { appUser, db, laundryBatch, laundryRequest, linenInventory } from "@/lib/db";

export type LaundryRequestRow = {
  id: number;
  department: string;
  itemType: string;
  qtyRequested: number;
  qtyCollected: number | null;
  priority: string;
  status: string;
  notes: string | null;
  batchId: number | null;
  createdByName: string | null;
  createdAt: Date;
  updatedAt: Date | null;
};

export type LaundryBatchRow = {
  id: number;
  batchNo: string;
  status: string;
  machineNo: string | null;
  assignedToName: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  notes: string | null;
  itemCount: number;
  createdAt: Date;
};

export type LinenInventoryRow = {
  id: number;
  itemType: string;
  dirtyCount: number;
  cleanCount: number;
  damagedCount: number;
  lastUpdated: Date;
};

export type LaundrySummary = {
  totalRequests: number;
  pendingCollection: number;
  inProcessing: number;
  distributed: number;
  openBatches: number;
};

/** Laundry requests, newest first. Optionally filtered by status. */
export async function laundryRequestList(filter?: { status?: string }): Promise<LaundryRequestRow[]> {
  const createdByAlias = { id: appUser.id, name: appUser.name };
  const conds = filter?.status ? [sql`${laundryRequest.status} = ${filter.status}`] : [];

  const rows = await db
    .select({
      id: laundryRequest.id,
      department: laundryRequest.department,
      itemType: laundryRequest.itemType,
      qtyRequested: laundryRequest.qtyRequested,
      qtyCollected: laundryRequest.qtyCollected,
      priority: laundryRequest.priority,
      status: laundryRequest.status,
      notes: laundryRequest.notes,
      batchId: laundryRequest.batchId,
      createdByName: appUser.name,
      createdAt: laundryRequest.createdAt,
      updatedAt: laundryRequest.updatedAt,
    })
    .from(laundryRequest)
    .leftJoin(appUser, eq(laundryRequest.createdBy, appUser.id))
    .where(and(...conds))
    .orderBy(desc(laundryRequest.createdAt));

  return rows;
}

/** Dashboard summary counts. */
export async function laundrySummary(): Promise<LaundrySummary> {
  const [total, pending, inProc, done, openB] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(laundryRequest),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(laundryRequest)
      .where(eq(laundryRequest.status, "requested")),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(laundryRequest)
      .where(
        sql`${laundryRequest.status} IN ('collected','sorting','washing','drying','folding','quality_check','storage')`
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(laundryRequest)
      .where(eq(laundryRequest.status, "distributed")),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(laundryBatch)
      .where(sql`${laundryBatch.status} IN ('open','washing','drying','folding','quality_check')`),
  ]);

  return {
    totalRequests: total[0]?.n ?? 0,
    pendingCollection: pending[0]?.n ?? 0,
    inProcessing: inProc[0]?.n ?? 0,
    distributed: done[0]?.n ?? 0,
    openBatches: openB[0]?.n ?? 0,
  };
}

/** Laundry batches list, newest first. */
export async function laundryBatchList(): Promise<LaundryBatchRow[]> {
  const rows = await db
    .select({
      id: laundryBatch.id,
      batchNo: laundryBatch.batchNo,
      status: laundryBatch.status,
      machineNo: laundryBatch.machineNo,
      assignedToName: appUser.name,
      startedAt: laundryBatch.startedAt,
      completedAt: laundryBatch.completedAt,
      notes: laundryBatch.notes,
      createdAt: laundryBatch.createdAt,
    })
    .from(laundryBatch)
    .leftJoin(appUser, eq(laundryBatch.assignedTo, appUser.id))
    .orderBy(desc(laundryBatch.createdAt));

  // Count items per batch
  const counts = await db
    .select({
      batchId: laundryRequest.batchId,
      n: sql<number>`count(*)::int`,
    })
    .from(laundryRequest)
    .where(sql`${laundryRequest.batchId} IS NOT NULL`)
    .groupBy(laundryRequest.batchId);

  const countMap = new Map(counts.map((c) => [c.batchId, c.n]));

  return rows.map((r) => ({ ...r, itemCount: countMap.get(r.id) ?? 0 }));
}

/** Linen inventory, ordered by item type. */
export async function linenInventoryList(): Promise<LinenInventoryRow[]> {
  return db.select().from(linenInventory).orderBy(asc(linenInventory.itemType));
}
