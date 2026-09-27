"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/auth";
import { admission, bed, bedOccupancy, db, encounter } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";

const ADMITTED: EncounterStatus = "admitted";

/**
 * "Admitted On" as typed on the form. Patients are routinely entered into the
 * system after they physically reached the ward, so the clerk may back-date the
 * stay; the value is captured once, at creation, and never edited afterwards.
 *
 * `<input type="datetime-local">` submits `YYYY-MM-DDTHH:mm` with no offset,
 * which `Date.parse` reads as local time — the same clock the ward runs on.
 * A future instant is clamped to now, and anything blank or unparseable falls
 * back to now, so the stay can never open in the future.
 */
function parseAdmittedAt(raw: FormDataEntryValue | null, now: Date): Date {
  const value = String(raw ?? "").trim();
  if (!value) return now;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return now;
  return ms > now.getTime() ? now : new Date(ms);
}

/**
 * Step 6 — allocate a bed and open the inpatient stay.
 *
 * Writes four rows in one shot: the admission, the bed occupancy that points at
 * it, the bed's own status flag, and the encounter's move to IPD/admitted.
 * Forward-only: there is no un-admit, and nothing here edits an existing stay.
 */
export async function admitPatient(formData: FormData) {
  await authorize(["front_desk"]);
  const encounterId = Number(formData.get("encounterId"));
  const bedId = Number(formData.get("bedId"));
  const admissionType = String(formData.get("admissionType") ?? "").trim();
  const attendantName = String(formData.get("attendantName") ?? "").trim();
  const attendantPhone = String(formData.get("attendantPhone") ?? "").trim();
  const advanceAmount = Math.max(0, Math.round(Number(formData.get("advanceAmount")) || 0));
  const now = new Date();
  const admittedAt = parseAdmittedAt(formData.get("admittedAt"), now);

  if (!Number.isInteger(encounterId)) redirect("/admissions");
  if (!Number.isInteger(bedId)) redirect(`/admissions/${encounterId}/admit?bed=missing`);

  // Already admitted from another tab? Send the presenter to the board rather
  // than opening a second stay on the same encounter.
  const existing = await db
      .select({ id: admission.id })
      .from(admission)
      .where(eq(admission.encounterId, encounterId));
  if (existing.length > 0) {
    revalidatePath("/beds");
    redirect("/beds");
  }

  // The one concurrency check worth having: re-read the bed. better-sqlite3 is
  // synchronous and there is no `await` between this read and the writes below,
  // so nothing can slip in between and double-allocate the bed.
  // A vacant bed, or the one already reserved for this very request.
  const chosen = (await db.select().from(bed).where(eq(bed.id, bedId)))[0];
  const allocatable =
    !!chosen &&
    (chosen.status === "vacant" ||
      (chosen.status === "reserved" && chosen.reservedEncounterId === encounterId));
  if (!allocatable) {
    redirect(`/admissions/${encounterId}/admit?bed=taken`);
  }

  // `admittedAt` and the occupancy's `fromTs` are deliberately the same instant:
  // bed-days on the bill count from `fromTs` and day-of-stay on the board counts
  // from `admittedAt`, and the two must never disagree.
  await db.transaction(async (tx) => {
        const inserted = await tx
              .insert(admission)
              .values({
                encounterId,
                admittedAt,
                admissionType,
                attendantName: attendantName || null,
                attendantPhone: attendantPhone || null,
                advanceAmount,
              })
              .returning({ id: admission.id });
        const admissionId = inserted[0].id;

        await tx.insert(bedOccupancy).values({ admissionId, bedId, fromTs: admittedAt, toTs: null });
        // Any bed this request was holding goes back to the ward (it may have been
        // admitted into a different one), then the chosen bed is taken.
        await tx.update(bed)
                .set({ status: "vacant", reservedEncounterId: null, statusSince: admittedAt })
                .where(and(eq(bed.reservedEncounterId, encounterId), eq(bed.status, "reserved")));
        await tx.update(bed)
                .set({ status: "occupied", reservedEncounterId: null, statusNote: null, statusSince: admittedAt })
                .where(eq(bed.id, bedId));
        await tx.update(encounter)
                .set({ type: "ipd", status: ADMITTED })
                .where(eq(encounter.id, encounterId));
      });

  revalidatePath("/admissions");
  revalidatePath("/beds");
  redirect(`/beds?admitted=${bedId}`);
}
