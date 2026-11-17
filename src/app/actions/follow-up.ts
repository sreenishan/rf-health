"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, encounter, first, followUp } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { fmtDate } from "@/lib/utils";
import {
  DUE_PRESETS,
  FU_CANCELLED,
  RECOMMENDED,
  RECORDABLE_STAGES,
  followUpById,
  followUpFlags,
  followUpWindows,
  hasOpenFollowUp,
  parseDay,
} from "@/lib/follow-up";
import { addDays } from "@/lib/scheduling";

/**
 * Follow-up mutations: the consultant records one, the consultant or the front
 * desk cancels one. Nothing books a follow-up any more (patient appointments
 * were retired on 17 Nov 2026): it counts as attended once the patient has a
 * later OPD visit with the same consultant, read when shown (@/lib/follow-up).
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

function id(fd: FormData, key: string): number {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/** An internal path to come back to, or the fallback. Never another origin. */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(to) ? to : fallback;
}

/**
 * Record the review a consultant wants, from the consultation screen.
 *
 * Refused unless the encounter is an out-patient consultation that has begun
 * and is still open (not billed, not ended), and unless the consultation has no
 * open follow-up already. Those checks run under a lock on the encounter row,
 * so a bill being finalised or a second submission cannot slip in between the
 * check and the insert; the partial unique index in migration 0007 backs the
 * "one open follow-up" rule as well.
 */
export async function recommendFollowUp(fd: FormData) {
  const user = await authorize(["doctor"], "recommendFollowUp");
  const encounterId = id(fd, "encounterId");
  if (!encounterId) redirect("/doctor");
  const back = `/doctor/consult/${encounterId}`;

  const { today } = followUpWindows();
  const dueIn = str(fd, "dueIn");
  const preset = DUE_PRESETS.find((n) => String(n) === dueIn);
  const dueOn = dueIn === "custom" ? parseDay(str(fd, "dueDate")) : preset ? addDays(today, preset) : undefined;
  const instructions = str(fd, "instructions");

  if (!dueOn || dueOn.getTime() < today.getTime()) {
    await flash("Choose when the follow-up is due: in 7, 14 or 30 days, or a date from today onwards.", "error");
    redirect(back);
  }
  if (!instructions) {
    await flash("Write the instructions for the follow-up.", "error");
    redirect(back);
  }

  const outcome = await db.transaction(async (tx): Promise<{ refused: string } | { patientId: number }> => {
    const enc = await tx
      .select({
        patientId: encounter.patientId,
        consultantId: encounter.consultantId,
        type: encounter.type,
        status: encounter.status,
        endedAt: encounter.endedAt,
      })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .for("update")
      .then(first);
    if (!enc) return { refused: "This consultation could not be found." };
    if (enc.status === "billed" || enc.endedAt) {
      return { refused: "This visit is closed. A follow-up can no longer be recorded on it." };
    }
    if (enc.type !== "opd" || !(RECORDABLE_STAGES as string[]).includes(enc.status)) {
      return {
        refused: "A follow-up is recorded on an out-patient consultation once it has started. Open the consultation first.",
      };
    }

    if (await hasOpenFollowUp(tx, encounterId)) {
      return { refused: "This consultation already has a follow-up. Cancel it first to record a different one." };
    }

    const now = new Date();
    await tx.insert(followUp).values({
      patientId: enc.patientId,
      encounterId,
      consultantId: enc.consultantId,
      dueOn,
      instructions,
      status: RECOMMENDED,
      createdBy: user.id,
      createdAt: now,
    });
    return { patientId: enc.patientId };
  });

  if ("refused" in outcome) {
    await flash(outcome.refused, "error");
    redirect(back);
  }

  revalidatePath(back);
  revalidatePath("/follow-ups");
  revalidatePath(`/patients/${outcome.patientId}`);
  await flash(`Follow-up recorded, due ${fmtDate(dueOn)}. It counts as attended when the patient next visits this consultant.`);
  redirect(back);
}

/**
 * Withdraw a follow-up still awaiting the patient: recommended, an old booked
 * one, or lapsed (its old appointment came to nothing), and not yet attended
 * by a later visit with the consultant (`followUpFlags` in @/lib/follow-up).
 * The reason is required and kept. An old appointment it was booked for is
 * left as it is.
 *
 * Decided in one transaction with the follow-up's row locked (SELECT ... FOR
 * UPDATE), then read whole (its old appointment and any visit since) under
 * that lock, so two cancellations at once change it once.
 */
export async function cancelFollowUp(fd: FormData) {
  await authorize(["doctor", "front_desk"], "cancelFollowUp");
  const followUpId = id(fd, "followUpId");
  if (!followUpId) redirect("/follow-ups");
  const back = backTo(fd, `/follow-ups/${followUpId}`);
  const reason = str(fd, "cancelReason");

  if (!reason) {
    await flash("Give a reason for cancelling the follow-up.", "error");
    redirect(back);
  }

  const changed = await db.transaction(async (tx) => {
    const locked = await tx
      .select({ status: followUp.status })
      .from(followUp)
      .where(eq(followUp.id, followUpId))
      .for("update")
      .then(first);
    if (!locked) return undefined;
    const fu = await followUpById(followUpId, tx);
    if (!fu || !followUpFlags(fu).open) return undefined;

    const done = await tx
      .update(followUp)
      .set({ status: FU_CANCELLED, cancelReason: reason, statusAt: new Date() })
      .where(and(eq(followUp.id, followUpId), eq(followUp.status, locked.status)))
      .returning({ id: followUp.id })
      .then(first);
    return done ? { patientId: fu.patientId, encounterId: fu.encounterId } : undefined;
  });

  if (!changed) {
    await flash("This follow-up was already attended or cancelled. Nothing was changed.", "error");
    redirect(back);
  }

  revalidatePath("/follow-ups");
  revalidatePath(`/follow-ups/${followUpId}`);
  revalidatePath(`/doctor/consult/${changed.encounterId}`);
  revalidatePath(`/patients/${changed.patientId}`);
  await flash("Follow-up cancelled.");
  redirect(back);
}
