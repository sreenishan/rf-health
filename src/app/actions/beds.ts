"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull, ne } from "drizzle-orm";
import { bed, bedOccupancy, db, encounter, first, ward } from "@/lib/db";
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

/** Thrown inside a reservation to roll it back whole. */
class BedTaken extends Error {}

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
 *
 * Moving a reservation is all or nothing (GAP-142). The chosen bed is locked
 * (SELECT ... FOR UPDATE) and checked before anything changes: a bed taken a
 * moment ago (admitted into, or reserved for someone else) is refused, and the
 * request keeps the bed it held exactly as it was. Only once the chosen bed can
 * be held is the old one given back, in the same transaction.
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

  type Outcome = { kind: "reserved" } | { kind: "already" } | { kind: "taken" } | { kind: "in-stay"; stay: OpenStay };
  const outcome = await db.transaction(async (tx): Promise<Outcome> => {
      await lockPatient(tx, request.patientId);
      const stays = await openStays(request.patientId, tx);
      if (stays.length > 0) return { kind: "in-stay", stay: stays[0] };

      // The chosen bed, locked until commit (an admission into it waits, as
      // this waits for one under way), and checked before anything changes.
      const target = await tx
            .select({ status: bed.status, reservedEncounterId: bed.reservedEncounterId })
            .from(bed)
            .where(eq(bed.id, bedId))
            .for("update")
            .then(first);
      if (target?.status === "reserved" && target.reservedEncounterId === encounterId) return { kind: "already" };
      if (target?.status !== "vacant") return { kind: "taken" };
      const occupant = await tx
            .select({ id: bedOccupancy.id })
            .from(bedOccupancy)
            .where(and(eq(bedOccupancy.bedId, bedId), isNull(bedOccupancy.toTs)))
            .then(first);
      if (occupant) return { kind: "taken" };

      // The chosen bed can be held: only now does the bed this request held go
      // back to the ward, in this same transaction.
      const now = new Date();
      await tx.update(bed)
              .set({ status: "vacant", reservedEncounterId: null, statusNote: null, statusSince: now })
              .where(and(eq(bed.reservedEncounterId, encounterId), eq(bed.status, "reserved"), ne(bed.id, bedId)));
      const held = await tx
            .update(bed)
            .set({ status: "reserved", reservedEncounterId: encounterId, statusNote: null, statusSince: now })
            .where(and(eq(bed.id, bedId), eq(bed.status, "vacant")))
            .returning({ id: bed.id });
      // Unreachable while this transaction holds the row; if it ever happens,
      // the release above is rolled back with it.
      if (held.length !== 1) throw new BedTaken();
      return { kind: "reserved" };
    }).catch((e): Outcome => {
      // Crossed with another bed change and lost, or the bed went: nothing was written.
      if (isDeadlock(e) || e instanceof BedTaken) return { kind: "taken" };
      throw e;
    });

  refresh(bedId);
  if (outcome.kind === "reserved") await flash("Bed reserved for this admission.");
  else if (outcome.kind === "already") await flash("Already reserved for this admission.", "info");
  else if (outcome.kind === "in-stay") {
    await flash(
      `Not reserved. This patient is already admitted (${describeStay(outcome.stay)}), and a patient holds one bed at a time.`,
      "warning"
    );
  } else {
    // Said so, when the request still holds the bed it had.
    const still = await db
        .select({ wardName: ward.name, bedNumber: bed.bedNumber })
        .from(bed)
        .innerJoin(ward, eq(ward.id, bed.wardId))
        .where(and(eq(bed.reservedEncounterId, encounterId), eq(bed.status, "reserved")))
        .then(first);
    await flash(
      still
        ? `That bed is no longer vacant. Choose another. ${still.wardName} · ${still.bedNumber} is still reserved for this patient.`
        : "That bed is no longer vacant. Choose another.",
      "warning"
    );
  }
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
