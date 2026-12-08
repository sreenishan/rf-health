import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { appUser, cleaningMaterial, db, hkChecklistItem, hkRequest, hkTask } from "@/lib/db";

export type HkTaskRow = {
  id: number;
  locationType: string;
  locationName: string;
  taskType: string;
  status: string;
  priority: string;
  scheduledFor: Date;
  assignedToName: string | null;
  assignedByName: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  verifiedByName: string | null;
  verifiedAt: Date | null;
  notes: string | null;
  createdAt: Date;
  checklistTotal: number;
  checklistDone: number;
};

export type HkRequestRow = {
  id: number;
  locationName: string;
  requestType: string;
  priority: string;
  notes: string | null;
  status: string;
  requestedByName: string | null;
  taskId: number | null;
  createdAt: Date;
  updatedAt: Date | null;
};

export type CleaningMaterialRow = {
  id: number;
  name: string;
  unit: string;
  qtyOnHand: number;
  reorderLevel: number;
  lastUpdated: Date;
  needsReorder: boolean;
};

export type HkSummary = {
  todayTasks: number;
  pendingTasks: number;
  completedTasks: number;
  openRequests: number;
  lowStockItems: number;
};

/** Housekeeping tasks, newest scheduled first. Optionally filtered by status. */
export async function hkTaskList(filter?: { status?: string }): Promise<HkTaskRow[]> {
  const assignedTo = { name: appUser.name };
  const conds = filter?.status ? [sql`${hkTask.status} = ${filter.status}`] : [];

  const rows = await db
    .select({
      id: hkTask.id,
      locationType: hkTask.locationType,
      locationName: hkTask.locationName,
      taskType: hkTask.taskType,
      status: hkTask.status,
      priority: hkTask.priority,
      scheduledFor: hkTask.scheduledFor,
      assignedToId: hkTask.assignedTo,
      assignedById: hkTask.assignedBy,
      startedAt: hkTask.startedAt,
      completedAt: hkTask.completedAt,
      verifiedById: hkTask.verifiedBy,
      verifiedAt: hkTask.verifiedAt,
      notes: hkTask.notes,
      createdAt: hkTask.createdAt,
    })
    .from(hkTask)
    .where(and(...conds))
    .orderBy(desc(hkTask.scheduledFor));

  if (rows.length === 0) return [];

  // Load user names for all referenced user IDs
  const userIds = [...new Set([
    ...rows.map((r) => r.assignedToId).filter(Boolean),
    ...rows.map((r) => r.assignedById).filter(Boolean),
    ...rows.map((r) => r.verifiedById).filter(Boolean),
  ])] as number[];

  const users =
    userIds.length > 0
      ? await db.select({ id: appUser.id, name: appUser.name }).from(appUser)
      : [];
  const userMap = new Map(users.map((u) => [u.id, u.name]));

  // Load checklist counts per task
  const counts = await db
    .select({
      taskId: hkChecklistItem.taskId,
      total: sql<number>`count(*)::int`,
      done: sql<number>`sum(case when ${hkChecklistItem.isDone} then 1 else 0 end)::int`,
    })
    .from(hkChecklistItem)
    .groupBy(hkChecklistItem.taskId);
  const countMap = new Map(counts.map((c) => [c.taskId, { total: c.total, done: c.done }]));

  return rows.map((r) => ({
    id: r.id,
    locationType: r.locationType,
    locationName: r.locationName,
    taskType: r.taskType,
    status: r.status,
    priority: r.priority,
    scheduledFor: r.scheduledFor,
    assignedToName: r.assignedToId ? (userMap.get(r.assignedToId) ?? null) : null,
    assignedByName: r.assignedById ? (userMap.get(r.assignedById) ?? null) : null,
    startedAt: r.startedAt,
    completedAt: r.completedAt,
    verifiedByName: r.verifiedById ? (userMap.get(r.verifiedById) ?? null) : null,
    verifiedAt: r.verifiedAt,
    notes: r.notes,
    createdAt: r.createdAt,
    checklistTotal: countMap.get(r.id)?.total ?? 0,
    checklistDone: countMap.get(r.id)?.done ?? 0,
  }));
}

/** Housekeeping task detail with checklist. */
export async function hkTaskDetail(id: number) {
  const [task] = await hkTaskList();
  if (!task) return null;

  const checklist = await db
    .select()
    .from(hkChecklistItem)
    .where(eq(hkChecklistItem.taskId, id))
    .orderBy(asc(hkChecklistItem.id));

  return { task, checklist };
}

/** Housekeeping summary counts. */
export async function hkSummary(todayStart: Date, todayEnd: Date): Promise<HkSummary> {
  const [todayT, pendingT, completedT, openReq, lowStock] = await Promise.all([
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(hkTask)
      .where(
        sql`${hkTask.scheduledFor} >= ${todayStart} AND ${hkTask.scheduledFor} < ${todayEnd}`
      ),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(hkTask)
      .where(sql`${hkTask.status} IN ('scheduled','assigned','started','paused','checklist_done')`),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(hkTask)
      .where(eq(hkTask.status, "completed")),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(hkRequest)
      .where(eq(hkRequest.status, "open")),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(cleaningMaterial)
      .where(sql`${cleaningMaterial.qtyOnHand} <= ${cleaningMaterial.reorderLevel}`),
  ]);

  return {
    todayTasks: todayT[0]?.n ?? 0,
    pendingTasks: pendingT[0]?.n ?? 0,
    completedTasks: completedT[0]?.n ?? 0,
    openRequests: openReq[0]?.n ?? 0,
    lowStockItems: lowStock[0]?.n ?? 0,
  };
}

/** Cleaning requests list, newest first. */
export async function hkRequestList(filter?: { status?: string }): Promise<HkRequestRow[]> {
  const conds = filter?.status ? [sql`${hkRequest.status} = ${filter.status}`] : [];

  return db
    .select({
      id: hkRequest.id,
      locationName: hkRequest.locationName,
      requestType: hkRequest.requestType,
      priority: hkRequest.priority,
      notes: hkRequest.notes,
      status: hkRequest.status,
      requestedByName: appUser.name,
      taskId: hkRequest.taskId,
      createdAt: hkRequest.createdAt,
      updatedAt: hkRequest.updatedAt,
    })
    .from(hkRequest)
    .leftJoin(appUser, eq(hkRequest.requestedBy, appUser.id))
    .where(and(...conds))
    .orderBy(desc(hkRequest.createdAt));
}

/** Cleaning materials inventory. */
export async function cleaningMaterialList(): Promise<CleaningMaterialRow[]> {
  const rows = await db.select().from(cleaningMaterial).orderBy(asc(cleaningMaterial.name));
  return rows.map((r) => ({ ...r, needsReorder: r.qtyOnHand <= r.reorderLevel }));
}
