"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { db, hkChecklistItem, hkRequest, hkTask, cleaningMaterial } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { DEFAULT_CHECKLIST } from "@/lib/ops-constants";

function guardHkRole(role: string) {
  const hk = ["housekeeping_supervisor", "housekeeping_staff", "admin"];
  if (!hk.includes(role)) throw new Error("Access denied");
}

export async function createHkTask(data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardHkRole(user.role);

  const locationType = (data.get("locationType") as string)?.trim() as "ward" | "icu" | "ot" | "room" | "washroom" | "corridor" | "common_area" | "other";
  const locationName = (data.get("locationName") as string)?.trim();
  const taskType = (data.get("taskType") as string)?.trim() as "routine" | "deep_cleaning" | "disinfection" | "terminal_cleaning";
  const priority = ((data.get("priority") as string) ?? "normal") as "normal" | "high" | "urgent";
  const scheduledFor = data.get("scheduledFor") as string;
  const assignedTo = data.get("assignedTo") ? parseInt(data.get("assignedTo") as string, 10) : null;
  const notes = (data.get("notes") as string)?.trim() || null;

  if (!locationType || !locationName || !taskType || !scheduledFor) {
    await flash("Location type, location name, task type and scheduled date are required.", "error");
    return;
  }

  const [task] = await db
    .insert(hkTask)
    .values({
      locationType,
      locationName,
      taskType,
      priority,
      status: "scheduled",
      scheduledFor: new Date(scheduledFor),
      assignedTo,
      assignedBy: user.id,
      notes,
      createdAt: new Date(),
    })
    .returning({ id: hkTask.id });

  const defaults = DEFAULT_CHECKLIST[taskType as keyof typeof DEFAULT_CHECKLIST] ?? [];
  if (defaults.length > 0) {
    await db.insert(hkChecklistItem).values(
      defaults.map((itemName: string) => ({
        taskId: task.id,
        itemName,
        isDone: false,
      }))
    );
  }

  await flash("Task created.");
  revalidatePath("/housekeeping/tasks");
}

export async function updateHkTaskStatus(id: number, toStatus: string) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardHkRole(user.role);

  const update: Record<string, unknown> = { status: toStatus };
  if (toStatus === "started") update.startedAt = new Date();
  if (toStatus === "paused") update.pausedAt = new Date();
  if (toStatus === "checklist_done") update.completedAt = new Date();
  if (toStatus === "completed") {
    update.verifiedBy = user.id;
    update.verifiedAt = new Date();
  }

  await db.update(hkTask).set(update).where(eq(hkTask.id, id));
  revalidatePath("/housekeeping");
  revalidatePath("/housekeeping/tasks");
}

export async function toggleChecklistItem(itemId: number, isDone: boolean) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");

  await db
    .update(hkChecklistItem)
    .set({ isDone, doneAt: isDone ? new Date() : null, doneBy: isDone ? user.id : null })
    .where(eq(hkChecklistItem.id, itemId));

  revalidatePath("/housekeeping/tasks");
}

export async function createHkRequest(data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");

  const locationName = (data.get("locationName") as string)?.trim();
  const requestType = (data.get("requestType") as string)?.trim() as "spot_clean" | "full_clean" | "disinfection" | "waste_removal" | "other";
  const priority = ((data.get("priority") as string) ?? "normal") as "normal" | "high" | "urgent";
  const notes = (data.get("notes") as string)?.trim() || null;

  if (!locationName || !requestType) {
    await flash("Location name and request type are required.", "error");
    return;
  }

  await db.insert(hkRequest).values({
    locationName,
    requestType,
    priority,
    notes,
    status: "open",
    requestedBy: user.id,
    createdAt: new Date(),
  });

  await flash("Cleaning request submitted.");
  revalidatePath("/housekeeping/requests");
}

export async function updateHkRequestStatus(id: number, toStatus: string, taskId?: number) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardHkRole(user.role);

  const update: Record<string, unknown> = { status: toStatus, updatedAt: new Date() };
  if (taskId) update.taskId = taskId;

  await db.update(hkRequest).set(update).where(eq(hkRequest.id, id));
  revalidatePath("/housekeeping/requests");
}

export async function adjustMaterialQty(id: number, data: FormData) {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  guardHkRole(user.role);

  const qtyOnHand = parseInt(data.get("qtyOnHand") as string, 10);
  if (isNaN(qtyOnHand)) {
    await flash("Invalid quantity.", "error");
    return;
  }

  await db
    .update(cleaningMaterial)
    .set({ qtyOnHand, lastUpdated: new Date() })
    .where(eq(cleaningMaterial.id, id));

  await flash("Material quantity updated.");
  revalidatePath("/housekeeping");
}
