"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auditLog, db, encounter, first, refraction } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { isClosedVisit } from "@/lib/visit-closure";
import { isEyeClinic } from "@/lib/refraction-data";
import { readRefraction } from "@/lib/refraction";

/**
 * Record a refraction on an eye clinic visit (Specialty EMR Phase 3, migration
 * 0021), from the Refraction Queue's form: a refractionist, or the doctor.
 * Like the nurse's vitals step: one new row per reading, never edited; the
 * consultation shows the latest. The administrator is refused (a clinical
 * record, D-09: CLINICAL_ACTIONS).
 *
 * Refused, with nothing written: a value off its list or out of range (see
 * readRefraction), a visit that is not an outpatient visit in an eye clinic
 * specialty (checked again under the lock, so a specialty change a moment ago
 * is seen), and one
 * that is closed, ended or billed (read under the encounter's row lock, the
 * lock closing a visit and the final bill take). The same form sent twice
 * records once (its one-time token, @/lib/submission). An audit row (entity
 * refraction, action created) is written in the same transaction.
 */
const NOT_OPD = "Not recorded. Refraction is recorded on an outpatient eye clinic visit; this is an inpatient stay.";

export async function recordRefraction(fd: FormData) {
  const user = await authorize(["refractionist", "doctor"], "recordRefraction");
  const encounterId = Number(fd.get("encounterId"));
  const form = `/refraction/${encounterId}`;
  const posted = String(fd.get("returnTo") ?? "");
  // Back where the form was opened: its own page, or the consultation. Same-origin paths only.
  const back = /^\/(refraction|doctor\/consult)\/\d+$/.test(posted) ? posted : form;
  if (!Number.isInteger(encounterId) || encounterId <= 0) redirect("/refraction");
  const sent = submissionOf(fd, "recordRefraction", user.id);

  const enc = await db
    .select({ department: encounter.department, type: encounter.type })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .then(first);
  if (!enc) redirect("/refraction");
  if (enc.type !== "opd") {
    await flash(NOT_OPD, "error");
    redirect(back);
  }
  if (!(await isEyeClinic(enc.department))) {
    await flash(`Not recorded. Refraction is recorded on eye clinic visits; this visit is in ${enc.department}.`, "error");
    redirect(back);
  }

  const read = readRefraction((name) => String(fd.get(name) ?? ""));
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.values;

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx) => {
      const locked = await tx
        .select({
          status: encounter.status,
          endedAt: encounter.endedAt,
          patientId: encounter.patientId,
          type: encounter.type,
          department: encounter.department,
        })
        .from(encounter)
        .where(eq(encounter.id, encounterId))
        .for("update")
        .then(first);
      if (!locked) return "gone" as const;
      if (locked.type !== "opd") return "not_opd" as const;
      if (locked.department !== enc.department && !(await isEyeClinic(locked.department))) return "not_eye" as const;
      if (isClosedVisit(locked.status) || locked.endedAt || locked.status === "billed") return "ended" as const;
      await claimSubmission(tx, sent);
      const now = new Date();
      const [row] = await tx
        .insert(refraction)
        .values({ encounterId, recordedBy: user.id, recordedAt: now, ...v })
        .returning({ id: refraction.id });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "refraction",
        entityId: row.id,
        patientId: locked.patientId,
        action: "created",
        summary: "Refraction recorded",
        changes: [{ field: "Refraction", from: null, to: "Recorded" }],
        reason: null,
      });
      return "recorded" as const;
    })
  );
  if (outcome === "gone") redirect("/refraction");
  if (outcome === "not_opd") {
    await flash(NOT_OPD, "error");
    redirect(back);
  }
  if (outcome === "not_eye") {
    await flash("Not recorded. This visit's specialty was changed and is no longer an eye clinic.", "error");
    redirect(back);
  }
  if (outcome === "ended") {
    await flash("Not recorded. This visit has been closed, billed or has ended, so nothing more can be added to it.", "error");
    redirect(back);
  }

  revalidatePath("/refraction");
  revalidatePath(form);
  revalidatePath(`/doctor/consult/${encounterId}`);
  await flash("Refraction recorded.");
  redirect(back);
}
