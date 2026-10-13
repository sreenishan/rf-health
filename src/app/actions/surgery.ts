"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, lte, ne, or, sql } from "drizzle-orm";
import { auditLog, consultant, db, encounter, first, one, patient, surgery, surgeryEvent } from "@/lib/db";
import { isDeadlock } from "@/lib/db/errors";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { fmtDateTime } from "@/lib/utils";
import {
  ANAESTHESIA_TYPES,
  CANCELLED,
  COMPLETED,
  MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES,
  NOTES_MAX,
  OPEN_SURGERY,
  PLANNED,
  PROCEDURE_MAX,
  REASON_MAX,
  SCHEDULED,
  datetimeLocalValue,
  durationLabel,
  endsAt,
  isTheatre,
  parseDatetimeLocal,
  parseDuration,
  startOutOfBounds,
  type SurgeryStatus,
} from "@/lib/surgery";
import { withParams } from "@/app/(app)/appointments/_lib/scheduling";
import { keepSurgeryReason } from "@/app/(app)/surgeries/_lib/draft";

/**
 * Surgery and OT scheduling. Doctors plan, schedule, reschedule, complete and
 * cancel; front desk and nurses only read (ACTION_ROLES in @/lib/action-roles).
 *
 * Forward-only, like everything else: planned → scheduled → completed, or
 * planned/scheduled → cancelled with a reason. Every move is conditional on
 * the status it expects and writes a surgery_event with the acting user in the
 * same transaction; a reschedule also writes its audit_log row there. Nothing
 * here decides anything clinical: each write is a doctor's explicit entry.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function field(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

function id(fd: FormData, key: string): number {
  const n = Number(field(fd, key));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

async function readSurgery(surgeryId: number) {
  return await db.select().from(surgery).where(eq(surgery.id, surgeryId)).then(first);
}

function revalidateSurgery(surgeryId: number, patientId: number) {
  revalidatePath("/surgeries");
  revalidatePath(`/surgeries/${surgeryId}`);
  revalidatePath(`/patients/${patientId}`);
  revalidatePath("/dashboard");
}

const STALE = "This surgery changed after you opened it. Reload the page and try again.";
const SLOT_FIELDS = `Choose the start, the theatre and a duration of ${MIN_DURATION_MINUTES} to ${MAX_DURATION_MINUTES} minutes.`;

/* ── Theatre and surgeon claims ──────────────────────────────────────────── */

type Clash = { id: number };

/**
 * Take the theatre and the surgeon for the rest of this transaction, then look
 * for another scheduled surgery that overlaps [start, start + minutes) in the
 * same theatre or with the same surgeon.
 *
 * Postgres runs READ COMMITTED, so a clash check read in one statement says
 * nothing about a booking committed a moment later. Both claims are held until
 * commit: the theatre by a transaction-scoped advisory lock (there is no
 * theatre table to lock a row of), the surgeon by locking their consultant row.
 * A second scheduling for the same theatre or surgeon waits here until the
 * first commits, and its check (a fresh statement) then sees the first booking.
 *
 * Every caller takes exactly one theatre and then one surgeon, always in that
 * order, so two schedulings can never wait on each other in a cycle.
 */
async function claimSlot(
  tx: Tx,
  slot: { theatre: string; surgeonId: number; start: Date; minutes: number; except: number }
): Promise<Clash | null> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('surgery.theatre'), hashtext(${slot.theatre}))`);
  const surgeon = await tx
    .select({ id: consultant.id })
    .from(consultant)
    .where(eq(consultant.id, slot.surgeonId))
    .for("update")
    .then(first);
  if (!surgeon) throw new Error(`Surgeon ${slot.surgeonId} not found`);

  const end = endsAt(slot.start, slot.minutes);
  const clash = await tx
    .select({ id: surgery.id })
    .from(surgery)
    .where(
      and(
        eq(surgery.status, SCHEDULED),
        ne(surgery.id, slot.except),
        or(eq(surgery.theatre, slot.theatre), eq(surgery.surgeonId, slot.surgeonId)),
        sql`${surgery.scheduledAt} < ${end.toISOString()}::timestamptz`,
        sql`${surgery.scheduledAt} + ${surgery.durationMinutes} * interval '1 minute' > ${slot.start.toISOString()}::timestamptz`
      )
    )
    .orderBy(asc(surgery.scheduledAt), asc(surgery.id))
    .limit(1)
    .then(first);
  return clash ?? null;
}

/** Postgres broke a deadlock against some other writer: nothing was written, try again. */
async function guarded<T>(work: () => Promise<T>): Promise<T | "busy"> {
  try {
    return await work();
  } catch (e) {
    if (isDeadlock(e)) return "busy";
    throw e;
  }
}

/** Back to the surgery record with the clashing booking named on the page and the typed slot kept. */
function clashUrl(back: string, clash: Clash, form: "schedule" | "reschedule", start: Date, theatre: string, minutes: number) {
  return withParams(back, { clash: clash.id, form, at: datetimeLocalValue(start), theatre, minutes });
}

/* ── Plan ────────────────────────────────────────────────────────────────── */

/**
 * Record a planned surgery for a patient: the procedure and the surgeon, with
 * optional anaesthesia, notes and the visit or admission it belongs to. No
 * theatre or time yet; that is scheduling.
 */
export async function planSurgery(formData: FormData) {
  const user = await authorize(["doctor"]);
  const patientId = id(formData, "patientId");
  const surgeonId = id(formData, "surgeonId");
  const encounterId = id(formData, "encounterId");
  const procedureName = field(formData, "procedureName");
  const anaesthesia = field(formData, "anaesthesia");
  const notes = field(formData, "notes");
  if (!patientId) redirect("/surgeries/new");
  const back = withParams("/surgeries/new", { patientId });

  if (!procedureName || !surgeonId) {
    await flash("Enter the procedure and choose the surgeon.", "error");
    redirect(back);
  }
  if (procedureName.length > PROCEDURE_MAX || notes.length > NOTES_MAX) {
    await flash(`Keep the procedure under ${PROCEDURE_MAX} characters and the notes under ${NOTES_MAX}.`, "error");
    redirect(back);
  }
  if (anaesthesia && !(ANAESTHESIA_TYPES as readonly string[]).includes(anaesthesia)) {
    await flash("Choose the anaesthesia from the list, or leave it as not decided.", "error");
    redirect(back);
  }

  const person = await db.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).then(first);
  if (!person) redirect("/surgeries/new");
  const surgeon = await db.select({ id: consultant.id }).from(consultant).where(eq(consultant.id, surgeonId)).then(first);
  if (!surgeon) {
    await flash("Choose the surgeon from the list.", "error");
    redirect(back);
  }
  if (encounterId) {
    const visit = await db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .then(first);
    if (visit?.patientId !== patientId) {
      await flash("That visit is not this patient's. Choose one of their own visits, or none.", "error");
      redirect(back);
    }
  }

  const now = new Date();
  const created = await db.transaction(async (tx) => {
    const row = await tx
      .insert(surgery)
      .values({
        patientId,
        encounterId: encounterId || null,
        procedureName,
        surgeonId,
        anaesthesia: anaesthesia || null,
        notes: notes || null,
        status: PLANNED,
        createdBy: user.id,
        createdAt: now,
        statusAt: now,
      })
      .returning({ id: surgery.id })
      .then(one);
    await tx.insert(surgeryEvent).values({ surgeryId: row.id, fromStatus: null, toStatus: PLANNED, at: now, byUser: user.id });
    return row.id;
  });

  revalidateSurgery(created, patientId);
  await flash("Surgery planned. Schedule the theatre and time once they are agreed.");
  redirect(`/surgeries/${created}`);
}

/* ── Schedule ────────────────────────────────────────────────────────────── */

/** planned → scheduled: a start, a theatre and an expected duration, free of clashes. */
export async function scheduleSurgery(formData: FormData) {
  const user = await authorize(["doctor"]);
  const surgeryId = id(formData, "surgeryId");
  if (!surgeryId) redirect("/surgeries");
  const back = `/surgeries/${surgeryId}`;

  const start = parseDatetimeLocal(field(formData, "scheduledAt"));
  const theatre = field(formData, "theatre");
  const minutes = parseDuration(field(formData, "durationMinutes"));
  if (!start || !isTheatre(theatre) || !minutes) {
    await flash(SLOT_FIELDS, "error");
    redirect(back);
  }
  const now = new Date();
  const outOfBounds = startOutOfBounds(start, now);
  if (outOfBounds) {
    await flash(outOfBounds, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== PLANNED) {
    await flash("This surgery is no longer waiting to be scheduled.", "info");
    redirect(back);
  }

  const outcome = await guarded(() =>
    db.transaction(async (tx) => {
      const clash = await claimSlot(tx, { theatre, surgeonId: row.surgeonId, start, minutes, except: surgeryId });
      if (clash) return clash;
      const moved = await tx
        .update(surgery)
        .set({ status: SCHEDULED, scheduledAt: start, theatre, durationMinutes: minutes, statusAt: now })
        .where(and(eq(surgery.id, surgeryId), eq(surgery.status, PLANNED)))
        .returning({ id: surgery.id })
        .then(first);
      if (!moved) return "stale" as const;
      await tx.insert(surgeryEvent).values({ surgeryId, fromStatus: PLANNED, toStatus: SCHEDULED, at: now, byUser: user.id });
      return "done" as const;
    })
  );

  if (typeof outcome === "object") redirect(clashUrl(back, outcome, "schedule", start, theatre, minutes));
  if (outcome === "busy") {
    await flash("Another booking for this theatre or surgeon was saved at the same moment. Try again.", "error");
    redirect(back);
  }
  revalidateSurgery(surgeryId, row.patientId);
  if (outcome === "stale") {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash(`Surgery scheduled in ${theatre} on ${fmtDateTime(start)}.`);
  redirect(back);
}

/**
 * Move a scheduled surgery to a new start, theatre or duration. The reason is
 * required; the move is written to surgery_event and to the audit trail in the
 * same transaction. Conditional on the slot still being exactly as read, so a
 * concurrent change is refused rather than overwritten, and the audit's "from"
 * is true.
 */
export async function rescheduleSurgery(formData: FormData) {
  const user = await authorize(["doctor"]);
  const surgeryId = id(formData, "surgeryId");
  if (!surgeryId) redirect("/surgeries");
  const back = `/surgeries/${surgeryId}`;

  const start = parseDatetimeLocal(field(formData, "scheduledAt"));
  const theatre = field(formData, "theatre");
  const minutes = parseDuration(field(formData, "durationMinutes"));
  const reason = field(formData, "reason");
  if (!start || !isTheatre(theatre) || !minutes) {
    await flash(SLOT_FIELDS, "error");
    redirect(back);
  }
  if (!reason || reason.length > REASON_MAX) {
    await flash(`Give the reason for rescheduling, in under ${REASON_MAX} characters.`, "error");
    redirect(back);
  }
  const now = new Date();
  const outOfBounds = startOutOfBounds(start, now);
  if (outOfBounds) {
    await flash(outOfBounds, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== SCHEDULED || !row.scheduledAt || !row.theatre || !row.durationMinutes) {
    await flash("Only a scheduled surgery can be rescheduled.", "info");
    redirect(back);
  }
  const was = { at: row.scheduledAt, theatre: row.theatre, minutes: row.durationMinutes };

  const changes: Change[] = [];
  if (start.getTime() !== was.at.getTime()) changes.push({ field: "Start", from: fmtDateTime(was.at), to: fmtDateTime(start) });
  if (theatre !== was.theatre) changes.push({ field: "Theatre", from: was.theatre, to: theatre });
  if (minutes !== was.minutes) changes.push({ field: "Duration", from: durationLabel(was.minutes), to: durationLabel(minutes) });
  if (changes.length === 0) {
    await flash("That is the slot it is already booked in.", "info");
    redirect(back);
  }

  const outcome = await guarded(() =>
    db.transaction(async (tx) => {
      const clash = await claimSlot(tx, { theatre, surgeonId: row.surgeonId, start, minutes, except: surgeryId });
      if (clash) return clash;
      const moved = await tx
        .update(surgery)
        .set({ scheduledAt: start, theatre, durationMinutes: minutes })
        .where(
          and(
            eq(surgery.id, surgeryId),
            eq(surgery.status, SCHEDULED),
            eq(surgery.scheduledAt, was.at),
            eq(surgery.theatre, was.theatre),
            eq(surgery.durationMinutes, was.minutes)
          )
        )
        .returning({ id: surgery.id })
        .then(first);
      if (!moved) return "stale" as const;

      await tx
        .insert(surgeryEvent)
        .values({ surgeryId, fromStatus: SCHEDULED, toStatus: SCHEDULED, reason, at: now, byUser: user.id });
      // On this transaction, not through recordAudit() (which writes on its own
      // connection), so the move and its history commit together. Same row
      // recordAudit() would write.
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "surgery",
        entityId: surgeryId,
        patientId: row.patientId,
        action: "rescheduled",
        summary: `Surgery moved to ${fmtDateTime(start)} in ${theatre}`,
        changes,
        reason,
      });
      return "done" as const;
    })
  );

  if (typeof outcome === "object") {
    await keepSurgeryReason(surgeryId, reason);
    redirect(clashUrl(back, outcome, "reschedule", start, theatre, minutes));
  }
  if (outcome === "busy") {
    await flash("Another booking for this theatre or surgeon was saved at the same moment. Try again.", "error");
    redirect(back);
  }
  revalidateSurgery(surgeryId, row.patientId);
  if (outcome === "stale") {
    await flash(STALE, "error");
    redirect(back);
  }
  await keepSurgeryReason(surgeryId, "");
  await flash(`Surgery moved to ${fmtDateTime(start)} in ${theatre}.`);
  redirect(back);
}

/* ── Close ───────────────────────────────────────────────────────────────── */

/**
 * scheduled → completed, the doctor's record that the operation took place.
 * Refused before the scheduled start: a surgery cannot have happened before it
 * began. The condition is repeated in the update, so a reschedule to a later
 * time landing at the same moment cannot be overtaken.
 */
export async function completeSurgery(formData: FormData) {
  const user = await authorize(["doctor"]);
  const surgeryId = id(formData, "surgeryId");
  if (!surgeryId) redirect("/surgeries");
  const back = `/surgeries/${surgeryId}`;

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== SCHEDULED || !row.scheduledAt) {
    await flash("Only a scheduled surgery can be recorded as completed.", "info");
    redirect(back);
  }
  const now = new Date();
  if (row.scheduledAt.getTime() > now.getTime()) {
    await flash(
      `Not recorded. This surgery is scheduled to start on ${fmtDateTime(row.scheduledAt)}; it can be recorded as completed once it has started.`,
      "error"
    );
    redirect(back);
  }

  const done = await db.transaction(async (tx) => {
    const moved = await tx
      .update(surgery)
      .set({ status: COMPLETED, statusAt: now })
      .where(and(eq(surgery.id, surgeryId), eq(surgery.status, SCHEDULED), lte(surgery.scheduledAt, now)))
      .returning({ id: surgery.id })
      .then(first);
    if (!moved) return false;
    await tx.insert(surgeryEvent).values({ surgeryId, fromStatus: SCHEDULED, toStatus: COMPLETED, at: now, byUser: user.id });
    return true;
  });

  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash("Surgery recorded as completed.");
  redirect(back);
}

/**
 * planned or scheduled → cancelled, with a required reason. A scheduled
 * surgery's theatre and surgeon are free at that time again. Final: the
 * surgery is planned again as a new record if it is still needed.
 */
export async function cancelSurgery(formData: FormData) {
  const user = await authorize(["doctor"]);
  const surgeryId = id(formData, "surgeryId");
  if (!surgeryId) redirect("/surgeries");
  const back = `/surgeries/${surgeryId}`;
  const reason = field(formData, "reason");
  if (!reason || reason.length > REASON_MAX) {
    await flash(`Not cancelled. Give the reason for cancelling, in under ${REASON_MAX} characters.`, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  const from = row.status as SurgeryStatus;
  if (!OPEN_SURGERY.includes(from)) {
    await flash("This surgery is already closed.", "info");
    redirect(back);
  }

  const now = new Date();
  const done = await db.transaction(async (tx) => {
    const moved = await tx
      .update(surgery)
      .set({ status: CANCELLED, statusReason: reason, statusAt: now })
      .where(and(eq(surgery.id, surgeryId), eq(surgery.status, from)))
      .returning({ id: surgery.id })
      .then(first);
    if (!moved) return false;
    await tx.insert(surgeryEvent).values({ surgeryId, fromStatus: from, toStatus: CANCELLED, reason, at: now, byUser: user.id });
    return true;
  });

  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash(
    from === SCHEDULED && row.theatre
      ? `Surgery cancelled. ${row.theatre} is free at that time again.`
      : "Surgery cancelled."
  );
  redirect(back);
}
