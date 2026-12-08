"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db, laundryBatch, laundryRequest, linenInventory } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { LAUNDRY_REQUEST_STATUS_ORDER } from "@/lib/ops-constants";

function guardOpsRole(role: string) {
  const ops = ["laundry_supervisor", "laundry_staff", "admin"];
  if (!ops.includes(role)) throw new Error("Access denied");
}

export async function createLaundryRequest(data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");

  const department = (data.get("department") as string)?.trim();
  const itemType = (data.get("itemType") as string)?.trim();
  const qtyRequested = parseInt(data.get("qtyRequested") as string, 10);
  const priority = ((data.get("priority") as string) ?? "normal") as "normal" | "urgent";
  const notes = (data.get("notes") as string)?.trim() || null;

  if (!department || !itemType || !qtyRequested) {
    await flash("Department, item type and quantity are required.", "error");
    return;
  }

  await db.insert(laundryRequest).values({
    department,
    itemType,
    qtyRequested,
    priority,
    notes,
    status: "requested",
    createdBy: user.id,
    createdAt: new Date(),
  });

  await flash("Linen request submitted.");
  revalidatePath("/laundry/requests");
}

export async function advanceLaundryRequest(id: number, toStatus: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardOpsRole(user.role);

  const [req] = await db.select().from(laundryRequest).where(eq(laundryRequest.id, id));
  if (!req) throw new Error("Request not found");

  const idx = LAUNDRY_REQUEST_STATUS_ORDER.indexOf(req.status as never);
  const nextIdx = LAUNDRY_REQUEST_STATUS_ORDER.indexOf(toStatus as never);
  if (nextIdx <= idx) throw new Error("Cannot move backwards in the workflow");

  const update: Record<string, unknown> = { status: toStatus, updatedAt: new Date() };
  if (toStatus === "collected") update.collectedBy = user.id;

  await db.update(laundryRequest).set(update).where(eq(laundryRequest.id, id));

  if (toStatus === "collected" && req.qtyRequested) {
    await upsertLinenInventory(req.itemType, { dirtyDelta: req.qtyRequested });
  }
  if (toStatus === "distributed" && req.qtyCollected) {
    await upsertLinenInventory(req.itemType, { cleanDelta: -(req.qtyCollected ?? req.qtyRequested) });
  }

  revalidatePath("/laundry");
  revalidatePath("/laundry/requests");
}

export async function createLaundryBatch(data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardOpsRole(user.role);

  const machineNo = (data.get("machineNo") as string)?.trim() || null;
  const notes = (data.get("notes") as string)?.trim() || null;

  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(laundryBatch);
  const batchNo = `LB-${String(n + 1).padStart(4, "0")}`;

  await db.insert(laundryBatch).values({
    batchNo,
    status: "open",
    machineNo,
    assignedTo: user.id,
    notes,
    createdAt: new Date(),
  });

  await flash(`Batch ${batchNo} created.`);
  revalidatePath("/laundry/batches");
}

export async function advanceLaundryBatch(id: number, toStatus: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardOpsRole(user.role);

  const update: Record<string, unknown> = { status: toStatus };
  if (toStatus === "washing") update.startedAt = new Date();
  if (toStatus === "stored") update.completedAt = new Date();

  await db.update(laundryBatch).set(update).where(eq(laundryBatch.id, id));
  revalidatePath("/laundry/batches");
}

export async function adjustLinenInventory(id: number, data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardOpsRole(user.role);

  const dirtyCount = parseInt(data.get("dirtyCount") as string, 10);
  const cleanCount = parseInt(data.get("cleanCount") as string, 10);
  const damagedCount = parseInt(data.get("damagedCount") as string, 10);

  await db
    .update(linenInventory)
    .set({ dirtyCount, cleanCount, damagedCount, lastUpdated: new Date() })
    .where(eq(linenInventory.id, id));

  await flash("Inventory updated.");
  revalidatePath("/laundry/inventory");
}

async function upsertLinenInventory(itemType: string, delta: { dirtyDelta?: number; cleanDelta?: number }) {
  const existing = await db.select().from(linenInventory).where(eq(linenInventory.itemType, itemType));

  if (existing.length > 0) {
    const row = existing[0];
    await db
      .update(linenInventory)
      .set({
        dirtyCount: Math.max(0, row.dirtyCount + (delta.dirtyDelta ?? 0)),
        cleanCount: Math.max(0, row.cleanCount + (delta.cleanDelta ?? 0)),
        lastUpdated: new Date(),
      })
      .where(eq(linenInventory.itemType, itemType));
  } else {
    await db.insert(linenInventory).values({
      itemType,
      dirtyCount: Math.max(0, delta.dirtyDelta ?? 0),
      cleanCount: Math.max(0, delta.cleanDelta ?? 0),
      damagedCount: 0,
      lastUpdated: new Date(),
    });
  }
}
