"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import {
  auditLog,
  consultant,
  consultantSpecialty,
  db,
  encounter,
  first,
  labOrder,
  one,
  patient,
  radiologyOrder,
  specialty,
  surgery,
  surgeryEvent,
} from "@/lib/db";
import { isDeadlock } from "@/lib/db/errors";
import { authorize } from "@/lib/auth";
import { inactiveConsultant } from "@/lib/consultant-specialties";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import {
  ANAESTHESIA_MAX,
  CANCELLABLE,
  CANCELLED,
  COMPLETED,
  DECISION_NOTES_MAX,
  DEFERRED,
  FIT,
  INVESTIGATIONS,
  INVESTIGATIONS_MAX,
  MAX_DURATION_MINUTES,
  MAX_LINKED_ORDERS,
  MIN_DURATION_MINUTES,
  NOTES_MAX,
  PROCEDURE_MAX,
  REASON_MAX,
  SCHEDULED,
  TENTATIVE,
  UNDER_REVIEW,
  canRecordSurgeryDecision,
  dateValue,
  datetimeLocalValue,
  dayOutOfBounds,
  durationLabel,
  endsAt,
  isSurgeryDecision,
  isTheatre,
  parseDateValue,
  parseDatetimeLocal,
  parseDuration,
  parsePositiveId,
  startOutOfBounds,
  type InvestigationLink,
  type SurgeryDecision,
  type SurgeryEventDetail,
  type SurgeryStatus,
} from "@/lib/surgery";
import { withParams } from "@/app/(app)/appointments/_lib/scheduling";
import { keepSurgeryReason } from "@/app/(app)/surgeries/_lib/draft";
import { isClosedVisit } from "@/lib/visit-closure";

/**
 * Surgery cases and OT scheduling. Doctors plan, send for review, decide,
 * resume a review, schedule, reschedule, complete and cancel; front desk and
 * nurses only read (ACTION_ROLES in @/lib/action-roles).
 *
 * The workflow (owner-approved) is in @/lib/surgery. Every move is a
 * conditional update on the status it expects, with a surgery_event row (from,
 * to, reason, acting user, time) in the same transaction; a reschedule also
 * writes its audit_log row there.
 *
 * Clinical safety: nothing here decides anything clinical. A decision is the
 * doctor's explicit choice and notes, attributed to the signed-in user with a
 * timestamp, and only a user whose role is doctor may record one (the
 * administrator is refused every surgery action, D-09).
 *
 * Surgery capability is configuration: planning and scheduling require that
 * the surgeon's specialty is active and performs surgery at that moment,
 * checked inside the transaction under a share lock on the specialty row, so a
 * concurrent change in Masters cannot slip between the check and the write.
 * Cases already planned stay viewable and can still be completed or cancelled
 * whatever the configuration later says.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function field(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

async function readSurgery(surgeryId: number) {
  return await db.select().from(surgery).where(eq(surgery.id, surgeryId)).then(first);
}

/** A case's status and slot as this transaction sees them now. */
async function readSlot(tx: Tx, surgeryId: number) {
  return await tx
    .select({
      status: surgery.status,
      scheduledAt: surgery.scheduledAt,
      theatre: surgery.theatre,
      durationMinutes: surgery.durationMinutes,
    })
    .from(surgery)
    .where(eq(surgery.id, surgeryId))
    .then(first);
}

function revalidateSurgery(surgeryId: number, patientId: number) {
  revalidatePath("/surgeries");
  revalidatePath(`/surgeries/${surgeryId}`);
  revalidatePath(`/patients/${patientId}`);
  revalidatePath("/dashboard");
}

const STALE = "This case changed after you opened it. Reload the page and try again.";
const SLOT_FIELDS = `Choose the start, the theatre and a duration of ${MIN_DURATION_MINUTES} to ${MAX_DURATION_MINUTES} minutes.`;
const BUSY = "Another booking for this theatre, surgeon or patient was saved at the same moment. Try again.";

/** The surgery id posted by a form on /surgeries/[id], or the list when it is missing or malformed. */
async function surgeryIdFrom(formData: FormData): Promise<number> {
  const surgeryId = parsePositiveId(field(formData, "surgeryId"));
  if (!surgeryId) redirect("/surgeries");
  return surgeryId;
}

/* ── Shared steps ────────────────────────────────────────────────────────── */

/**
 * One status move: a conditional update on the status the caller read, and its
 * surgery_event, in the caller's transaction. False when the case had already
 * moved (nothing written).
 */
async function move(
  tx: Tx,
  m: {
    surgeryId: number;
    from: SurgeryStatus;
    to: SurgeryStatus;
    userId: number;
    now: Date;
    set?: Partial<typeof surgery.$inferInsert>;
    /** Further conditions on the row, beyond its status. */
    also?: SQL;
    reason?: string | null;
    detail?: SurgeryEventDetail | null;
  }
): Promise<boolean> {
  const moved = await tx
    .update(surgery)
    .set({ ...m.set, status: m.to, statusAt: m.now })
    .where(and(eq(surgery.id, m.surgeryId), eq(surgery.status, m.from), m.also))
    .returning({ id: surgery.id })
    .then(first);
  if (!moved) return false;
  await tx.insert(surgeryEvent).values({
    surgeryId: m.surgeryId,
    fromStatus: m.from,
    toStatus: m.to,
    reason: m.reason ?? null,
    detail: m.detail ?? null,
    at: m.now,
    byUser: m.userId,
  });
  return true;
}

/**
 * Is this specialty, right now, active and performing surgery? Takes a share
 * lock on its row for the rest of the transaction, so the answer holds until
 * commit (an administrator's change in Masters waits for it).
 */
async function surgeryCapable(tx: Tx, department: string): Promise<boolean> {
  const row = await tx
    .select({ id: specialty.id })
    .from(specialty)
    .where(and(eq(specialty.name, department), eq(specialty.active, true), eq(specialty.performsSurgery, true)))
    .for("share")
    .then(first);
  return !!row;
}

/**
 * The specialty a surgeon operates under for this case, or null when none of
 * theirs can (0020): any specialty the surgeon practises (an active link) that
 * is active and performs surgery. Of those, the first of `prefer` they hold
 * (the visit's specialty, or the case's own), else their primary, else the
 * first in master order. The specialty rows are share-locked until commit, as
 * `surgeryCapable` locks one. A consultant with no specialty links (one whose
 * department matched no specialty when 0020 backfilled) is checked by their
 * department, as before.
 */
async function surgicalSpecialty(tx: Tx, surgeonId: number, department: string, prefer: (string | null | undefined)[]): Promise<string | null> {
  const linked = await tx
    .select({ id: consultantSpecialty.id })
    .from(consultantSpecialty)
    .where(eq(consultantSpecialty.consultantId, surgeonId))
    .limit(1);
  if (linked.length === 0) return (await surgeryCapable(tx, department)) ? department : null;
  const rows = await tx
    .select({ name: specialty.name, isPrimary: consultantSpecialty.isPrimary })
    .from(consultantSpecialty)
    .innerJoin(specialty, eq(specialty.id, consultantSpecialty.specialtyId))
    .where(
      and(
        eq(consultantSpecialty.consultantId, surgeonId),
        eq(consultantSpecialty.active, true),
        eq(specialty.active, true),
        eq(specialty.performsSurgery, true)
      )
    )
    .orderBy(asc(specialty.id))
    .for("share", { of: specialty });
  const names = rows.map((r) => r.name);
  return (
    prefer.find((p): p is string => !!p && names.includes(p)) ??
    rows.find((r) => r.isPrimary)?.name ??
    names[0] ??
    null
  );
}

function notCapableMessage(department: string, verb: string): string {
  return `Not ${verb}. ${department || "This specialty"} is not currently set up to perform surgery. An administrator can turn it on in Masters, Specialties.`;
}

/* ── Theatre and surgeon claims ──────────────────────────────────────────── */

type Clash = { id: number };

/**
 * Take the theatre, the surgeon and the patient for the rest of this
 * transaction, then look for another scheduled case that overlaps
 * [start, start + minutes) in the same theatre, with the same surgeon or for
 * the same patient (one patient is in one theatre at a time, GAP-033). Returns
 * the surgeon's current department (read under the row lock) and the first
 * clash, if any.
 *
 * Postgres runs READ COMMITTED, so a clash check read in one statement says
 * nothing about a booking committed a moment later. All three claims are held
 * until commit: the theatre and the patient by transaction-scoped advisory
 * locks (there is no theatre table to lock a row of, and the patient's own row
 * is the lock the OPD and admission writers take, so it is not reused here),
 * the surgeon by locking their consultant row. A second scheduling for the same
 * theatre, surgeon or patient waits here until the first commits, and its check
 * (a fresh statement) then sees the first booking.
 *
 * Every caller takes exactly one theatre, then one surgeon, then one patient,
 * then (in surgeryCapable) one specialty, always in that order, so two
 * schedulings can never wait on each other in a cycle.
 */
async function claimSlot(
  tx: Tx,
  slot: { theatre: string; surgeonId: number; patientId: number; start: Date; minutes: number; except: number }
): Promise<{ department: string; surgeonName: string; surgeonActive: boolean; clash: Clash | null }> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('surgery.theatre'), hashtext(${slot.theatre}))`);
  const surgeon = await tx
    .select({ id: consultant.id, department: consultant.department, name: consultant.name, active: consultant.active })
    .from(consultant)
    .where(eq(consultant.id, slot.surgeonId))
    .for("update")
    .then(first);
  if (!surgeon) throw new Error(`Surgeon ${slot.surgeonId} not found`);
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('surgery.patient'), ${slot.patientId}::int)`);

  const end = endsAt(slot.start, slot.minutes);
  const clash = await tx
    .select({ id: surgery.id })
    .from(surgery)
    .where(
      and(
        eq(surgery.status, SCHEDULED),
        ne(surgery.id, slot.except),
        or(eq(surgery.theatre, slot.theatre), eq(surgery.surgeonId, slot.surgeonId), eq(surgery.patientId, slot.patientId)),
        sql`${surgery.scheduledAt} < ${end.toISOString()}::timestamptz`,
        sql`${surgery.scheduledAt} + ${surgery.durationMinutes} * interval '1 minute' > ${slot.start.toISOString()}::timestamptz`
      )
    )
    .orderBy(asc(surgery.scheduledAt), asc(surgery.id))
    .limit(1)
    .then(first);
  return { department: surgeon.department, surgeonName: surgeon.name, surgeonActive: surgeon.active, clash: clash ?? null };
}

/**
 * Can this case's surgeon take a new theatre slot for it (schedule,
 * reschedule)? Read under the surgeon's row lock `claimSlot` takes. Refused
 * when the surgeon is inactive (0020), no longer practises the specialty the
 * case is filed under (an active link to it; a consultant with no links, by
 * their department, as `surgicalSpecialty` reads one), or that specialty no
 * longer performs surgery.
 */
async function caseSurgeonRefusal(
  tx: Tx,
  surgeonId: number,
  surgeon: { department: string; surgeonName: string; surgeonActive: boolean },
  caseSpecialty: string,
  verb: string
): Promise<{ incapable: string } | { refused: string } | null> {
  if (!surgeon.surgeonActive) {
    return {
      refused: `Not ${verb}. ${surgeon.surgeonName} is inactive in the Consultants master, so this case cannot take a theatre slot under them.`,
    };
  }
  const links = await tx
    .select({ name: specialty.name, active: consultantSpecialty.active })
    .from(consultantSpecialty)
    .innerJoin(specialty, eq(specialty.id, consultantSpecialty.specialtyId))
    .where(eq(consultantSpecialty.consultantId, surgeonId));
  const practises =
    links.length === 0 ? surgeon.department === caseSpecialty : links.some((l) => l.active && l.name === caseSpecialty);
  if (!practises) {
    return {
      refused: `Not ${verb}. ${surgeon.surgeonName} no longer practises ${caseSpecialty}, the specialty this case is filed under.`,
    };
  }
  if ((await surgicalSpecialty(tx, surgeonId, surgeon.department, [caseSpecialty])) !== caseSpecialty) {
    return { incapable: caseSpecialty };
  }
  return null;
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

/** Back to the case record with the clashing booking named on the page and the typed slot kept. */
function clashUrl(back: string, clash: Clash, form: "schedule" | "reschedule", start: Date, theatre: string, minutes: number) {
  return withParams(back, { clash: clash.id, form, at: datetimeLocalValue(start), theatre, minutes });
}

/* ── Plan ────────────────────────────────────────────────────────────────── */

/**
 * Record a tentative case for a patient: the procedure and the surgeon, with
 * optional anaesthesia (free text), notes, the visit or admission it belongs
 * to, a tentative date and a preferred theatre. Nothing is reserved. The
 * surgeon's specialty must perform surgery now; its name is kept on the case.
 * The same plan form sent twice files one case (@/lib/submission).
 */
export async function planSurgery(formData: FormData) {
  const user = await authorize(["doctor"], "planSurgery");
  const patientId = parsePositiveId(field(formData, "patientId"));
  if (!patientId) redirect("/surgeries/new");
  const back = withParams("/surgeries/new", { patientId });
  const sent = submissionOf(formData, "planSurgery", user.id);

  const surgeonId = parsePositiveId(field(formData, "surgeonId"));
  const rawEncounter = field(formData, "encounterId");
  const encounterId = rawEncounter ? parsePositiveId(rawEncounter) : null;
  const procedureName = field(formData, "procedureName");
  const anaesthesia = field(formData, "anaesthesia");
  const notes = field(formData, "notes");
  const rawTentative = field(formData, "tentativeDate");
  const preferredTheatre = field(formData, "preferredTheatre");

  if (!procedureName || !surgeonId) {
    await flash("Not planned. Enter the procedure and choose the surgeon.", "error");
    redirect(back);
  }
  if (procedureName.length > PROCEDURE_MAX || anaesthesia.length > ANAESTHESIA_MAX || notes.length > NOTES_MAX) {
    await flash(
      `Not planned. Keep the procedure under ${PROCEDURE_MAX} characters, the anaesthesia under ${ANAESTHESIA_MAX} and the notes under ${NOTES_MAX}.`,
      "error"
    );
    redirect(back);
  }
  if (rawEncounter && !encounterId) {
    await flash("Not planned. Choose one of the patient's visits, or none.", "error");
    redirect(back);
  }
  if (preferredTheatre && !isTheatre(preferredTheatre)) {
    await flash("Not planned. Choose the preferred theatre from the list, or no preference.", "error");
    redirect(back);
  }
  const now = new Date();
  let tentativeDate: Date | null = null;
  if (rawTentative) {
    tentativeDate = parseDateValue(rawTentative);
    if (!tentativeDate) {
      await flash("Not planned. Enter the tentative date as a calendar date, or leave it blank.", "error");
      redirect(back);
    }
    const outOfBounds = dayOutOfBounds(tentativeDate, "tentative date", now);
    if (outOfBounds) {
      await flash(`Not planned. ${outOfBounds}`, "error");
      redirect(back);
    }
  }

  const person = await db.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).then(first);
  if (!person) redirect("/surgeries/new");
  const surgeon = await db
    .select({ id: consultant.id, name: consultant.name, department: consultant.department })
    .from(consultant)
    .where(eq(consultant.id, surgeonId))
    .then(first);
  if (!surgeon) {
    await flash("Not planned. Choose the surgeon from the list.", "error");
    redirect(back);
  }
  const outcome = await sentOnce("/surgeries", () => guarded(() =>
    db.transaction(async (tx): Promise<{ id: number } | { incapable: string } | { refused: string }> => {
      // The visit it belongs to, read under the row lock closeVisit takes, so a
      // visit closed a moment ago is seen, and one being closed waits for this
      // case to be filed (and then finds it recorded on the visit).
      let visitDepartment: string | null = null;
      if (encounterId) {
        const visit = await tx
          .select({ patientId: encounter.patientId, status: encounter.status, department: encounter.department })
          .from(encounter)
          .where(eq(encounter.id, encounterId))
          .for("update")
          .then(first);
        if (visit?.patientId !== patientId) {
          return { refused: "Not planned. That visit is not this patient's. Choose one of their own visits, or none." };
        }
        if (isClosedVisit(visit.status)) {
          return { refused: "Not planned. That visit was closed without a consultation. Choose another visit, or none." };
        }
        visitDepartment = visit.department;
      }
      // The surgeon's specialty as of now, under a share lock: an administrator
      // moving them to another specialty waits until this case is filed, so the
      // capability check and the snapshot both use the same, current value.
      // Consultant, then specialty: the order claimSlot takes them in.
      const current = await tx
        .select({ department: consultant.department, active: consultant.active })
        .from(consultant)
        .where(eq(consultant.id, surgeonId))
        .for("share")
        .then(first);
      // An inactive consultant is not chosen for a new surgery (0020), read
      // under the same share lock, so one being made inactive waits or is seen.
      if (current && !current.active) return { refused: `Not planned. ${inactiveConsultant(surgeon.name)}` };
      // Any of the surgeon's specialties that performs surgery (0020), the
      // visit's own first; the case is filed under it.
      const capable = current ? await surgicalSpecialty(tx, surgeonId, current.department, [visitDepartment]) : null;
      if (!capable) return { incapable: current?.department ?? surgeon.department };
      const department = capable;
      await claimSubmission(tx, sent);
      const row = await tx
        .insert(surgery)
        .values({
          patientId,
          encounterId,
          procedureName,
          surgeonId,
          specialty: department,
          tentativeDate,
          preferredTheatre: preferredTheatre || null,
          anaesthesia: anaesthesia || null,
          notes: notes || null,
          status: TENTATIVE,
          createdBy: user.id,
          createdAt: now,
          statusAt: now,
        })
        .returning({ id: surgery.id })
        .then(one);
      await tx
        .insert(surgeryEvent)
        .values({ surgeryId: row.id, fromStatus: null, toStatus: TENTATIVE, at: now, byUser: user.id });
      return { id: row.id };
    })
  ));

  if (outcome === "busy") {
    await flash("Not planned. The surgeon's record was changed at the same moment. Try again.", "error");
    redirect(back);
  }
  if ("refused" in outcome) {
    await flash(outcome.refused, "error");
    redirect(back);
  }
  if ("incapable" in outcome) {
    await flash(notCapableMessage(outcome.incapable, "planned"), "error");
    redirect(back);
  }
  const created = outcome.id;
  revalidateSurgery(created, patientId);
  await flash("Surgery planned as tentative. Send it for review when the work-up is ready.");
  redirect(`/surgeries/${created}`);
}

/* ── Review ──────────────────────────────────────────────────────────────── */

/** tentative → under_review. */
export async function sendSurgeryForReview(formData: FormData) {
  const user = await authorize(["doctor"], "sendSurgeryForReview");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== TENTATIVE) {
    await flash("This case is no longer tentative.", "info");
    redirect(back);
  }
  const now = new Date();
  const done = await db.transaction((tx) =>
    move(tx, { surgeryId, from: TENTATIVE, to: UNDER_REVIEW, userId: user.id, now })
  );
  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash("Sent for review. A doctor records the decision on this case.");
  redirect(back);
}

/** deferred or investigations → under_review: the clinician takes the case up again. */
export async function resumeSurgeryReview(formData: FormData) {
  const user = await authorize(["doctor"], "resumeSurgeryReview");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  const from = row.status as SurgeryStatus;
  if (from !== DEFERRED && from !== INVESTIGATIONS) {
    await flash("Only a deferred case, or one waiting on investigations, can return to review.", "info");
    redirect(back);
  }
  const now = new Date();
  const done = await db.transaction((tx) => move(tx, { surgeryId, from, to: UNDER_REVIEW, userId: user.id, now }));
  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash("Review resumed. Record the decision when it is made.");
  redirect(back);
}

const DECISION_DONE: Record<SurgeryDecision, string> = {
  fit: "Recorded: fit for surgery. The case is ready to schedule.",
  not_fit: "Recorded: not fit for surgery. This case is closed.",
  deferred: "Recorded: deferred.",
  investigations: "Recorded: additional investigations needed. Resume the review when they are available.",
};

/**
 * under_review → fit | not_fit | deferred | investigations: the doctor's
 * decision, with required notes. A deferral needs the review-on day; an
 * investigations request needs what is required, and may link the patient's
 * existing lab or radiology orders. Recorded only by a user whose role is
 * doctor, as the signed-in user, now.
 */
export async function recordSurgeryDecision(formData: FormData) {
  const user = await authorize(["doctor"], "recordSurgeryDecision");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;
  // A fitness decision is a clinician's alone (owner decision): the role
  // itself must be doctor (authorize() refuses the administrator, D-09).
  if (!canRecordSurgeryDecision(user.role)) {
    await flash("Not recorded. Only a doctor can record a fitness decision for surgery.", "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== UNDER_REVIEW) {
    await flash("This case is not under review, so no decision can be recorded on it now.", "info");
    redirect(back);
  }

  const decision = field(formData, "decision");
  const notes = field(formData, "decisionNotes");
  if (!isSurgeryDecision(decision)) {
    await flash("Not recorded. Choose the decision: fit, not fit, deferred, or additional investigations.", "error");
    redirect(back);
  }
  if (!notes || notes.length > DECISION_NOTES_MAX) {
    await flash(`Not recorded. Write the decision notes, in under ${DECISION_NOTES_MAX} characters.`, "error");
    redirect(back);
  }

  const now = new Date();
  let reviewOn: Date | null = null;
  if (decision === DEFERRED) {
    reviewOn = parseDateValue(field(formData, "reviewOn"));
    if (!reviewOn) {
      await flash("Not recorded. A deferral needs the date the case is to be reviewed again.", "error");
      redirect(back);
    }
    const outOfBounds = dayOutOfBounds(reviewOn, "review-on date", now);
    if (outOfBounds) {
      await flash(`Not recorded. ${outOfBounds}`, "error");
      redirect(back);
    }
  }

  let investigationsRequired: string | null = null;
  let orders: InvestigationLink[] = [];
  if (decision === INVESTIGATIONS) {
    investigationsRequired = field(formData, "investigationsRequired");
    if (!investigationsRequired || investigationsRequired.length > INVESTIGATIONS_MAX) {
      await flash(
        `Not recorded. List the additional investigations required, in under ${INVESTIGATIONS_MAX} characters.`,
        "error"
      );
      redirect(back);
    }
    const ids = (key: string) => formData.getAll(key).map((v) => parsePositiveId(String(v)));
    const labIds = ids("labOrderIds");
    const radIds = ids("radiologyOrderIds");
    if (labIds.includes(null) || radIds.includes(null)) {
      await flash("Not recorded. Link orders from the list only.", "error");
      redirect(back);
    }
    const lab = [...new Set(labIds as number[])];
    const rad = [...new Set(radIds as number[])];
    if (lab.length + rad.length > MAX_LINKED_ORDERS) {
      await flash(`Not recorded. Link at most ${MAX_LINKED_ORDERS} existing orders.`, "error");
      redirect(back);
    }
    // Only this patient's own orders can be linked.
    const [ownLab, ownRad] = await Promise.all([
      lab.length
        ? db
            .select({ id: labOrder.id })
            .from(labOrder)
            .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
            .where(and(inArray(labOrder.id, lab), eq(encounter.patientId, row.patientId)))
        : Promise.resolve([]),
      rad.length
        ? db
            .select({ id: radiologyOrder.id })
            .from(radiologyOrder)
            .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
            .where(and(inArray(radiologyOrder.id, rad), eq(encounter.patientId, row.patientId)))
        : Promise.resolve([]),
    ]);
    if (ownLab.length !== lab.length || ownRad.length !== rad.length) {
      await flash("Not recorded. A linked order is not this patient's. Link orders from the list only.", "error");
      redirect(back);
    }
    orders = [
      ...lab.map((orderId) => ({ kind: "lab" as const, orderId })),
      ...rad.map((orderId) => ({ kind: "radiology" as const, orderId })),
    ];
  }

  const detail: SurgeryEventDetail = { decision };
  if (reviewOn) detail.reviewOn = dateValue(reviewOn);
  if (investigationsRequired) detail.investigationsRequired = investigationsRequired;
  if (orders.length) detail.orders = orders;

  const done = await db.transaction((tx) =>
    move(tx, {
      surgeryId,
      from: UNDER_REVIEW,
      to: decision,
      userId: user.id,
      now,
      // The latest decision replaces the previous one on the case; the
      // previous one stays on its own surgery_event.
      set: {
        decision,
        decisionNotes: notes,
        decisionBy: user.id,
        decisionAt: now,
        reviewOn,
        investigationsRequired,
        investigationOrders: orders,
      },
      reason: notes,
      detail,
    })
  );
  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash(decision === DEFERRED && reviewOn ? `Recorded: deferred. Review on ${fmtDate(reviewOn)}.` : DECISION_DONE[decision]);
  redirect(back);
}

/* ── Schedule ────────────────────────────────────────────────────────────── */

/**
 * fit → scheduled: a start, a theatre and an expected duration, free of
 * clashes (the theatre, the surgeon and the patient, see claimSlot), with the
 * surgeon's specialty still performing surgery. This is the only step that
 * reserves a theatre.
 */
export async function scheduleSurgery(formData: FormData) {
  const user = await authorize(["doctor"], "scheduleSurgery");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;

  const start = parseDatetimeLocal(field(formData, "scheduledAt"));
  const theatre = field(formData, "theatre");
  const minutes = parseDuration(field(formData, "durationMinutes"));
  if (!start || !isTheatre(theatre) || !minutes) {
    await flash(`Not scheduled. ${SLOT_FIELDS}`, "error");
    redirect(back);
  }
  const now = new Date();
  const outOfBounds = startOutOfBounds(start, now);
  if (outOfBounds) {
    await flash(`Not scheduled. ${outOfBounds}`, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== FIT) {
    await flash("Only a case recorded as fit for surgery can be scheduled.", "info");
    redirect(back);
  }

  const outcome = await guarded(() =>
    db.transaction(async (tx) => {
      const claimed = await claimSlot(tx, {
        theatre,
        surgeonId: row.surgeonId,
        patientId: row.patientId,
        start,
        minutes,
        except: surgeryId,
      });
      const { clash } = claimed;
      const refusal = await caseSurgeonRefusal(tx, row.surgeonId, claimed, row.specialty, "scheduled");
      if (refusal) return refusal;
      if (clash) return clash;
      const moved = await move(tx, {
        surgeryId,
        from: FIT,
        to: SCHEDULED,
        userId: user.id,
        now,
        set: { scheduledAt: start, theatre, durationMinutes: minutes },
      });
      return moved ? ("done" as const) : ("stale" as const);
    })
  );

  if (outcome === "busy") {
    await flash(BUSY, "error");
    redirect(back);
  }
  if (typeof outcome === "object") {
    if ("incapable" in outcome) {
      await flash(notCapableMessage(outcome.incapable, "scheduled"), "error");
      redirect(back);
    }
    if ("refused" in outcome) {
      await flash(outcome.refused, "error");
      redirect(back);
    }
    redirect(clashUrl(back, outcome, "schedule", start, theatre, minutes));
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
 * Move a scheduled case to a new start, theatre or duration. The reason is
 * required; the move is written to surgery_event and to the audit trail in the
 * same transaction. A new slot is a new reservation, so the surgeon's specialty
 * must still perform surgery. Conditional on the slot still being exactly as
 * read, so a concurrent change is refused rather than overwritten, and the
 * audit's "from" is true. The same reschedule sent twice at once moves the case
 * once; the second is told it is already in that slot.
 */
export async function rescheduleSurgery(formData: FormData) {
  const user = await authorize(["doctor"], "rescheduleSurgery");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;

  const start = parseDatetimeLocal(field(formData, "scheduledAt"));
  const theatre = field(formData, "theatre");
  const minutes = parseDuration(field(formData, "durationMinutes"));
  const reason = field(formData, "reason");
  if (!start || !isTheatre(theatre) || !minutes) {
    await flash(`Not rescheduled. ${SLOT_FIELDS}`, "error");
    redirect(back);
  }
  if (!reason || reason.length > REASON_MAX) {
    await flash(`Not rescheduled. Give the reason for rescheduling, in under ${REASON_MAX} characters.`, "error");
    redirect(back);
  }
  const now = new Date();
  const outOfBounds = startOutOfBounds(start, now);
  if (outOfBounds) {
    await flash(`Not rescheduled. ${outOfBounds}`, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== SCHEDULED || !row.scheduledAt || !row.theatre || !row.durationMinutes) {
    await flash("Only a scheduled case can be rescheduled.", "info");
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
      const claimed = await claimSlot(tx, {
        theatre,
        surgeonId: row.surgeonId,
        patientId: row.patientId,
        start,
        minutes,
        except: surgeryId,
      });
      const { clash } = claimed;
      const refusal = await caseSurgeonRefusal(tx, row.surgeonId, claimed, row.specialty, "rescheduled");
      if (refusal) return refusal;
      if (clash) return clash;
      const moved = await move(tx, {
        surgeryId,
        from: SCHEDULED,
        to: SCHEDULED,
        userId: user.id,
        now,
        set: { scheduledAt: start, theatre, durationMinutes: minutes },
        also: and(
          eq(surgery.scheduledAt, was.at),
          eq(surgery.theatre, was.theatre),
          eq(surgery.durationMinutes, was.minutes)
        ),
        reason,
      });
      if (!moved) {
        // Moved by someone else since it was read. Already in exactly this slot
        // (the same reschedule sent twice, NEW-009): nothing more to do.
        const current = await readSlot(tx, surgeryId);
        const same =
          current?.status === SCHEDULED &&
          current.scheduledAt?.getTime() === start.getTime() &&
          current.theatre === theatre &&
          current.durationMinutes === minutes;
        return same ? ("already" as const) : ("stale" as const);
      }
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

  if (outcome === "busy") {
    await flash(BUSY, "error");
    redirect(back);
  }
  if (typeof outcome === "object") {
    if ("incapable" in outcome) {
      await flash(notCapableMessage(outcome.incapable, "rescheduled"), "error");
      redirect(back);
    }
    if ("refused" in outcome) {
      await flash(outcome.refused, "error");
      redirect(back);
    }
    await keepSurgeryReason(surgeryId, reason);
    redirect(clashUrl(back, outcome, "reschedule", start, theatre, minutes));
  }
  revalidateSurgery(surgeryId, row.patientId);
  if (outcome === "stale") {
    await flash(STALE, "error");
    redirect(back);
  }
  await keepSurgeryReason(surgeryId, "");
  if (outcome === "already") {
    await flash(`Already rescheduled to that slot: ${fmtDateTime(start)} in ${theatre}. Nothing more was changed.`, "info");
    redirect(back);
  }
  await flash(`Surgery moved to ${fmtDateTime(start)} in ${theatre}.`);
  redirect(back);
}

/* ── Close ───────────────────────────────────────────────────────────────── */

/**
 * scheduled → completed, the doctor's record that the operation took place.
 * Refused before the scheduled start: a surgery cannot have happened before it
 * began. The condition is repeated in the update, so a reschedule to a later
 * time landing at the same moment cannot be overtaken. No capability check: a
 * case already scheduled can always be closed.
 */
export async function completeSurgery(formData: FormData) {
  const user = await authorize(["doctor"], "completeSurgery");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  if (row.status !== SCHEDULED || !row.scheduledAt) {
    await flash("Only a scheduled case can be recorded as completed.", "info");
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

  const done = await db.transaction((tx) =>
    move(tx, { surgeryId, from: SCHEDULED, to: COMPLETED, userId: user.id, now, also: lte(surgery.scheduledAt, now) })
  );
  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash("Surgery recorded as completed.");
  redirect(back);
}

/**
 * Any state that is not final → cancelled, with a required reason. A scheduled
 * case's theatre and surgeon are free at that time again. Final: the surgery is
 * planned again as a new case if it is still needed. No capability check.
 */
export async function cancelSurgery(formData: FormData) {
  const user = await authorize(["doctor"], "cancelSurgery");
  const surgeryId = await surgeryIdFrom(formData);
  const back = `/surgeries/${surgeryId}`;
  const reason = field(formData, "reason");
  if (!reason || reason.length > REASON_MAX) {
    await flash(`Not cancelled. Give the reason for cancelling, in under ${REASON_MAX} characters.`, "error");
    redirect(back);
  }

  const row = await readSurgery(surgeryId);
  if (!row) redirect("/surgeries");
  const from = row.status as SurgeryStatus;
  if (!CANCELLABLE.includes(from)) {
    await flash("This case is already closed.", "info");
    redirect(back);
  }

  const now = new Date();
  const done = await db.transaction((tx) =>
    move(tx, { surgeryId, from, to: CANCELLED, userId: user.id, now, set: { statusReason: reason }, reason })
  );
  revalidateSurgery(surgeryId, row.patientId);
  if (!done) {
    await flash(STALE, "error");
    redirect(back);
  }
  await flash(
    from === SCHEDULED && row.theatre ? `Surgery cancelled. ${row.theatre} is free at that time again.` : "Surgery cancelled."
  );
  redirect(back);
}
