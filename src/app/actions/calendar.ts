"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { auditLog, calendarEvent, consultant, db, first, leaveRequest, one } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import type { Change } from "@/lib/audit";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { isoDate, withParams } from "@/lib/scheduling";
import {
  CALENDAR_EVENT_LABEL,
  canManageCalendarOf,
  eventTimeLabel,
  readCancelReason,
  readEventInput,
  type EventValue,
} from "@/lib/calendar";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/**
 * The doctors' Calendar (hospital feedback step 2, owner approval 17 Nov
 * 2026): add, correct and cancel a NON-patient event (a meeting, a surgery
 * block, leave, ward rounds) on one doctor's calendar.
 *
 * Who: `authorize(["doctor"])` first, which the administrator passes too
 * (calendar events are not clinical records, so none of these is in
 * ADMIN_REFUSED). Then the event's owner is checked on the server under the
 * row's lock, never left to the screen: a doctor writes only on their own
 * calendar (their login's consultant), the administrator on anyone's
 * (`canManageCalendarOf` in @/lib/calendar). The front desk reads calendars
 * and is refused every one of these by authorize.
 *
 * Forward-only: an event is never deleted. It is cancelled with a reason, and
 * a correction (title, type, times, location, notes) changes the row in place
 * with an audit_log row naming each field's old and new value. Every create,
 * correction and cancellation writes its audit_log row (entity
 * "calendar_event", no patient) in the same transaction as the change, as the
 * record corrections do; security_event is for sign-ins, users and masters.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

function id(fd: FormData, key: string): number {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : 0;
}

/** The form's fields, as @/lib/calendar reads them. */
function inputOf(fd: FormData) {
  return {
    type: str(fd, "type"),
    title: str(fd, "title"),
    date: str(fd, "date"),
    start: str(fd, "start"),
    end: str(fd, "end"),
    allDay: str(fd, "allDay") === "1",
    endDate: str(fd, "endDate"),
    location: str(fd, "location"),
    notes: str(fd, "notes"),
  };
}

/** What a form sent back after a refusal keeps: the choices and the title, never the notes. */
function carried(fd: FormData) {
  const i = inputOf(fd);
  return {
    type: i.type,
    title: i.title,
    date: i.date,
    start: i.start,
    end: i.end,
    allDay: i.allDay ? 1 : undefined,
    endDate: i.endDate,
    location: i.location,
  };
}

/** One event as the audit trail reads it, field by field. */
function described(v: Pick<EventValue, "type" | "title" | "startsAt" | "endsAt" | "allDay" | "location" | "notes">) {
  return {
    Type: CALENDAR_EVENT_LABEL[v.type as keyof typeof CALENDAR_EVENT_LABEL] ?? v.type,
    Title: v.title,
    When: eventTimeLabel(v),
    Starts: fmtDateTime(v.startsAt),
    Ends: fmtDateTime(v.endsAt),
    Location: v.location ?? null,
    Notes: v.notes ?? null,
  } as Record<string, string | null>;
}

function changesBetween(before: Record<string, string | null>, after: Record<string, string | null>): Change[] {
  return Object.keys(after)
    .filter((k) => k !== "When" && (before[k] ?? null) !== (after[k] ?? null))
    .map((k) => ({ field: k, from: before[k] ?? null, to: after[k] ?? null }));
}

function refreshCalendar(eventId?: number) {
  revalidatePath("/calendar");
  if (eventId) revalidatePath(`/calendar/${eventId}`);
  revalidatePath("/doctor/dashboard");
  revalidatePath("/opd");
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A Leave event written by an approved leave request (leave management, step
 * 5d) follows its request: it is cancelled when the leave is cancelled, so it
 * is not corrected or cancelled here on its own (the leave and its balance
 * would disagree with the Calendar). Read under the event's lock.
 */
async function refuseLeaveRequestEvent(tx: Tx, eventId: number): Promise<void> {
  const linked = await tx
    .select({ id: leaveRequest.id })
    .from(leaveRequest)
    .where(and(eq(leaveRequest.calendarEventId, eventId), eq(leaveRequest.status, "approved")))
    .then(first);
  if (linked) {
    throw new Refused(
      `This Leave event comes from approved leave request ${linked.id}. Cancel the leave on My Leave or Staff Leave; the Calendar follows.`
    );
  }
}

/**
 * Add an event to a doctor's calendar. A doctor adds to their own only; the
 * administrator to any active or inactive consultant's. The same rendered form
 * sent twice writes once (its one-time token, @/lib/submission).
 */
export async function createCalendarEvent(fd: FormData) {
  const user = await authorize(["doctor"]);
  const consultantId = id(fd, "consultantId");
  const back = withParams("/calendar/new", { consultantId: consultantId || undefined, ...carried(fd) });

  if (!consultantId || !canManageCalendarOf(user, consultantId)) {
    await flash("You can add events to your own calendar only.", "error");
    redirect("/calendar");
  }
  const doctor = await db
    .select({ id: consultant.id, name: consultant.name })
    .from(consultant)
    .where(eq(consultant.id, consultantId))
    .then(first);
  if (!doctor) redirect("/calendar");

  const read = readEventInput(inputOf(fd));
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(back);
  }
  const v = read.value;
  const sent = submissionOf(fd, "createCalendarEvent", user.id);

  const eventId = await sentOnce("/calendar", () =>
    db.transaction(async (tx) => {
      await claimSubmission(tx, sent);
      const row = await tx
        .insert(calendarEvent)
        .values({
          consultantId,
          title: v.title,
          type: v.type,
          startsAt: v.startsAt,
          endsAt: v.endsAt,
          allDay: v.allDay,
          location: v.location,
          notes: v.notes,
          createdBy: user.id,
          createdAt: new Date(),
        })
        .returning({ id: calendarEvent.id })
        .then(one);
      const after = described(v);
      await tx.insert(auditLog).values({
        at: new Date(),
        userId: user.id,
        entity: "calendar_event",
        entityId: row.id,
        patientId: null,
        action: "created",
        summary: `${after.Type} added to ${doctor.name}'s calendar: ${v.title} (${fmtDate(v.startsAt)}, ${after.When})`,
        changes: [],
        reason: null,
      });
      return row.id;
    })
  );

  refreshCalendar(eventId);
  await flash("Event added to the calendar.");
  redirect(withParams("/calendar", { doctor: consultantId, date: isoDate(v.startsAt) }));
}

/**
 * Correct an event: its type, title, times, location or notes. Only by the
 * doctor whose calendar it is on, or the administrator; never once it is
 * cancelled. The row is locked while it is read and changed, so two
 * corrections at once are applied one after the other, each audited against
 * what the other left.
 */
export async function updateCalendarEvent(fd: FormData) {
  const user = await authorize(["doctor"]);
  const eventId = id(fd, "eventId");
  if (!eventId) redirect("/calendar");
  const back = `/calendar/${eventId}`;

  const read = readEventInput(inputOf(fd));
  if (!read.ok) {
    await flash(read.error, "error");
    redirect(withParams(back, { edit: 1, ...carried(fd) }));
  }
  const v = read.value;
  const sent = submissionOf(fd, "updateCalendarEvent", user.id);

  type Outcome = { kind: "missing" } | { kind: "unchanged" } | { kind: "updated"; date: string };
  let outcome: Outcome;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const before = await tx.select().from(calendarEvent).where(eq(calendarEvent.id, eventId)).for("update").then(first);
        if (!before) return { kind: "missing" };
        if (!canManageCalendarOf(user, before.consultantId)) {
          throw new Refused("You can change events on your own calendar only.");
        }
        if (before.cancelledAt) throw new Refused("This event was cancelled. A cancelled event is not changed; add a new one.");
        await refuseLeaveRequestEvent(tx, eventId);
        const changes = changesBetween(described(before), described(v));
        if (changes.length === 0) return { kind: "unchanged" };
        await claimSubmission(tx, sent);
        await tx
          .update(calendarEvent)
          .set({
            type: v.type,
            title: v.title,
            startsAt: v.startsAt,
            endsAt: v.endsAt,
            allDay: v.allDay,
            location: v.location,
            notes: v.notes,
          })
          .where(and(eq(calendarEvent.id, eventId), isNull(calendarEvent.cancelledAt)));
        await tx.insert(auditLog).values({
          at: new Date(),
          userId: user.id,
          entity: "calendar_event",
          entityId: eventId,
          patientId: null,
          action: "updated",
          summary: `Calendar event changed: ${v.title}`,
          changes,
          reason: null,
        });
        return { kind: "updated", date: isoDate(v.startsAt) };
      })
    );
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    await flash(e.message, "error");
    redirect(back);
  }

  if (outcome.kind === "missing") redirect("/calendar");
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the event already reads like that.", "info");
    redirect(back);
  }
  refreshCalendar(eventId);
  await flash("Event changed. The change is on the event's history.");
  redirect(back);
}

/**
 * Cancel an event, with a reason. Never deleted: it stays on the calendar's
 * record, struck through, with who cancelled it, when and why. Only by the
 * doctor whose calendar it is on, or the administrator; once.
 */
export async function cancelCalendarEvent(fd: FormData) {
  const user = await authorize(["doctor"]);
  const eventId = id(fd, "eventId");
  if (!eventId) redirect("/calendar");
  const back = `/calendar/${eventId}`;

  const reason = readCancelReason(str(fd, "cancelReason"));
  if (!reason.ok) {
    await flash(reason.error, "error");
    redirect(back);
  }

  type Outcome = { kind: "missing" } | { kind: "already" } | { kind: "cancelled"; consultantId: number; date: string };
  let outcome: Outcome;
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
      const before = await tx.select().from(calendarEvent).where(eq(calendarEvent.id, eventId)).for("update").then(first);
      if (!before) return { kind: "missing" };
      if (!canManageCalendarOf(user, before.consultantId)) {
        throw new Refused("You can cancel events on your own calendar only.");
      }
      if (before.cancelledAt) return { kind: "already" };
      await refuseLeaveRequestEvent(tx, eventId);
      const now = new Date();
      await tx
        .update(calendarEvent)
        .set({ cancelledAt: now, cancelledBy: user.id, cancelReason: reason.reason })
        .where(and(eq(calendarEvent.id, eventId), isNull(calendarEvent.cancelledAt)));
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "calendar_event",
        entityId: eventId,
        patientId: null,
        action: "cancelled",
        summary: `Calendar event cancelled: ${before.title}, ${eventTimeLabel(before)}${before.allDay ? "" : ` (${fmtDateTime(before.startsAt)})`}`,
        changes: [{ field: "Status", from: "Scheduled", to: "Cancelled" }],
        reason: reason.reason,
      });
      return { kind: "cancelled", consultantId: before.consultantId, date: isoDate(before.startsAt) };
    });
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    await flash(e.message, "error");
    redirect(back);
  }

  if (outcome.kind === "missing") redirect("/calendar");
  if (outcome.kind === "already") {
    await flash("Already recorded: this event was cancelled already.", "info");
    redirect(back);
  }
  refreshCalendar(eventId);
  await flash("Event cancelled. It stays on the calendar's record with the reason.");
  redirect(withParams("/calendar", { doctor: outcome.consultantId, date: outcome.date }));
}
