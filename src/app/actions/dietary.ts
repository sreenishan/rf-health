"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, admission, dietOrder } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { DIET_TYPES } from "@/lib/db/dietary-schema";
import { canAct } from "@/lib/action-roles";

async function requireDietOrderPermission() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  if (!canAct(user.role, "orderDiet")) throw new Error("Only doctors may order diets");
  return user;
}

/** Order or change diet for an inpatient. Discontinues the previous active order. */
export async function orderDiet(data: FormData) {
  const user = await requireDietOrderPermission();
  const admissionId = parseInt(data.get("admissionId") as string, 10);
  const dietType = (data.get("dietType") as string)?.trim();
  const notes = (data.get("notes") as string)?.trim() || null;

  if (!admissionId || !dietType) {
    await flash("Admission and diet type are required.", "error");
    return;
  }
  if (!DIET_TYPES.includes(dietType as typeof DIET_TYPES[number])) {
    await flash("Invalid diet type.", "error");
    return;
  }

  // Verify admission exists
  const adm = await db.query?.admission?.findFirst({ where: eq(admission.id, admissionId) });
  if (!adm) { await flash("Admission not found.", "error"); return; }

  const now = new Date();

  // Discontinue any existing active diet order
  await db
    .update(dietOrder)
    .set({ status: "discontinued", discontinuedBy: user.id, discontinuedAt: now })
    .where(and(eq(dietOrder.admissionId, admissionId), eq(dietOrder.status, "active")));

  // Create new diet order
  await db.insert(dietOrder).values({
    admissionId,
    dietType: dietType as typeof DIET_TYPES[number],
    notes,
    orderedBy: user.id,
    orderedAt: now,
    status: "active",
    createdAt: now,
  });

  await flash(dietType === "npo" ? "NPO order placed." : "Diet order updated.");
  revalidatePath(`/doctor/inpatients/${admissionId}`);
  revalidatePath("/dietary");
}

/** Discontinue the active diet order (e.g. on discharge). */
export async function discontinueDiet(data: FormData) {
  const user = await requireDietOrderPermission();
  const orderId = parseInt(data.get("orderId") as string, 10);
  if (!orderId) { await flash("Invalid order.", "error"); return; }

  const now = new Date();
  const [updated] = await db
    .update(dietOrder)
    .set({ status: "discontinued", discontinuedBy: user.id, discontinuedAt: now })
    .where(and(eq(dietOrder.id, orderId), eq(dietOrder.status, "active")))
    .returning({ admissionId: dietOrder.admissionId });

  if (!updated) { await flash("Diet order not found or already discontinued.", "error"); return; }

  await flash("Diet order discontinued.");
  revalidatePath(`/doctor/inpatients/${updated.admissionId}`);
  revalidatePath("/dietary");
}
