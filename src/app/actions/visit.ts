"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, sql } from "drizzle-orm";
import { db, appointment, auditLog, encounter, first } from "@/lib/db";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import { authorize } from "@/lib/auth";
import { landingFor } from "@/lib/access";
import { flash } from "@/lib/flash";
import { fmtDateTime } from "@/lib/utils";
import type { Change } from "@/lib/audit";
import {
  CLOSURE_NOTE_MAX,
  ENTERED_IN_ERROR,
  canCloseVisit,
  closerRefusal,
  closureForReason,
  closureRefusal,
} from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { lockPatient } from "@/lib/open-visits";
import { ARRIVED, CANCELLED, SEEN } from "@/app/(app)/appointments/_lib/scheduling";

/**
 * Closing an OPD or casualty visit without a consultation (GAP-004, GAP-009):
 * Entered in Error or Left Without Being Seen. The rules (which closure from
 * which stage, what must not be recorded yet, who may close) are in
 * @/lib/visit-closure; this is where they are enforced.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** The screen the form was sent from: a same-origin path only, else the role's landing screen (a doctor's is the dashboard). */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(to) ? to : fallback;
}

/** Thrown inside the transaction to roll it back, carrying the sentence to show. */
class Refused extends Error {}

const label = (status: string) => ENCOUNTER_STATUS[status as EncounterStatus] ?? status;

/**
 * Close a visit as Entered in Error or Left Without Being Seen. The form posts
 * the visit, one reason from the fixed lists (the reason names the closure)
 * and an optional note.
 *
 * Everything is decided and written in one transaction, with the patient's row
 * (`lockPatient`) and then the encounter row (SELECT ... FOR UPDATE) locked
 * before anything is read, the order markArrived and admitPatient take them
 * in: the stage, and for
 * Entered in Error that nothing clinical or financial is recorded on it. The
 * status moves in a conditional update (still at the stage read under the
 * lock) together with the reason, note, author, time and ended_at, and the
 * audit row is written in the same transaction. A second close of the same
 * visit (a double click, another tab) waits on the lock, then finds it closed
 * and is refused. Every refusal is a flash message on the screen it came from.
 *
 * The appointment whose arrival opened the visit, if any:
 * - Already marked Seen: the close is refused (read under the visit's lock,
 *   the one markSeen takes), so a closed visit never carries a Seen
 *   appointment.
 * - Left Without Being Seen: it stays Arrived. The patient did arrive, so it
 *   is neither a no-show nor cancelled, and it is never marked Seen (markSeen
 *   refuses once its visit is closed).
 * - Entered in Error: an appointment still Arrived on this visit is Cancelled,
 *   with the reason, because its arrival was recorded in error. Forward-only:
 *   it is not put back to Booked; its slot is freed and, if the patient is
 *   still to come, a new appointment is booked, as for any cancellation.
 */
export async function closeVisit(fd: FormData) {
  const user = await authorize(["front_desk", "nurse", "doctor"], "closeVisit");
  const back = backTo(fd, landingFor(user.role));
  const encounterId = Number(str(fd, "encounterId"));
  if (!Number.isInteger(encounterId) || encounterId <= 0) redirect(back);

  const reason = str(fd, "reason");
  const closure = closureForReason(reason);
  if (!closure) {
    await flash("Not closed. Choose why the visit is being closed.", "error");
    redirect(back);
  }
  // The closure rule: a doctor records Left Without Being Seen only (the
  // administrator was refused by authorize(), D-09).
  if (!canCloseVisit(user.role, closure)) {
    await flash(closerRefusal(user.role, closure), "error");
    redirect(back);
  }
  const note = str(fd, "note").replace(/\s+/g, " ");
  if (note.length > CLOSURE_NOTE_MAX) {
    await flash(`Not closed. Keep the note under ${CLOSURE_NOTE_MAX} characters.`, "error");
    redirect(back);
  }

  // The patient never changes on a visit, so this read only names the patient
  // row to lock; everything else is read again under the locks.
  const owner = await db
    .select({ patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .then(first);
  if (!owner) {
    await flash("Not closed. This visit could not be found.", "error");
    redirect(back);
  }

  const now = new Date();
  let done: { patientId: number; appointments: number[] };
  try {
    done = await db.transaction(async (tx) => {
      // The patient's row first, then the visit's: the order markArrived and
      // admitPatient take them in, so a close never waits on one of them in a
      // cycle.
      await lockPatient(tx, owner.patientId);
      const enc = await tx
        .select({
          id: encounter.id,
          patientId: encounter.patientId,
          type: encounter.type,
          status: encounter.status,
          department: encounter.department,
          startedAt: encounter.startedAt,
        })
        .from(encounter)
        .where(eq(encounter.id, encounterId))
        .for("update")
        .then(first);
      if (!enc || enc.patientId !== owner.patientId) throw new Refused("Not closed. This visit could not be found.");

      const recorded = (await recordedOnVisits([encounterId], tx)).get(encounterId) ?? [];
      // Read under the visit's lock, which markSeen takes before it marks an
      // appointment Seen: a Mark Seen either committed before this read or
      // waits and then finds the visit closed.
      const seen = await tx
        .select({ id: appointment.id })
        .from(appointment)
        .where(and(eq(appointment.encounterId, encounterId), eq(appointment.status, SEEN)))
        .limit(1)
        .then(first);
      const refusal = closureRefusal({
        closure,
        type: enc.type,
        status: enc.status,
        recorded,
        appointmentSeen: !!seen,
      });
      if (refusal) throw new Refused(refusal);

      const closed = await tx
        .update(encounter)
        .set({
          status: closure,
          closedReason: reason,
          closedNote: note || null,
          closedBy: user.id,
          closedAt: now,
          endedAt: sql`coalesce(${encounter.endedAt}, ${now})`,
        })
        .where(and(eq(encounter.id, encounterId), eq(encounter.status, enc.status)))
        .returning({ id: encounter.id });
      if (closed.length !== 1) throw new Refused("Not closed. This visit changed while it was being closed; look at it again.");

      const appointments =
        closure === ENTERED_IN_ERROR
          ? (
              await tx
                .update(appointment)
                .set({ status: CANCELLED, cancelReason: `Arrival recorded in error: ${reason}`, statusAt: now })
                .where(and(eq(appointment.encounterId, encounterId), eq(appointment.status, ARRIVED)))
                .returning({ id: appointment.id })
            ).map((a) => a.id)
          : [];

      // Written here rather than through recordAudit() so the audit rows are
      // part of this transaction; they match what recordAudit() writes.
      const changes: Change[] = [{ field: "Visit status", from: label(enc.status), to: label(closure) }];
      if (note) changes.push({ field: "Note", from: null, to: note });
      if (appointments.length > 0) changes.push({ field: "Appointment", from: "Arrived", to: "Cancelled" });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "encounter",
        entityId: encounterId,
        patientId: enc.patientId,
        action: "closed",
        summary: `${enc.department} visit of ${fmtDateTime(enc.startedAt)} closed as ${label(closure)}`,
        changes,
        reason,
      });
      for (const id of appointments) {
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "appointment",
          entityId: id,
          patientId: enc.patientId,
          action: "updated",
          summary: "Appointment cancelled: the visit its arrival opened was closed as Entered in Error",
          changes: [{ field: "Status", from: "Arrived", to: "Cancelled" }],
          reason,
        });
      }
      return { patientId: enc.patientId, appointments };
    });
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }

  // Every queue, the casualty board, the dashboard and the record change.
  revalidatePath("/", "layout");
  await flash(
    `Visit closed as ${label(closure)}. It has left the queues.${
      done.appointments.length > 0
        ? " Its appointment is cancelled; book a new one if the patient is still to come."
        : ""
    }`
  );
  redirect(back);
}
