"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { bed, bedOccupancy, db, encounter, first } from "@/lib/db";
import { isDeadlock } from "@/lib/db/errors";
import { MAINTENANCE_REASONS } from "@/lib/constants";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { lockPatient } from "@/lib/open-visits";
import { describeStay, openStays, type OpenStay } from "@/lib/open-stay";

/**
 * Bed housekeeping: everything that changes a bed without admitting or
 * discharging anyone. vacant → reserved → (admitted, or released to vacant);
 * occupied → cleaning (on discharge) → vacant; vacant → maintenance → vacant.
 *
 * Every transition is conditional on the state before it, and none applies to
 * a bed with an open occupancy: the ledger, not `bed.status`, decides whether
 * someone is lying in it.
 */

function num(fd: FormData, key: string): number {
  const n = Number(fd.get(key));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

async function hasOccupant(bedId: number): Promise<boolean> {
  return !!(await db
      .select({ id: bedOccupancy.id })
      .from(bedOccupancy)
      .where(and(eq(bedOccupancy.bedId, bedId), isNull(bedOccupancy.toTs))).then(first));
}

/** Move a free bed from one status to another; returns whether it changed. */
async function move(
  bedId: number,
  from: (typeof bed.$inferSelect)["status"],
  to: Partial<typeof bed.$inferInsert>
): Promise<boolean> {
  if ((await hasOccupant(bedId))) return false;
  return (
    (await db
            .update(bed)
            .set({ statusSince: new Date(), ...to })
            .where(and(eq(bed.id, bedId), eq(bed.status, from)))).rowCount! > 0
  );
}

function refresh(bedId: number) {
  revalidatePath("/beds");
  revalidatePath(`/beds/${bedId}`);
  revalidatePath("/admissions");
  revalidatePath("/dashboard");
  revalidatePath("/reports");
}

/**
 * Hold a vacant bed for an admission request, so nobody else is admitted into
 * it while the patient is on their way up. A request holds at most one bed:
 * reserving another releases the first.
 *
 * Not for a patient who is already in a bed on another encounter: that request
 * cannot be admitted until the stay is discharged (one open stay per patient,
 * `admitPatient`), so a bed held for it would only block the ward. Read under
 * the patient's lock, the one `admitPatient` takes first, so a stay opened a
 * moment ago is seen.
 */
export async function reserveBed(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const bedId = num(formData, "bedId");
  const encounterId = num(formData, "encounterId");
  // Only a path on this site: "//host" or "/\host" would leave it.
  const returnTo = String(formData.get("returnTo") ?? "");
  const back = /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(returnTo) ? returnTo : bedId ? `/beds/${bedId}` : "/beds";
  if (!bedId || !encounterId) {
    redirect(encounterId ? `/admissions/${encounterId}/admit?bed=missing` : back);
  }

  const request = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!request || request.status !== "admission_advised") redirect(back);

  type Outcome = { kind: "reserved" } | { kind: "taken" } | { kind: "in-stay"; stay: OpenStay };
  const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      await lockPatient(tx, request.patientId);
      const stays = await openStays(request.patientId, tx);
      if (stays.length > 0) return { kind: "in-stay", stay: stays[0] };

      await tx.update(bed)
              .set({ status: "vacant", reservedEncounterId: null, statusNote: null, statusSince: new Date() })
              .where(and(eq(bed.reservedEncounterId, encounterId), eq(bed.status, "reserved")));
      if ((await hasOccupant(bedId))) return { kind: "taken" };
      const held =
        (await tx
                  .update(bed)
                  .set({ status: "reserved", reservedEncounterId: encounterId, statusNote: null, statusSince: new Date() })
                  .where(and(eq(bed.id, bedId), eq(bed.status, "vacant")))).rowCount! > 0;
      return { kind: held ? "reserved" : "taken" };
    }).catch((e): Outcome => {
      if (isDeadlock(e)) return { kind: "taken" };
      throw e;
    });

  refresh(bedId);
  if (outcome.kind === "reserved") await flash("Bed reserved for this admission.");
  else if (outcome.kind === "in-stay") {
    await flash(
      `Not reserved. This patient is already admitted (${describeStay(outcome.stay)}), and a patient holds one bed at a time.`,
      "warning"
    );
  } else await flash("That bed is no longer vacant. Choose another.", "warning");
  redirect(back);
}

/** Give a reserved bed back to the ward without admitting anyone. */
export async function releaseBed(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const bedId = num(formData, "bedId");
  if (!bedId) redirect("/beds");
  const changed = await move(bedId, "reserved", { status: "vacant", reservedEncounterId: null, statusNote: null });
  refresh(bedId);
  if (changed) await flash("Reservation released. The bed is vacant.");
  redirect(`/beds/${bedId}`);
}

/** Housekeeping has turned the bed round after a discharge. */
export async function markBedClean(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const bedId = num(formData, "bedId");
  if (!bedId) redirect("/beds");
  const changed = await move(bedId, "cleaning", { status: "vacant", statusNote: null });
  refresh(bedId);
  if (changed) await flash("Bed cleaned and ready for the next admission.");
  redirect(`/beds/${bedId}`);
}

/** Take a vacant bed out of service, with the reason. */
export async function sendBedToMaintenance(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const bedId = num(formData, "bedId");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!bedId) redirect("/beds");
  if (!(MAINTENANCE_REASONS as readonly string[]).includes(reason)) redirect(`/beds/${bedId}`);
  const changed = await move(bedId, "vacant", { status: "maintenance", statusNote: reason });
  refresh(bedId);
  if (changed) await flash("Bed taken out of service for maintenance.", "info");
  redirect(`/beds/${bedId}`);
}

/** Maintenance is done; the bed can be allocated again. */
export async function returnBedToService(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const bedId = num(formData, "bedId");
  if (!bedId) redirect("/beds");
  const changed = await move(bedId, "maintenance", { status: "vacant", statusNote: null });
  refresh(bedId);
  if (changed) await flash("Bed returned to service.");
  redirect(`/beds/${bedId}`);
}
