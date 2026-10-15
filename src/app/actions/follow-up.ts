"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { appointment, db, encounter, first, followUp } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { fmtDate } from "@/lib/utils";
import {
  DUE_PRESETS,
  FU_CANCELLED,
  LAPSABLE,
  OPEN_FOLLOW_UP,
  RECOMMENDED,
  RECORDABLE_STAGES,
  appointmentLapsed,
  followUpWindows,
  parseDay,
} from "@/lib/follow-up";
import { addDays } from "@/app/(app)/appointments/_lib/scheduling";

/**
 * Follow-up mutations: the consultant records one, the consultant or the front
 * desk cancels one. Booking a follow-up is part of booking the appointment
 * (`bookAppointment`) and attending it part of arrival (`markArrived`), each in
 * the same transaction as the appointment write, in `./scheduling`.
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
  const user = await authorize(["doctor"]);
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

    const open = await tx
      .select({ id: followUp.id })
      .from(followUp)
      .where(and(eq(followUp.encounterId, encounterId), inArray(followUp.status, OPEN_FOLLOW_UP)))
      .then(first);
    if (open) return { refused: "This consultation already has a follow-up. Cancel it first to record a different one." };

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
  await flash(`Follow-up recorded, due ${fmtDate(dueOn)}. The front desk can now book it.`);
  redirect(back);
}

/**
 * Withdraw a follow-up that is still recommended or booked, or lapsed (booked
 * or attended for an appointment that came to nothing, see `appointmentLapsed`:
 * it is back on the to-book list). The reason is required and kept. A booked
 * follow-up's appointment is left as it is: the desk cancels that on the
 * appointment if the slot should be freed.
 *
 * Decided in one transaction with the follow-up's row locked (SELECT ... FOR
 * UPDATE), so a booking or an arrival that would move it waits and then finds
 * it cancelled. A lapse is final (a cancelled or missed appointment and a
 * closed visit never reopen), so the appointment and its visit, read after the
 * lock, cannot stop being lapsed before the update.
 */
export async function cancelFollowUp(fd: FormData) {
  await authorize(["doctor", "front_desk"]);
  const followUpId = id(fd, "followUpId");
  if (!followUpId) redirect("/follow-ups");
  const back = backTo(fd, `/follow-ups/${followUpId}`);
  const reason = str(fd, "cancelReason");

  if (!reason) {
    await flash("Give a reason for cancelling the follow-up.", "error");
    redirect(back);
  }

  const changed = await db.transaction(async (tx) => {
    const fu = await tx
      .select({
        status: followUp.status,
        patientId: followUp.patientId,
        encounterId: followUp.encounterId,
        appointmentId: followUp.appointmentId,
      })
      .from(followUp)
      .where(eq(followUp.id, followUpId))
      .for("update")
      .then(first);
    if (!fu) return undefined;

    let lapsed = false;
    if ((LAPSABLE as string[]).includes(fu.status) && fu.appointmentId) {
      const appt = await tx
        .select({ status: appointment.status, visitStatus: encounter.status })
        .from(appointment)
        .leftJoin(encounter, eq(encounter.id, appointment.encounterId))
        .where(eq(appointment.id, fu.appointmentId))
        .then(first);
      lapsed = !!appt && appointmentLapsed(appt.status, appt.visitStatus);
    }
    if (!(OPEN_FOLLOW_UP as string[]).includes(fu.status) && !lapsed) return undefined;

    const done = await tx
      .update(followUp)
      .set({ status: FU_CANCELLED, cancelReason: reason, statusAt: new Date() })
      .where(and(eq(followUp.id, followUpId), eq(followUp.status, fu.status)))
      .returning({ id: followUp.id })
      .then(first);
    return done ? { ...fu, lapsed } : undefined;
  });

  if (!changed) {
    await flash("This follow-up was already attended or cancelled. Nothing was changed.", "error");
    redirect(back);
  }

  revalidatePath("/follow-ups");
  revalidatePath(`/follow-ups/${followUpId}`);
  revalidatePath(`/doctor/consult/${changed.encounterId}`);
  revalidatePath(`/patients/${changed.patientId}`);
  await flash(
    changed.appointmentId && !changed.lapsed
      ? "Follow-up cancelled. Its appointment is still booked; cancel it on the appointment if the slot should be freed."
      : "Follow-up cancelled."
  );
  redirect(back);
}
