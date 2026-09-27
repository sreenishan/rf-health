"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, inArray, lt } from "drizzle-orm";
import {
  appointment,
  consultant,
  db,
  encounter,
  encounterPayer,
  patient,
  triage,
} from "@/lib/db";
import { authorize, getCurrentUser } from "@/lib/auth";
import {
  ARRIVAL_MODES,
  CANCEL_REASONS,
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
  isoDate,
  parseIsoDate,
  slotAt,
  withParams,
  type TriageLevel,
} from "@/app/(app)/appointments/_lib/scheduling";
import { flash } from "@/lib/flash";
import { recordAudit, type Change } from "@/lib/audit";
import { fmtDateTime } from "@/lib/utils";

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
function openEncounter(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  input: { patientId: number; department: string; consultantId: number; payerId: number; startedAt: Date }
): number {
  const created = tx
    .insert(encounter)
    .values({
      patientId: input.patientId,
      type: "opd",
      department: input.department,
      consultantId: input.consultantId,
      startedAt: input.startedAt,
      status: INITIAL_STATUS,
    })
    .returning({ id: encounter.id })
    .get();

  tx.insert(encounterPayer).values({ encounterId: created.id, payerId: input.payerId }).run();

  return created.id;
}

/* ── Booking ──────────────────────────────────────────────────────────────── */

/**
 * Book one slot of one consultant's day.
 *
 * The grid only offers free cells, but two clerks on two screens can both be
 * looking at the same free cell — so the slot is re-read here, inside the
 * transaction that would fill it. better-sqlite3 is synchronous and a
 * transaction is exclusive, so nothing can interleave between that read and the
 * insert: the second clerk's booking is refused and they are returned to the
 * form with the slot marked taken, rather than double-booking the consultant.
 */
export async function bookAppointment(formData: FormData) {
  await authorize(["front_desk"]);
  const patientId = id(formData, "patientId");
  const consultantId = id(formData, "consultantId");
  const slot = field(formData, "slot");
  const date = field(formData, "date");
  const reason = field(formData, "reason");

  const day = parseIsoDate(date);
  const back = (extra: Record<string, string | number>) =>
    withParams("/appointments/new", {
      date,
      consultantId,
      patientId,
      reason,
      ...extra,
    });

  if (!patientId || !consultantId || !isSlot(slot)) redirect(back({}));

  // The consultant's own department is what the appointment is filed under —
  // a posted department could name a clinic this doctor does not hold.
  const doctor = db.select().from(consultant).where(eq(consultant.id, consultantId)).get();
  const person = db.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).get();
  if (!doctor || !person) redirect(back({}));

  const at = slotAt(day, slot);

  const outcome = db.transaction((tx) => {
    const taken = tx
      .select({ id: appointment.id })
      .from(appointment)
      .where(
        and(
          eq(appointment.consultantId, consultantId),
          eq(appointment.slotAt, at),
          inArray(appointment.status, HOLDS_SLOT)
        )
      )
      .get();
    if (taken) return { booked: 0 };

    const created = tx
      .insert(appointment)
      .values({
        patientId,
        consultantId,
        department: doctor.department,
        slotAt: at,
        status: BOOKED,
        reason: reason || null,
        createdAt: new Date(),
      })
      .returning({ id: appointment.id })
      .get();

    return { booked: created.id };
  });

  revalidatePath("/appointments");

  if (!outcome.booked) redirect(back({ taken: slot }));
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
 */
export async function markArrived(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  const payerId = id(formData, "payerId");
  if (!appointmentId) redirect("/appointments");
  if (!payerId) redirect(`/appointments/${appointmentId}`);

  const created = db.transaction((tx) => {
    const appt = tx
      .select()
      .from(appointment)
      .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING)))
      .get();
    if (!appt) return 0;

    const encounterId = openEncounter(tx, {
      patientId: appt.patientId,
      department: appt.department,
      consultantId: appt.consultantId,
      payerId,
      startedAt: new Date(),
    });

    tx.update(appointment)
      .set({ status: ARRIVED, encounterId, statusAt: new Date() })
      .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING)))
      .run();

    return encounterId;
  });

  if (created) {
    revalidatePath("/opd");
    revalidatePath("/nurse");
    revalidatePath("/doctor");
    revalidatePath("/patients");
  }
  revalidatePath("/appointments");
  revalidatePath(`/appointments/${appointmentId}`);
  await flash("Arrival recorded. The patient has joined today's OPD queue.");
  redirect(`/appointments/${appointmentId}`);
}

/**
 * The consultation happened. The last step of the appointment's own lifecycle —
 * the encounter carries the clinical record onward from here.
 */
export async function markSeen(formData: FormData) {
  await authorize(["front_desk", "doctor"]);
  const appointmentId = id(formData, "appointmentId");
  if (!appointmentId) redirect("/appointments");

  db.update(appointment)
    .set({ status: SEEN, statusAt: new Date() })
    .where(and(eq(appointment.id, appointmentId), eq(appointment.status, ARRIVED)))
    .run();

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

  db.update(appointment)
    .set({ status: CONFIRMED, statusAt: new Date() })
    .where(and(eq(appointment.id, appointmentId), eq(appointment.status, BOOKED)))
    .run();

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

  const changed = db
    .update(appointment)
    .set({ status: CANCELLED, cancelReason: reason, statusAt: new Date() })
    .where(and(eq(appointment.id, appointmentId), inArray(appointment.status, AWAITING)))
    .run().changes;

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

  const changed = db
    .update(appointment)
    .set({ status: NO_SHOW, statusAt: new Date() })
    .where(
      and(
        eq(appointment.id, appointmentId),
        inArray(appointment.status, AWAITING),
        lt(appointment.slotAt, new Date())
      )
    )
    .run().changes;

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
 * old time, not the new one. Recorded on the audit trail with the reason.
 */
export async function rescheduleAppointment(formData: FormData) {
  await authorize(["front_desk"]);
  const appointmentId = id(formData, "appointmentId");
  const consultantId = id(formData, "consultantId");
  const slot = field(formData, "slot");
  const reason = field(formData, "reason");
  const back = `/appointments/${appointmentId}`;
  if (!appointmentId) redirect("/appointments");

  const appt = db.select().from(appointment).where(eq(appointment.id, appointmentId)).get();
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
  const from = db.select().from(consultant).where(eq(consultant.id, appt.consultantId)).get();
  const to = db.select().from(consultant).where(eq(consultant.id, consultantId)).get();
  if (!to) redirect(back);
  if (at.getTime() === appt.slotAt.getTime() && consultantId === appt.consultantId) {
    await flash("That is the slot it is already booked in.", "info");
    redirect(back);
  }

  const moved = db.transaction((tx) => {
    const taken = tx
      .select({ id: appointment.id })
      .from(appointment)
      .where(
        and(
          eq(appointment.consultantId, consultantId),
          eq(appointment.slotAt, at),
          inArray(appointment.status, HOLDS_SLOT)
        )
      )
      .get();
    if (taken) return false;
    tx.update(appointment)
      .set({ slotAt: at, consultantId, department: to.department, status: BOOKED, statusAt: new Date() })
      .where(eq(appointment.id, appointmentId))
      .run();
    return true;
  });

  if (!moved) {
    await flash(`${to.name} already has an appointment at ${fmtDateTime(at)}. Choose another time.`, "error");
    redirect(back);
  }

  const changes: Change[] = [{ field: "Slot", from: fmtDateTime(appt.slotAt), to: fmtDateTime(at) }];
  if (consultantId !== appt.consultantId) changes.push({ field: "Consultant", from: from?.name ?? null, to: to.name });
  if (appt.status !== BOOKED) changes.push({ field: "Status", from: "Confirmed", to: "Booked" });
  await recordAudit({
    entity: "appointment",
    entityId: appointmentId,
    patientId: appt.patientId,
    action: "rescheduled",
    summary: `Appointment moved to ${fmtDateTime(at)} with ${to.name}`,
    changes,
    reason,
  });

  revalidatePath("/appointments");
  revalidatePath(back);
  revalidatePath("/dashboard");
  await flash(`Appointment moved to ${fmtDateTime(at)}.`);
  redirect(withParams(back, { date: isoDate(at) }));
}

/* ── Casualty ─────────────────────────────────────────────────────────────── */

const LEVEL_VALUES = TRIAGE_LEVELS.map((l) => l.value) as readonly string[];

/**
 * Triage at the casualty door. An emergency arrival is an encounter like any
 * other — same payer contract, same forward-only status — with the acuity
 * assessment recorded against it. The board then reads red before amber before
 * green, whoever walked in first.
 */
export async function registerCasualtyArrival(formData: FormData) {
  await authorize(["front_desk", "nurse"]);
  const patientId = id(formData, "patientId");
  const consultantId = id(formData, "consultantId");
  const payerId = id(formData, "payerId");
  const level = field(formData, "level");
  const complaint = field(formData, "complaint");
  const arrivalModeRaw = field(formData, "arrivalMode");

  const back = withParams("/emergency/new", { patientId, consultantId, level, complaint });
  if (!patientId || !consultantId || !payerId) redirect(back);
  if (!LEVEL_VALUES.includes(level) || !complaint) redirect(back);

  const doctor = db.select().from(consultant).where(eq(consultant.id, consultantId)).get();
  if (!doctor) redirect(back);

  const arrivalMode =
    (ARRIVAL_MODES as readonly string[]).find((m) => m === arrivalModeRaw) ?? ARRIVAL_MODES[0];
  const arrivedAt = new Date();
  const user = await getCurrentUser();

  const triageId = db.transaction((tx) => {
    const encounterId = openEncounter(tx, {
      patientId,
      department: doctor.department,
      consultantId,
      payerId,
      startedAt: arrivedAt,
    });

    const row = tx
      .insert(triage)
      .values({
        encounterId,
        level: level as TriageLevel,
        complaint,
        arrivalMode,
        arrivedAt,
        triagedBy: user?.id ?? null,
      })
      .returning({ id: triage.id })
      .get();

    return row.id;
  });

  revalidatePath("/emergency");
  revalidatePath("/opd");
  revalidatePath("/nurse");
  revalidatePath("/doctor");
  revalidatePath("/patients");
  redirect(withParams("/emergency", { arrived: triageId }));
}
