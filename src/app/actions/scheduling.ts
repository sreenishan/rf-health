"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, desc, eq, inArray, isNull, lt, ne, sql } from "drizzle-orm";
import {
  appointment,
  auditLog,
  consultant,
  db,
  encounter,
  encounterPayer,
  followUp,
  patient,
  triage, first, one } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { keepBookingReason } from "@/lib/booking-draft";
import { keepCasualtyComplaint } from "@/lib/casualty-draft";
import { ATTENDED, FU_BOOKED, LAPSABLE, RECOMMENDED, appointmentLapsed, hasOpenFollowUp } from "@/lib/follow-up";
import {
  APPOINTMENT_STATUS,
  ARRIVAL_MODES,
  CANCEL_REASONS,
  ENCOUNTER_STATUS,
  RESCHEDULE_REASONS,
  ENCOUNTER_STATUS_ORDER,
  TRIAGE_LEVELS,
  type EncounterStatus,
} from "@/lib/constants";
import {
  ARRIVED,
  AWAITING,
  BOOKED,
  CANCELLED,
  CONFIRMED,
  HOLDS_SLOT,
  NO_SHOW,
  SEEN,
  isSlot,
  isSameDay,
  isoDate,
  parseIsoDate,
  slotAt,
  withParams,
  type TriageLevel,
} from "@/app/(app)/appointments/_lib/scheduling";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { inactiveConsultant, specialtiesOf, visitSpecialtyFor } from "@/lib/consultant-specialties";
import { specialtyIsActive } from "@/lib/specialties";
import {
  acknowledgedVisits,
  describeVisit,
  lockPatient,
  openVisitsToday,
  secondVisitConfirmed,
} from "@/lib/open-visits";
import { isDeadlock } from "@/lib/db/errors";
import { isClosedVisit } from "@/lib/visit-closure";
import { openArrivalRefusal, openCasualtyArrival } from "@/lib/casualty";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/** Refusal shown when a consultant's specialty has been deactivated in the master. */
const notOffered = (department: string) =>
  `${department} is inactive in the Specialties master and is not offered for booking. Choose another consultant.`;

/**
 * Scheduling and casualty mutations — booking a slot (§5.2), the arrival that
 * opens an OPD encounter, and triage intake at the casualty door.
 *
 * Two contracts hold this file together.
 *
 * 1. **An encounter is never written without its payer.** Billing inner-joins
 *    `encounter_payer`; an encounter without one is invisible to the billing
 *    counter and can never be collected on. Both places that open an encounter
 *    here write the pair inside one transaction, exactly as `bookOpdVisit`
 *    does, so the two rows land together or not at all.
 *
 * 2. **Forward-only.** booked → (confirmed) → arrived → seen, or a terminal
 *    cancelled / no-show, and every transition is conditional on the status
 *    before it. Nothing moves backwards and nothing is deleted: a cancelled
 *    slot is simply free again, and rebooking is always a new appointment.
 */

/** The head of the encounter lifecycle, read from the canonical ordering. */
const INITIAL_STATUS: EncounterStatus = ENCOUNTER_STATUS_ORDER[0];

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function field(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

function id(fd: FormData, key: string): number {
  const n = Number(field(fd, key));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The encounter and the payer that will settle it, written as one unit.
 * Everything that opens an encounter in this module goes through here, so the
 * billing contract is stated once and cannot be half-kept.
 */
async function openEncounter(
  tx: Tx,
  input: { patientId: number; department: string; consultantId: number; payerId: number; startedAt: Date }
): Promise<number> {
  const created = await tx
      .insert(encounter)
      .values({
        patientId: input.patientId,
        type: "opd",
        department: input.department,
        consultantId: input.consultantId,
        startedAt: input.startedAt,
        status: INITIAL_STATUS,
      })
      .returning({ id: encounter.id }).then(one);

  await tx.insert(encounterPayer).values({ encounterId: created.id, payerId: input.payerId });

  return created.id;
}

/**
 * Take one consultant's diary for the rest of this transaction, so the slot
 * check that follows cannot be overtaken by another booking for the same
 * consultant.
 *
 * Postgres runs READ COMMITTED, so "is the slot free?" read in one statement
 * says nothing about the next: two clerks could both see the cell free and both
 * insert. The claim is a write that changes nothing on the consultant's row. A
 * second booking for the same consultant waits on it until the first commits,
 * and its own slot check (a fresh statement) then sees the first booking.
 * Returns false if there is no such consultant.
 */
async function claimDiary(tx: Tx, consultantId: number): Promise<boolean> {
  const row = await tx
      .update(consultant)
      .set({ name: sql`${consultant.name}` })
      .where(eq(consultant.id, consultantId))
      .returning({ id: consultant.id }).then(first);
  return !!row;
}

/** Is this consultant's slot held by a live appointment (other than `except`)? */
async function slotTaken(tx: Tx, consultantId: number, at: Date, except?: number): Promise<boolean> {
  const row = await tx
      .select({ id: appointment.id })
      .from(appointment)
      .where(
        and(
          eq(appointment.consultantId, consultantId),
          eq(appointment.slotAt, at),
          inArray(appointment.status, HOLDS_SLOT),
          except ? ne(appointment.id, except) : undefined
        )
      ).then(first);
  return !!row;
}

/* ── Follow-ups ───────────────────────────────────────────────────────────── */

/** Thrown inside a booking transaction to roll the appointment back with it. */
class FollowUpUnavailable extends Error {}

/**
 * Point a follow-up at the appointment just booked for it, inside the booking's
 * own transaction. Returns false (and the caller rolls the booking back) unless
 * the follow-up belongs to this patient and is either still recommended, or
 * lapsed (booking again): booked or attended for an appointment that was since
 * cancelled or missed, or whose visit was closed without a consultation (see
 * `appointmentLapsed`).
 *
 * The write is conditional on the follow-up being exactly as it was read, so of
 * two clerks booking the same follow-up at once only one links it; the other's
 * update matches no row. The partial unique index on `appointment_id` backs it.
 * Booking again replaces the link to the lapsed appointment, so that change is
 * recorded on the audit trail in the same transaction.
 *
 * An attended follow-up is booked again (Attended back to Booked, the same
 * row) only when the visit its arrival opened was closed as Entered in Error or
 * Left Without Being Seen: the owner-approved exception to forward-only in
 * docs/CONVENTIONS.md. The audit row names that visit, its closure and reason.
 */
async function linkFollowUp(
  tx: Tx,
  input: { followUpId: number; patientId: number; appointmentId: number; at: Date; userId: number; now: Date }
): Promise<boolean> {
  const fu = await tx
      .select({ status: followUp.status, appointmentId: followUp.appointmentId, patientId: followUp.patientId, encounterId: followUp.encounterId })
      .from(followUp)
      .where(eq(followUp.id, input.followUpId)).then(first);
  if (!fu || fu.patientId !== input.patientId) return false;

  let lapsed:
    | {
        slotAt: Date;
        status: string;
        visitStatus: string | null;
        visitDepartment: string | null;
        visitStartedAt: Date | null;
        visitClosedReason: string | null;
      }
    | undefined;
  if ((LAPSABLE as string[]).includes(fu.status) && fu.appointmentId) {
    lapsed = await tx
        .select({
          slotAt: appointment.slotAt,
          status: appointment.status,
          visitStatus: encounter.status,
          visitDepartment: encounter.department,
          visitStartedAt: encounter.startedAt,
          visitClosedReason: encounter.closedReason,
        })
        .from(appointment)
        .leftJoin(encounter, eq(encounter.id, appointment.encounterId))
        .where(eq(appointment.id, fu.appointmentId)).then(first);
    if (!lapsed || !appointmentLapsed(lapsed.status, lapsed.visitStatus)) return false;
    // Owner-approved exception to forward-only (docs/CONVENTIONS.md): an
    // attended follow-up goes back to booked only when the visit its arrival
    // opened was closed as Entered in Error or Left Without Being Seen.
    if (fu.status === ATTENDED && !(lapsed.visitStatus && isClosedVisit(lapsed.visitStatus))) return false;
    // Booked again as itself, it must be the visit's only open follow-up.
    if (await hasOpenFollowUp(tx, fu.encounterId, input.followUpId)) return false;
  } else if (fu.status !== RECOMMENDED) {
    return false;
  }

  const linked = await tx
      .update(followUp)
      .set({ status: FU_BOOKED, appointmentId: input.appointmentId, statusAt: input.now })
      .where(
        and(
          eq(followUp.id, input.followUpId),
          eq(followUp.patientId, input.patientId),
          eq(followUp.status, fu.status),
          fu.appointmentId === null ? isNull(followUp.appointmentId) : eq(followUp.appointmentId, fu.appointmentId)
        )
      )
      .returning({ id: followUp.id }).then(first);
  if (!linked) return false;

  if (lapsed) {
    const was = APPOINTMENT_STATUS[lapsed.status as keyof typeof APPOINTMENT_STATUS] ?? lapsed.status;
    const changes: Change[] = [
      { field: "Appointment", from: `${fmtDateTime(lapsed.slotAt)} (${was})`, to: fmtDateTime(input.at) },
    ];
    if (fu.status === ATTENDED) changes.push({ field: "Status", from: "Attended", to: "Booked" });
    // A closed visit is named, with how and why it was closed (an arrival
    // entered in error also cancels its appointment, so this is read first).
    const closedVisit =
      lapsed.visitStatus && isClosedVisit(lapsed.visitStatus)
        ? `Previous visit closed without a consultation: the ${lapsed.visitDepartment} visit of ${fmtDateTime(
            lapsed.visitStartedAt ?? lapsed.slotAt
          )}, closed as ${ENCOUNTER_STATUS[lapsed.visitStatus as EncounterStatus] ?? lapsed.visitStatus}${
            lapsed.visitClosedReason ? ` (${lapsed.visitClosedReason})` : ""
          }`
        : null;
    await tx.insert(auditLog).values({
      at: input.now,
      userId: input.userId,
      entity: "follow_up",
      entityId: input.followUpId,
      patientId: input.patientId,
      action: "rebooked",
      summary: `Follow-up booked again for ${fmtDateTime(input.at)}`,
      changes,
      reason:
        closedVisit ??
        (lapsed.status === CANCELLED
          ? "Previous appointment cancelled"
          : lapsed.status === NO_SHOW
            ? "Patient did not attend the previous appointment"
            : "Previous visit closed without a consultation"),
    });
  }
  return true;
}

/* ── Booking ──────────────────────────────────────────────────────────────── */

/**
 * Book one slot of one consultant's day. Only a slot still ahead of now: one
 * whose time has passed (earlier today, or any earlier day) is refused.
 *
 * The grid only offers free cells, but two clerks on two screens can both be
 * looking at the same free cell — so the consultant's diary is claimed and the
 * slot re-read inside the transaction that would fill it (see `claimDiary`).
 * The second clerk's booking is refused and they are returned to the form with
 * the slot marked taken, rather than double-booking the consultant.
 *
 * Booked from a follow-up (`followUpId`), the follow-up is linked to the new
 * appointment in the same transaction (see `linkFollowUp`). If it is no longer
 * open for booking, the appointment is rolled back with it and nothing is
 * booked, so a follow-up never ends up with two appointments.
 */
export async function bookAppointment(formData: FormData) {
  const user = await authorize(["front_desk"]);
  const patientId = id(formData, "patientId");
  const consultantId = id(formData, "consultantId");
  const slot = field(formData, "slot");
  const date = field(formData, "date");
  const reason = field(formData, "reason");
  const followUpId = id(formData, "followUpId");

  const day = parseIsoDate(date);
  // Back to the form after a refusal. The typed reason travels in a cookie,
  // not the URL (see keepBookingReason).
  const back = async (extra: Record<string, string | number | undefined>) => {
    await keepBookingReason(reason, patientId);
    return withParams("/appointments/new", {
      refused: 1,
      date,
      consultantId,
      patientId,
      followUpId: followUpId || undefined,
      ...extra,
    });
  };

  if (!patientId || !consultantId || !isSlot(slot)) redirect(await back({}));

  // The appointment is filed under one of the consultant's own specialties
  // (0020): the one the form asked for when they practise it, else their
  // primary. A posted department they do not hold is refused, never filed.
  const doctor = await db.select().from(consultant).where(eq(consultant.id, consultantId)).then(first);
  const person = await db.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).then(first);
  if (!doctor || !person) redirect(await back({}));
  if (!doctor.active) {
    await flash(inactiveConsultant(doctor.name), "error");
    redirect(await back({ consultantId: undefined }));
  }
  const department = await visitSpecialtyFor(doctor, field(formData, "department"));
  if (!department) {
    await flash(`Choose one of ${doctor.name}'s specialties for this appointment. Nothing was booked.`, "error");
    redirect(await back({}));
  }
  if (!(await specialtyIsActive(department))) {
    await flash(notOffered(department), "error");
    redirect(await back({}));
  }

  // A follow-up is only ever booked for its own patient. Checked again, and
  // enforced, inside the transaction; this read only picks the message.
  if (followUpId) {
    const fu = await db.select({ patientId: followUp.patientId }).from(followUp).where(eq(followUp.id, followUpId)).then(first);
    if (!fu || fu.patientId !== patientId) {
      await flash("That follow-up belongs to another patient. Nothing was booked; book it from the follow-up list.", "error");
      redirect(await back({ followUpId: undefined }));
    }
  }

  const at = slotAt(day, slot);
  // A slot whose time has passed is not bookable (the form disables those
  // slots; a form left open past the time is refused here).
  if (at.getTime() <= Date.now()) redirect(await back({ passed: slot }));

  let outcome: { booked: number; followUpGone?: boolean };
  try {
    outcome = await db.transaction(async (tx) => {
      if (!(await claimDiary(tx, consultantId))) return { booked: 0 };
      if (await slotTaken(tx, consultantId, at)) return { booked: 0 };

      const now = new Date();
      const created = await tx
            .insert(appointment)
            .values({
              patientId,
              consultantId,
              department,
              slotAt: at,
              status: BOOKED,
              reason: reason || null,
              createdAt: now,
            })
            .returning({ id: appointment.id }).then(one);

      if (followUpId) {
        const linked = await linkFollowUp(tx, { followUpId, patientId, appointmentId: created.id, at, userId: user.id, now });
        // Throwing rolls the appointment back with the refused link.
        if (!linked) throw new FollowUpUnavailable();
      }

      return { booked: created.id };
    });
  } catch (e) {
    if (!(e instanceof FollowUpUnavailable)) throw e;
    outcome = { booked: 0, followUpGone: true };
  }

  revalidatePath("/appointments");

  if (outcome.followUpGone) {
    revalidatePath("/follow-ups");
    await flash("This follow-up is already booked or cancelled. Nothing was booked.", "error");
    redirect(await back({}));
  }
  if (!outcome.booked) redirect(await back({ taken: slot }));
  await keepBookingReason("");
  if (followUpId) {
    revalidatePath("/follow-ups");
    revalidatePath(`/patients/${patientId}`);
    await flash(`Follow-up booked for ${fmtDateTime(at)} with ${doctor.name}.`);
  }
  redirect(withParams("/appointments", { date, booked: outcome.booked }));
}

/* ── Arrival ──────────────────────────────────────────────────────────────── */

/**
 * The patient reported to the desk. This is the moment the appointment becomes
 * a live OPD encounter — the same encounter the queue, the consulting room and
 * the billing counter all work from — so the encounter and its payer are
 * written here, then the appointment is pointed at the encounter and moved on.
 *
 * Guarded on booked/confirmed: a second click, or the same appointment marked
 * arrived from another screen, must not open a second encounter for one visit.
 * The appointment row is read under a lock, conditional on it still awaiting,
 * and moved to arrived in the same transaction; a submission that finds it no
 * longer awaiting changes nothing. All of it commits together or not at all.
 *
 * Same-day visits (owner decision, see @/lib/open-visits), decided under the
 * patient's row lock, taken before the appointment's:
 * - the patient already has an open visit today with this consultant (a walk-in
 *   booked before they reported for the appointment): no second encounter. If
 *   the appointment is for today, it is linked to the open one and marked
 *   arrived; that visit keeps its own payer. An appointment for another day is
 *   refused instead: linking it would close the follow-up it carries as
 *   attended by an unrelated visit before its review was due.
 * - an open visit with another consultant: the arrival is refused back to the
 *   appointment with a warning naming it, unless the form posts
 *   confirmSecondVisit=1 from that warning together with the ids of the visits
 *   it named (acknowledgedVisits), and those still cover every open visit.
 */
export async function markArrived(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  const payerId = id(formData, "payerId");
  const confirmedSecond = field(formData, "confirmSecondVisit") === "1";
  const acknowledged = acknowledgedVisits(field(formData, "acknowledgedVisits"));
  if (!appointmentId) redirect("/appointments");
  const back = `/appointments/${appointmentId}`;
  if (!payerId) redirect(back);

  // The patient never changes on an appointment, so this read only names the
  // row to lock; everything else is re-read under the locks.
  const owner = await db
      .select({ patientId: appointment.patientId })
      .from(appointment)
      .where(eq(appointment.id, appointmentId))
      .then(first);
  if (!owner) redirect("/appointments");

  type Outcome =
    | { kind: "already" }
    | { kind: "confirm" }
    | { kind: "retry" }
    | { kind: "other_day"; slotAt: Date; visit: string }
    | { kind: "opened"; encounterId: number }
    | { kind: "linked"; encounterId: number; visit: string };

  let outcome: Outcome;
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
      await lockPatient(tx, owner.patientId);
      const appt = await tx
            .select()
            .from(appointment)
            .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING)))
            .for("update")
            .then(first);
      if (!appt) return { kind: "already" };

      const now = new Date();
      const open = await openVisitsToday(appt.patientId, tx, now);
      const same = open.find((v) => v.consultantId === appt.consultantId);
      // Only today's appointment joins today's open visit with its consultant.
      if (same && !isSameDay(appt.slotAt, now)) return { kind: "other_day", slotAt: appt.slotAt, visit: describeVisit(same) };
      if (!same && !secondVisitConfirmed(open, confirmedSecond, acknowledged)) return { kind: "confirm" };

      const encounterId =
        same?.id ??
        (await openEncounter(tx, {
          patientId: appt.patientId,
          department: appt.department,
          consultantId: appt.consultantId,
          payerId,
          startedAt: now,
        }));

      const arrived = await tx
            .update(appointment)
            .set({ status: ARRIVED, statusAt: now, encounterId })
            .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING), isNull(appointment.encounterId)))
            .returning({ id: appointment.id }).then(first);
      // Unreachable while this transaction holds the row; if it ever happens,
      // undo the arrival and any encounter rather than leave them unlinked.
      if (!arrived) throw new Error(`Appointment ${appointmentId} changed while its arrival was being recorded`);

      // The follow-up this appointment was booked for, if any, has now been kept.
      await tx
            .update(followUp)
            .set({ status: ATTENDED, statusAt: now })
            .where(and(eq(followUp.appointmentId, appointmentId), eq(followUp.status, FU_BOOKED)));

      return same
        ? { kind: "linked", encounterId, visit: describeVisit(same) }
        : { kind: "opened", encounterId };
    });
  } catch (e) {
    // Crossed with another write on this patient and lost: nothing was written.
    if (!isDeadlock(e)) throw e;
    outcome = { kind: "retry" };
  }

  if (outcome.kind === "confirm") {
    // Nothing was written. The warning is shown on the appointment, with the
    // chosen payer kept.
    redirect(withParams(back, { confirmSecond: 1, payerId }));
  }
  if (outcome.kind === "retry") {
    await flash("This patient's record was being changed at the same moment. Arrival was not recorded; mark it arrived again.", "error");
    redirect(withParams(back, { payerId }));
  }
  if (outcome.kind === "other_day") {
    await flash(
      `Not marked arrived: this appointment is for ${fmtDate(outcome.slotAt)}, and the patient already has an open visit with this consultant today (${outcome.visit}). Reschedule the appointment to today if the patient came for it; otherwise it stays booked for its own day.`,
      "error"
    );
    redirect(back);
  }

  if (outcome.kind !== "already") {
    revalidatePath("/follow-ups");
    revalidatePath("/opd");
    revalidatePath("/nurse");
    revalidatePath("/doctor");
    revalidatePath("/patients");
  }
  revalidatePath("/appointments");
  revalidatePath(back);
  if (outcome.kind === "opened") await flash("Arrival recorded. The patient has joined today's OPD queue.");
  else if (outcome.kind === "linked")
    await flash(
      `Arrival recorded and linked to the visit already open today (${outcome.visit}). No second visit was opened; that visit keeps its payer.`
    );
  else await flash("Already recorded. This appointment is no longer awaiting arrival.", "info");
  redirect(back);
}

/**
 * The consultation happened. The last step of the appointment's own lifecycle —
 * the encounter carries the clinical record onward from here.
 *
 * Never once the visit its arrival opened was closed without a consultation
 * (Left Without Being Seen; see closeVisit): that appointment stays Arrived.
 * The visit's row is locked first (SELECT ... FOR UPDATE, the lock closeVisit
 * takes), so a close and a Mark Seen on one visit are decided one after the
 * other: whichever comes second sees what the first did.
 */
export async function markSeen(formData: FormData) {
  await authorize(["front_desk", "doctor"]);
  const appointmentId = id(formData, "appointmentId");
  if (!appointmentId) redirect("/appointments");

  const outcome = await db.transaction(async (tx) => {
    // The visit the arrival opened: set once, at arrival, and never changed.
    const link = await tx
      .select({ encounterId: appointment.encounterId })
      .from(appointment)
      .where(eq(appointment.id, appointmentId))
      .then(first);
    // Not arrived (no visit yet): nothing to mark seen.
    if (!link?.encounterId) return "unchanged" as const;
    const visit = await tx
      .select({ status: encounter.status })
      .from(encounter)
      .where(eq(encounter.id, link.encounterId))
      .for("update")
      .then(first);
    if (visit && isClosedVisit(visit.status)) return "closed" as const;
    await tx
      .update(appointment)
      .set({ status: SEEN, statusAt: new Date() })
      .where(
        and(
          eq(appointment.id, appointmentId),
          eq(appointment.status, ARRIVED),
          eq(appointment.encounterId, link.encounterId)
        )
      );
    return "seen" as const;
  });
  if (outcome === "closed") {
    await flash("Not marked seen. The visit this appointment opened was closed without a consultation.", "error");
    redirect(`/appointments/${appointmentId}`);
  }

  revalidatePath("/appointments");
  revalidatePath(`/appointments/${appointmentId}`);
  await flash("Appointment marked as seen.");
  redirect(`/appointments/${appointmentId}`);
}

/**
 * The patient confirmed they are coming (a reminder call, usually). Only a
 * plain booking can be confirmed.
 */
export async function confirmAppointment(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  if (!appointmentId) redirect("/appointments");

  await db.update(appointment)
        .set({ status: CONFIRMED, statusAt: new Date() })
        .where(and(eq(appointment.id, appointmentId), eq(appointment.status, BOOKED)));

  revalidatePath("/appointments");
  revalidatePath(`/appointments/${appointmentId}`);
  await flash("Appointment confirmed.");
  redirect(`/appointments/${appointmentId}`);
}

/**
 * Give the slot up before the visit. The reason is required and kept; the slot
 * becomes free on the grid for a new booking.
 */
export async function cancelAppointment(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  const reason = field(formData, "cancelReason");
  if (!appointmentId) redirect("/appointments");
  if (!(CANCEL_REASONS as readonly string[]).includes(reason)) redirect(`/appointments/${appointmentId}`);

  const changed = (await db
      .update(appointment)
      .set({ status: CANCELLED, cancelReason: reason, statusAt: new Date() })
      .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING)))).rowCount ?? 0;

  revalidatePath("/appointments");
  revalidatePath(`/appointments/${appointmentId}`);
  revalidatePath("/dashboard");
  if (changed) await flash("Appointment cancelled. The slot is free to book again.");
  redirect(`/appointments/${appointmentId}`);
}

/**
 * The slot passed and the patient never reported. Only possible once the slot
 * time is behind us, so a clerk cannot mark tomorrow's patient absent today.
 */
export async function markNoShow(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  if (!appointmentId) redirect("/appointments");

  const changed = (await db
      .update(appointment)
      .set({ status: NO_SHOW, statusAt: new Date() })
      .where(
        and(
          eq(appointment.id, appointmentId),
          inArray(appointment.status, AWAITING),
          lt(appointment.slotAt, new Date())
        )
      )).rowCount ?? 0;

  revalidatePath("/appointments");
  revalidatePath(`/appointments/${appointmentId}`);
  revalidatePath("/dashboard");
  if (changed) await flash("Marked as a no-show.", "info");
  redirect(`/appointments/${appointmentId}`);
}

/**
 * Move a waiting appointment to another free slot (and optionally another
 * consultant). The new slot is re-checked inside the transaction, as booking
 * does. A confirmed appointment goes back to booked: the patient confirmed the
 * old time, not the new one. Recorded on the audit trail with the reason, in
 * the same transaction as the move.
 *
 * The move is conditional on the appointment still being exactly as it was
 * read (same status, slot and consultant), re-read under its row lock after the
 * diary claim, so it cannot revive an appointment cancelled or arrived in the
 * meantime, and the audit's "from" is true. The same move sent twice at once
 * moves it once; the second is told it is already in that slot.
 */
export async function rescheduleAppointment(formData: FormData) {
  const user = await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  const consultantId = id(formData, "consultantId");
  const slot = field(formData, "slot");
  const reason = field(formData, "reason");
  const back = `/appointments/${appointmentId}`;
  if (!appointmentId) redirect("/appointments");

  const appt = await db.select().from(appointment).where(eq(appointment.id, appointmentId)).then(first);
  if (!appt || !AWAITING.includes(appt.status as (typeof AWAITING)[number])) redirect(back);
  if (!isSlot(slot) || !consultantId || !(RESCHEDULE_REASONS as readonly string[]).includes(reason)) {
    await flash("Choose a date, consultant, time and reason to reschedule.", "error");
    redirect(back);
  }

  const at = slotAt(parseIsoDate(field(formData, "date")), slot);
  if (at.getTime() <= Date.now()) {
    await flash("Choose a time later than now.", "error");
    redirect(back);
  }
  const from = await db.select().from(consultant).where(eq(consultant.id, appt.consultantId)).then(first);
  const to = await db.select().from(consultant).where(eq(consultant.id, consultantId)).then(first);
  if (!to) redirect(back);
  // An inactive consultant takes no new slot (0020).
  if (!to.active) {
    await flash(inactiveConsultant(to.name), "error");
    redirect(back);
  }
  // Moving to another consultant is a new booking with them: the appointment
  // keeps its specialty when they practise it too, else takes their primary.
  // Staying with the same consultant keeps the specialty it was booked under.
  const toDepartment =
    consultantId === appt.consultantId
      ? appt.department
      : (await specialtiesOf(to)).includes(appt.department)
        ? appt.department
        : to.department;
  if (consultantId !== appt.consultantId && !(await specialtyIsActive(toDepartment))) {
    await flash(notOffered(toDepartment), "error");
    redirect(back);
  }
  if (at.getTime() === appt.slotAt.getTime() && consultantId === appt.consultantId) {
    await flash("That is the slot it is already booked in.", "info");
    redirect(back);
  }

  const changes: Change[] = [{ field: "Slot", from: fmtDateTime(appt.slotAt), to: fmtDateTime(at) }];
  if (consultantId !== appt.consultantId) changes.push({ field: "Consultant", from: from?.name ?? null, to: to.name });
  if (appt.status !== BOOKED) changes.push({ field: "Status", from: "Confirmed", to: "Booked" });

  const outcome = await db.transaction(async (tx) => {
      if (!(await claimDiary(tx, consultantId))) return "taken" as const;
      // The appointment as it stands now, held until this move commits. Two
      // identical moves sent at once (NEW-009) queue on the diary claim above:
      // the second then finds it already in the slot asked for, and is told
      // so rather than of a clash with itself.
      const current = await tx
            .select({ status: appointment.status, slotAt: appointment.slotAt, consultantId: appointment.consultantId })
            .from(appointment)
            .where(eq(appointment.id, appointmentId))
            .for("update")
            .then(first);
      if (
        current &&
        AWAITING.includes(current.status as (typeof AWAITING)[number]) &&
        current.slotAt.getTime() === at.getTime() &&
        current.consultantId === consultantId
      ) {
        return "already" as const;
      }
      if (
        !current ||
        current.status !== appt.status ||
        current.slotAt.getTime() !== appt.slotAt.getTime() ||
        current.consultantId !== appt.consultantId
      ) {
        return "stale" as const;
      }
      if (await slotTaken(tx, consultantId, at, appointmentId)) return "taken" as const;

      const now = new Date();
      const updated = await tx
            .update(appointment)
            .set({ slotAt: at, consultantId, department: toDepartment, status: BOOKED, statusAt: now })
            .where(
              and(
                eq(appointment.id, appointmentId),
                eq(appointment.status, appt.status),
                eq(appointment.slotAt, appt.slotAt),
                eq(appointment.consultantId, appt.consultantId)
              )
            )
            .returning({ id: appointment.id }).then(first);
      if (!updated) return "stale" as const;

      // The audit row is written on this transaction, not through recordAudit()
      // (which writes on its own connection), so the move and its history
      // commit together. Same row recordAudit() would write.
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "appointment",
        entityId: appointmentId,
        patientId: appt.patientId,
        action: "rescheduled",
        summary: `Appointment moved to ${fmtDateTime(at)} with ${to.name}`,
        changes,
        reason,
      });
      return "moved" as const;
    });

  if (outcome === "taken") {
    await flash(`${to.name} already has an appointment at ${fmtDateTime(at)}. Choose another time.`, "error");
    redirect(back);
  }
  if (outcome === "stale") {
    revalidatePath(back);
    await flash("This appointment changed after you opened it. Reload the page and try again.", "error");
    redirect(back);
  }
  if (outcome === "already") {
    revalidatePath(back);
    await flash(`Already rescheduled to that slot: ${fmtDateTime(at)} with ${to.name}. Nothing more was changed.`, "info");
    redirect(back);
  }

  revalidatePath("/appointments");
  revalidatePath(back);
  revalidatePath("/dashboard");
  await flash(`Appointment moved to ${fmtDateTime(at)}.`);
  redirect(withParams(back, { date: isoDate(at) }));
}

/* ── Casualty ─────────────────────────────────────────────────────────────── */

const LEVEL_VALUES = TRIAGE_LEVELS.map((l) => l.value) as readonly string[];

/** Thrown inside an arrival's transaction to roll it back: where to go, and the refusal to show (if any). */
class ArrivalRefused extends Error {
  constructor(
    readonly to: string,
    readonly refusal: string | null
  ) {
    super(refusal ?? "Not registered.");
  }
}

/**
 * Triage at the casualty door. An emergency arrival is an encounter like any
 * other — same payer contract, same forward-only status — with the acuity
 * assessment recorded against it. The board then reads red before amber before
 * green, whoever walked in first.
 *
 * One open arrival per patient (GAP-023, `openCasualtyArrival`): the patient's
 * row is locked first (`lockPatient`, as every writer of a same-day visit
 * does), then their casualty arrivals are read. One still to be seen and not
 * closed refuses this one, and the board opens with it highlighted. So two
 * staff triaging the same patient at the same moment, from two forms, open
 * one arrival: the second waits on the lock and then finds the first.
 *
 * The same form sent twice (back to back or at the same moment) is caught by
 * its one-time token first and told "Already recorded" (@/lib/submission).
 */
export async function registerCasualtyArrival(formData: FormData) {
  const staff = await authorize(["front_desk", "nurse"], "registerCasualtyArrival");
  const patientId = id(formData, "patientId");
  const consultantId = id(formData, "consultantId");
  const payerId = id(formData, "payerId");
  const level = field(formData, "level");
  const complaint = field(formData, "complaint");
  const arrivalModeRaw = field(formData, "arrivalMode");

  // Back to the intake after a refusal, with what was chosen (ids and the
  // acuity). The typed complaint goes back in a short-lived cookie, never the
  // URL (HMIS-106, owner decision D-21; see keepCasualtyComplaint).
  const back = withParams("/emergency/new", { refused: 1, patientId, consultantId, level });
  const backToIntake = async (): Promise<never> => {
    await keepCasualtyComplaint(complaint, patientId);
    redirect(back);
  };
  if (!patientId || !consultantId || !payerId) return backToIntake();
  if (!LEVEL_VALUES.includes(level) || !complaint) return backToIntake();
  // Only an arrival mode on the list (CR-P1, with D-35): one missing or off the
  // list is refused and nothing is written, never recorded as a walk-in.
  const arrivalMode = (ARRIVAL_MODES as readonly string[]).find((m) => m === arrivalModeRaw);
  if (!arrivalMode) return backToIntake();

  const doctor = await db.select().from(consultant).where(eq(consultant.id, consultantId)).then(first);
  if (!doctor) return backToIntake();
  if (!doctor.active) {
    await flash(inactiveConsultant(doctor.name), "error");
    return backToIntake();
  }
  if (!(await specialtyIsActive(doctor.department))) {
    await flash(notOffered(doctor.department), "error");
    return backToIntake();
  }

  const arrivedAt = new Date();
  const sent = submissionOf(formData, "registerCasualtyArrival", staff.id);

  let triageId: number;
  try {
    triageId = await sentOnce("/emergency", () =>
      db.transaction(async (tx) => {
        // The patient's row first: two arrivals for one patient are decided one
        // after the other, and the second sees the first.
        if (!(await lockPatient(tx, patientId))) throw new ArrivalRefused(back, null);
        // A replay of this very form stops here, before the refusal below
        // (which its own first submission would otherwise trigger).
        await claimSubmission(tx, sent);

        const open = (
          await tx
            .select({
              triageId: triage.id,
              level: triage.level,
              arrivedAt: triage.arrivedAt,
              status: encounter.status,
              patientName: patient.name,
            })
            .from(triage)
            .innerJoin(encounter, eq(encounter.id, triage.encounterId))
            .innerJoin(patient, eq(patient.id, encounter.patientId))
            .where(eq(encounter.patientId, patientId))
            .orderBy(desc(triage.arrivedAt), desc(triage.id))
        ).find((a) => openCasualtyArrival(a.status));
        // Thrown, so the claim of this form's token rolls back with the rest:
        // the form, sent again, is refused for the same reason, not "already
        // recorded".
        if (open) {
          throw new ArrivalRefused(withParams("/emergency", { arrived: open.triageId }), openArrivalRefusal(open, arrivedAt));
        }

        const encounterId = await openEncounter(tx, {
                patientId,
                department: doctor.department,
                consultantId,
                payerId,
                startedAt: arrivedAt,
              });

        const row = await tx
              .insert(triage)
              .values({
                encounterId,
                level: level as TriageLevel,
                complaint,
                arrivalMode,
                arrivedAt,
                triagedBy: staff.id,
              })
              .returning({ id: triage.id }).then(one);

        return row.id;
      })
    );
  } catch (e) {
    if (e instanceof ArrivalRefused) {
      if (e.refusal) {
        revalidatePath("/emergency");
        await flash(e.refusal, "error");
      }
      if (e.to === back) return backToIntake();
      redirect(e.to);
    }
    // Crossed with another write on this patient and lost: nothing was written.
    if (!isDeadlock(e)) throw e;
    await flash("This patient's record was being changed at the same moment. Nothing was registered; register the arrival again.", "error");
    return backToIntake();
  }

  // Registered: no complaint kept from an earlier refusal comes back.
  await keepCasualtyComplaint("");
  revalidatePath("/emergency");
  revalidatePath("/opd");
  revalidatePath("/nurse");
  revalidatePath("/doctor");
  revalidatePath("/patients");
  redirect(withParams("/emergency", { arrived: triageId }));
}
