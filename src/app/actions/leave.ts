"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { appUser, auditLog, calendarEvent, db, first, leaveBalance, leaveRequest, leaveType, one, staff, type AppUser } from "@/lib/db";
import { authorize, landingFor } from "@/lib/auth";
import type { Role } from "@/lib/access";
import { flash } from "@/lib/flash";
import { diffFields, type Change } from "@/lib/audit";
import { isUniqueViolation } from "@/lib/db/errors";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { recordActionRefused } from "@/lib/security-log";
import { hasModule } from "@/lib/modules";
import { addDays, isoDate, withParams } from "@/lib/scheduling";
import { parseDay } from "@/lib/calendar";
import { leaveById, pendingDays, staffOfLogin } from "@/lib/leave-data";
import {
  HOLDING_STATUSES,
  LEAVE_DAYS_MAX,
  LEAVE_STATUS_LABEL,
  LEAVE_TEXT_MAX,
  beyondBalance,
  cancelRefusal,
  daysInText,
  fmtBalance,
  fmtDays,
  fmtLeaveDates,
  isRetrospective,
  mayCancel,
  mayDecide,
  readDays,
  readLeaveInput,
  routeOf,
  routeSentence,
  type LeaveStatus,
} from "@/lib/leave";

/**
 * Leave management (hospital feedback step 5d, owner approval 18 Nov 2026,
 * step 5 design note section 4).
 *
 * Who:
 *  - saveLeaveType: the administrator (a Masters list).
 *  - applyLeave: any login with an active staff record, for itself; the
 *    administrator or a login granted Leave also for a staff member without
 *    a login.
 *  - decideLeave: the reporting manager's login (the staff record's
 *    reports_to, while that person works here and their login is enabled),
 *    otherwise the administrator; the administrator and a Leave-granted login
 *    may decide any. Never the staff member's own login.
 *  - cancelLeave: the staff member, the administrator or a Leave-granted
 *    login; while pending, or once approved before its first day.
 *  - setLeaveBalance: the administrator or a Leave-granted login.
 * A module is not a role, so the role check of every action but the first
 * names every role, and the action then checks the staff record, the
 * reporting line or hasModule("leave") on the server, under the row locks.
 *
 * Nothing is deleted: a request is rejected or cancelled with a reason. Each
 * write locks what it changes (the staff record, which serialises one
 * person's applications, approvals and balance changes; then the request;
 * then the balance), claims the form's one-time token, writes, and writes its
 * audit_log row (entities "leave_type", "leave_balance", "leave_request"; no
 * patient) in the same transaction. A decision or a cancellation guards its
 * UPDATE on the status it expects and checks that one row changed.
 *
 * A doctor's approved leave (the staff record's login is a doctor with a
 * consultant) is also a Leave event on their Calendar, written in the
 * approval's transaction and cancelled, with the reason, in the
 * cancellation's: the OPD screens' "On leave today" reads it.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Every role: the role check of an action that then checks the staff record or the Leave module. */
const EVERY_ROLE: Role[] = ["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"];

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** A positive integer id from the form, or null. */
function idOf(fd: FormData, key: string): number | null {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 && n <= 2_147_483_647 ? n : null;
}

/** Thrown inside a transaction to roll it back with a refusal to show. */
class Refused extends Error {}

const MY_LEAVE = "/leave";
const STAFF_LEAVE = "/staff-leave";
const BALANCES = "/staff-leave/balances";
const TYPES = "/masters/leave-types";
const requestPath = (id: number) => `/leave/${id}`;

/** Run `work`; a Refused becomes the message on `back`. */
async function refusing<T>(back: string, work: () => Promise<T>): Promise<T> {
  try {
    return await sentOnce(back, work);
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    throw e;
  }
}

async function audit(
  tx: Tx,
  userId: number,
  e: {
    entity: "leave_type" | "leave_balance" | "leave_request" | "calendar_event";
    entityId: number;
    action: "created" | "updated" | "applied" | "approved" | "rejected" | "cancelled" | "adjusted";
    summary: string;
    changes?: Change[];
    reason?: string | null;
  }
) {
  await tx.insert(auditLog).values({
    at: new Date(),
    userId,
    entity: e.entity,
    entityId: e.entityId,
    patientId: null,
    action: e.action,
    summary: e.summary,
    changes: e.changes ?? [],
    reason: e.reason ?? null,
  });
}

/**
 * The Leave module, for what is done on someone else's behalf. Refused like
 * a role check: a security event naming the action, an error toast, and back
 * to the login's landing.
 */
async function requireLeave(me: AppUser, action: string): Promise<void> {
  if (await hasModule(me, "leave")) return;
  await recordActionRefused(me, ["admin"], action);
  await flash("Leave approvals is not among your modules. Ask the administrator to grant it on Module Access.", "error");
  redirect(landingFor(me.role));
}

/** The staff record, locked for this transaction (one person's leave is written one change at a time). */
async function lockStaff(tx: Tx, id: number) {
  const row = await tx.select().from(staff).where(eq(staff.id, id)).for("update").then(first);
  if (!row) throw new Refused("That staff record is not on file.");
  return row;
}

/** Who decides this staff member's leave now, read in the transaction. */
async function routeIn(tx: Tx, reportsTo: number | null) {
  if (reportsTo === null) return routeOf(null);
  const m = await tx
    .select({ id: staff.id, name: staff.name, status: staff.status, userId: staff.userId, userActive: appUser.active })
    .from(staff)
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .where(eq(staff.id, reportsTo))
    .then(first);
  return routeOf(m ? { staffId: m.id, name: m.name, status: m.status, userId: m.userId, userActive: m.userActive } : null);
}

/** The balance row of a staff member's type and year, locked; undefined while none is opened. */
async function lockBalance(tx: Tx, staffId: number, leaveTypeId: number, year: number) {
  return await tx
    .select()
    .from(leaveBalance)
    .where(and(eq(leaveBalance.staffId, staffId), eq(leaveBalance.leaveTypeId, leaveTypeId), eq(leaveBalance.year, year)))
    .for("update")
    .then(first);
}

function refreshLeave(requestId?: number, calendar = false) {
  revalidatePath(MY_LEAVE);
  revalidatePath("/leave/approvals");
  revalidatePath("/leave/calendar");
  revalidatePath(STAFF_LEAVE);
  revalidatePath(BALANCES);
  if (requestId) revalidatePath(requestPath(requestId));
  if (calendar) {
    revalidatePath("/calendar");
    revalidatePath("/doctor/dashboard");
    revalidatePath("/opd");
  }
}

/* ════════════════════════════════════════════════════════════════════════════
 * LEAVE TYPES (Masters)
 * ════════════════════════════════════════════════════════════════════════════ */

const TYPE_LABELS = { name: "Name", kind: "Balance", entitlement: "Annual entitlement", status: "Status" };

/**
 * Add a leave type, or edit one: its name, annual entitlement and whether it
 * is offered (active). Whether it tracks a balance is chosen when it is added
 * and never changes (balances and requests already rest on it). A new
 * entitlement applies to balances opened from then on; a balance already
 * opened is adjusted on Staff Leave, Balances.
 */
export async function saveLeaveType(fd: FormData): Promise<void> {
  const me = await authorize(["admin"], "saveLeaveType");
  const id = idOf(fd, "id");
  const back = id ? `${TYPES}?edit=${id}` : TYPES;
  const name = oneLine(str(fd, "name"));
  const unpaid = str(fd, "kind") === "unpaid";
  const active = str(fd, "active") !== "inactive";
  const entitlementRaw = str(fd, "entitlement");
  if (!name) {
    await flash("Give the leave type a name.", "error");
    redirect(back);
  }
  if (name.length > 60) {
    await flash("Keep the name within 60 characters.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "saveLeaveType", me.id);
  const view = (t: { name: string; tracksBalance: boolean; annualEntitlement: number | null; active: boolean }) => ({
    name: t.name,
    kind: t.tracksBalance ? "Tracks a balance" : "No balance (leave without pay)",
    entitlement: t.tracksBalance && t.annualEntitlement !== null ? fmtDays(t.annualEntitlement) : null,
    status: t.active ? "Active" : "Inactive",
  });

  type Outcome = { kind: "saved" } | { kind: "unchanged" } | { kind: "missing" };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const before = id ? await tx.select().from(leaveType).where(eq(leaveType.id, id)).for("update").then(first) : undefined;
        if (id && !before) return { kind: "missing" };
        const tracksBalance = before ? before.tracksBalance : !unpaid;
        let annualEntitlement: number | null = null;
        if (tracksBalance) {
          const n = readDays(entitlementRaw);
          if (n === null) throw new Refused(`Give the annual entitlement in whole or half days, from 0 to ${LEAVE_DAYS_MAX}.`);
          annualEntitlement = n;
        }
        const clash = await tx
          .select({ id: leaveType.id })
          .from(leaveType)
          .where(sql`lower(${leaveType.name}) = lower(${name})`)
          .then(first);
        if (clash && clash.id !== id) throw new Refused(`There is already a leave type called ${name}.`);
        const after = { name, tracksBalance, annualEntitlement, active };
        if (before) {
          const changes = diffFields(view(before), view(after), TYPE_LABELS);
          if (changes.length === 0) return { kind: "unchanged" };
          await claimSubmission(tx, sent);
          await tx.update(leaveType).set({ name, annualEntitlement, active }).where(eq(leaveType.id, before.id));
          await audit(tx, me.id, { entity: "leave_type", entityId: before.id, action: "updated", summary: `Changed leave type ${before.name}`, changes });
          return { kind: "saved" };
        }
        await claimSubmission(tx, sent);
        const row = await tx.insert(leaveType).values(after).returning({ id: leaveType.id }).then(one);
        await audit(tx, me.id, {
          entity: "leave_type",
          entityId: row.id,
          action: "created",
          summary: `Added leave type ${name}`,
          changes: diffFields({}, view(after), TYPE_LABELS),
        });
        return { kind: "saved" };
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash(`There is already a leave type called ${name}.`, "error");
      redirect(back);
    }
    throw e;
  }

  revalidatePath(TYPES);
  refreshLeave();
  if (outcome.kind === "missing") redirect(TYPES);
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the leave type already reads like that.", "info");
    redirect(TYPES);
  }
  await flash("Leave type saved.");
  redirect(TYPES);
}

/* ════════════════════════════════════════════════════════════════════════════
 * APPLY
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Apply for leave: a type, from and to dates, a half day (a single day only)
 * and a reason. For the login's own staff record; or, by the administrator or
 * a Leave-granted login, for a staff member without a login (`staffId`).
 * Under the staff record's lock: the person still works here; the type is
 * active; no pending or approved leave of theirs overlaps the dates; and a
 * type with a balance has enough left, counting what already awaits approval
 * (beyond it the refusal suggests Leave without pay). Dates before today are
 * allowed and flagged retrospective.
 */
export async function applyLeave(fd: FormData): Promise<void> {
  const me = await authorize(EVERY_ROLE);
  const onBehalfId = idOf(fd, "staffId");
  const mine = await staffOfLogin(me.id);
  const forOther = !!onBehalfId && onBehalfId !== mine?.id;
  const back = forOther ? STAFF_LEAVE : MY_LEAVE;
  if (forOther) await requireLeave(me, "applyLeave");
  if (!forOther && !mine) {
    await flash("Your login has no staff record, so there is no leave to apply for. Ask the administrator to link one on Staff.", "error");
    redirect(MY_LEAVE);
  }
  const staffId = forOther ? onBehalfId : mine!.id;
  const leaveTypeId = idOf(fd, "leaveTypeId");
  const carry = (msg: string) => flash(msg, "error").then(() => redirect(withParams(back, carried(fd))));
  if (!leaveTypeId) await carry("Choose the type of leave.");
  const read = readLeaveInput({ from: str(fd, "from"), to: str(fd, "to"), halfDay: str(fd, "halfDay") === "1", reason: str(fd, "reason") });
  if (!read.ok) await carry(read.error);
  const v = (read as Extract<typeof read, { ok: true }>).value;
  const own = !forOther;
  const today = isoDate(new Date());
  const sent = submissionOf(fd, "applyLeave", me.id);

  const applied = await refusing(withParams(back, carried(fd)), () =>
    db.transaction(async (tx) => {
      const person = await lockStaff(tx, staffId);
      if (person.status !== "active") throw new Refused(`${person.name} has left. No new leave is applied for.`);
      if (forOther && person.userId !== null) {
        throw new Refused(`${person.name} has a login and applies for their own leave on My Leave.`);
      }
      const type = await tx.select().from(leaveType).where(eq(leaveType.id, leaveTypeId!)).then(first);
      if (!type) throw new Refused("Choose the type of leave from the list.");
      if (!type.active) throw new Refused(`${type.name} is no longer offered. Choose another type.`);

      const clash = await tx
        .select({ fromDate: leaveRequest.fromDate, toDate: leaveRequest.toDate, halfDay: leaveRequest.halfDay, status: leaveRequest.status })
        .from(leaveRequest)
        .where(
          and(
            eq(leaveRequest.staffId, person.id),
            inArray(leaveRequest.status, [...HOLDING_STATUSES]),
            lte(leaveRequest.fromDate, v.to),
            gte(leaveRequest.toDate, v.from)
          )
        )
        .then(first);
      if (clash) {
        const which = clash.status === "pending" ? "leave awaiting approval" : "approved leave";
        throw new Refused(
          `Not applied. ${own ? "You already have" : `${person.name} already has`} ${which} on ${fmtLeaveDates(clash.fromDate, clash.toDate, clash.halfDay)}, which overlaps these dates. Cancel it first, or choose other dates.`
        );
      }

      if (type.tracksBalance) {
        const bal = await tx
          .select()
          .from(leaveBalance)
          .where(and(eq(leaveBalance.staffId, person.id), eq(leaveBalance.leaveTypeId, type.id), eq(leaveBalance.year, v.year)))
          .then(first);
        const allotted = bal?.allotted ?? type.annualEntitlement ?? 0;
        const used = bal?.used ?? 0;
        const pending = await pendingDays(tx, person.id, type.id, v.year);
        const left = allotted - used - pending;
        if (v.days > left) throw new Refused(beyondBalance(type.name, v.year, left, pending, v.days, own));
      }

      const retrospective = isRetrospective(v.from, today);
      await claimSubmission(tx, sent);
      const row = await tx
        .insert(leaveRequest)
        .values({
          staffId: person.id,
          leaveTypeId: type.id,
          fromDate: v.from,
          toDate: v.to,
          halfDay: v.halfDay,
          days: v.days,
          reason: v.reason,
          retrospective,
          appliedBy: me.id,
          appliedAt: new Date(),
        })
        .returning({ id: leaveRequest.id })
        .then(one);
      const changes: Change[] = [
        { field: "Type", from: null, to: type.name },
        { field: "Dates", from: null, to: fmtLeaveDates(v.from, v.to, v.halfDay) },
        { field: "Days", from: null, to: fmtDays(v.days) },
      ];
      if (retrospective) changes.push({ field: "Retrospective", from: null, to: "Yes: the leave began before it was applied for" });
      if (forOther) changes.push({ field: "Applied on behalf of", from: null, to: person.name });
      await audit(tx, me.id, {
        entity: "leave_request",
        entityId: row.id,
        action: "applied",
        summary: `${type.name} applied for ${person.name}: ${fmtLeaveDates(v.from, v.to, v.halfDay)} (${fmtDays(v.days)})${retrospective ? ", retrospective" : ""}`,
        changes,
        reason: v.reason,
      });
      return { id: row.id, retrospective };
    })
  );

  refreshLeave(applied.id);
  const r = await leaveById(applied.id);
  const who = r ? ` ${routeSentence(r.route)}` : "";
  await flash(`Leave applied${applied.retrospective ? " (retrospective: it began before today)" : ""}.${who}`);
  redirect(forOther ? STAFF_LEAVE : MY_LEAVE);
}

/** What a refused application carries back to its form: the choices and dates, never the reason. */
function carried(fd: FormData) {
  return {
    staffId: str(fd, "staffId") || undefined,
    leaveTypeId: str(fd, "leaveTypeId") || undefined,
    from: str(fd, "from") || undefined,
    to: str(fd, "to") || undefined,
    halfDay: str(fd, "halfDay") === "1" ? 1 : undefined,
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * DECIDE
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Approve or reject a pending request, with a comment (required to reject).
 * By the reporting manager's login, or the administrator when there is no
 * manager able to decide; the administrator and a Leave-granted login may
 * decide any; never the staff member's own login. Under the request's lock,
 * then the staff record's, then the balance's:
 *
 *  - approving a type with a balance deducts the days, refused when the
 *    balance would go below nought (a balance not yet opened opens at the
 *    type's annual entitlement); Leave without pay deducts nothing;
 *  - approving a doctor's leave (their login is a doctor with a consultant)
 *    writes a Leave event over the dates on their Calendar, linked to the
 *    request, in the same transaction;
 *  - the UPDATE is guarded on status 'pending' and must change one row.
 */
export async function decideLeave(fd: FormData): Promise<void> {
  const me = await authorize(EVERY_ROLE);
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(MY_LEAVE);
  const back = requestPath(requestId);
  const decision = str(fd, "decision");
  const comment = oneLine(str(fd, "comment")) || null;
  if (decision !== "approve" && decision !== "reject") {
    await flash("Choose Approve or Reject.", "error");
    redirect(back);
  }
  if (decision === "reject" && !comment) {
    await flash("Give a comment saying why the leave is rejected. Nothing was changed.", "error");
    redirect(back);
  }
  if (comment && comment.length > LEAVE_TEXT_MAX) {
    await flash(`Keep the comment within ${LEAVE_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const approve = decision === "approve";
  const allLeave = await hasModule(me, "leave");
  const sent = submissionOf(fd, "decideLeave", me.id);

  const result = await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, requestId)).for("update").then(first);
      if (!r) throw new Refused("That leave request is not on record.");
      if (r.status !== "pending") {
        throw new Refused(`This request was ${LEAVE_STATUS_LABEL[r.status as LeaveStatus].toLowerCase()} already. Nothing was changed.`);
      }
      const person = await lockStaff(tx, r.staffId);
      const route = await routeIn(tx, person.reportsTo);
      if (!mayDecide(me, allLeave, { staffUserId: person.userId }, route)) {
        throw new Refused(
          person.userId === me.id
            ? "You cannot decide your own leave. Your reporting manager or the administrator decides it."
            : "Only the reporting manager, the administrator or a login with Leave approvals decides this request."
        );
      }
      const type = await tx.select().from(leaveType).where(eq(leaveType.id, r.leaveTypeId)).then(one);
      const year = Number(r.fromDate.slice(0, 4));
      const changes: Change[] = [{ field: "Status", from: LEAVE_STATUS_LABEL.pending, to: approve ? "Approved" : "Rejected" }];

      // What approval writes, checked before anything is written.
      let balance: { row: Awaited<ReturnType<typeof lockBalance>>; allotted: number; used: number } | null = null;
      let doctor: { consultantId: number } | null = null;
      if (approve) {
        if (person.status !== "active") throw new Refused(`${person.name} has left. Reject the request instead.`);
        if (type.tracksBalance) {
          const row = await lockBalance(tx, person.id, type.id, year);
          const allotted = row?.allotted ?? type.annualEntitlement ?? 0;
          const used = row?.used ?? 0;
          if (used + r.days > allotted) {
            throw new Refused(
              `Not approved. ${person.name} has ${daysInText(Math.max(allotted - used, 0))} of ${type.name} left in ${year}, and this request needs ${daysInText(r.days)}. Reject it so they can apply for the rest as Leave without pay, or adjust the balance on Staff Leave first.`
            );
          }
          balance = { row, allotted, used };
        }
        if (person.userId !== null) {
          const login = await tx.select({ role: appUser.role, consultantId: appUser.consultantId }).from(appUser).where(eq(appUser.id, person.userId)).then(first);
          if (login?.role === "doctor" && login.consultantId !== null) doctor = { consultantId: login.consultantId };
        }
      }

      await claimSubmission(tx, sent);
      const now = new Date();
      let eventId: number | null = null;
      if (balance) {
        const usedAfter = balance.used + r.days;
        if (balance.row) {
          await tx.update(leaveBalance).set({ used: usedAfter }).where(eq(leaveBalance.id, balance.row.id));
        } else {
          await tx.insert(leaveBalance).values({
            staffId: person.id,
            leaveTypeId: type.id,
            year,
            allotted: balance.allotted,
            used: usedAfter,
            updatedBy: me.id,
            updatedAt: now,
          });
        }
        changes.push({
          field: `${type.name} left in ${year}`,
          from: fmtBalance(balance.allotted - balance.used),
          to: fmtBalance(balance.allotted - usedAfter),
        });
      }
      if (doctor) {
        const from = parseDay(r.fromDate);
        const to = parseDay(r.toDate);
        if (!from || !to) throw new Refused("The request's dates could not be read. Nothing was changed.");
        const title = r.halfDay ? `${type.name} (half day)` : type.name;
        const ev = await tx
          .insert(calendarEvent)
          .values({
            consultantId: doctor.consultantId,
            title,
            type: "leave",
            startsAt: from,
            endsAt: addDays(to, 1),
            allDay: true,
            location: null,
            notes: `From leave request ${r.id}, approved by ${me.name}. Cancel the leave on My Leave or Staff Leave, not here.`,
            createdBy: me.id,
            createdAt: now,
          })
          .returning({ id: calendarEvent.id })
          .then(one);
        eventId = ev.id;
        await audit(tx, me.id, {
          entity: "calendar_event",
          entityId: ev.id,
          action: "created",
          summary: `Leave added to ${person.name}'s calendar from leave request ${r.id}: ${title} (${fmtLeaveDates(r.fromDate, r.toDate)})`,
        });
        changes.push({ field: "Calendar", from: null, to: "Leave event added to the doctor's calendar" });
      }

      const done = await tx
        .update(leaveRequest)
        .set({ status: approve ? "approved" : "rejected", decidedBy: me.id, decidedAt: now, decisionComment: comment, calendarEventId: eventId })
        .where(and(eq(leaveRequest.id, r.id), eq(leaveRequest.status, "pending")));
      if (done.rowCount !== 1) throw new Refused("This request was decided already. Nothing was changed.");
      await audit(tx, me.id, {
        entity: "leave_request",
        entityId: r.id,
        action: approve ? "approved" : "rejected",
        summary: `${type.name} for ${person.name} ${approve ? "approved" : "rejected"}: ${fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)} (${fmtDays(r.days)})`,
        changes,
        reason: comment,
      });
      return { name: person.name, calendar: eventId !== null };
    })
  );

  refreshLeave(requestId, result.calendar);
  await flash(
    approve
      ? `Leave approved for ${result.name}.${result.calendar ? " It is on their Calendar as Leave." : ""}`
      : `Leave rejected. ${result.name} sees your comment.`
  );
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * CANCEL
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Cancel a request, with a reason: by the staff member, the administrator or
 * a Leave-granted login; while pending, or once approved before its first
 * day. Cancelling approved leave gives its days back to the balance and
 * cancels its Calendar event (with the reason), in the same transaction.
 * Under the request's lock, then the staff record's, then the balance's and
 * the event's; the UPDATE is guarded on the status read and must change one
 * row.
 */
export async function cancelLeave(fd: FormData): Promise<void> {
  const me = await authorize(EVERY_ROLE);
  const requestId = idOf(fd, "requestId");
  if (!requestId) redirect(MY_LEAVE);
  const back = requestPath(requestId);
  const reason = oneLine(str(fd, "reason"));
  if (!reason) {
    await flash("Say why the leave is cancelled. Nothing was changed.", "error");
    redirect(back);
  }
  if (reason.length > LEAVE_TEXT_MAX) {
    await flash(`Keep the reason within ${LEAVE_TEXT_MAX} characters.`, "error");
    redirect(back);
  }
  const allLeave = await hasModule(me, "leave");
  const today = isoDate(new Date());
  const sent = submissionOf(fd, "cancelLeave", me.id);

  const result = await refusing(back, () =>
    db.transaction(async (tx) => {
      const r = await tx.select().from(leaveRequest).where(eq(leaveRequest.id, requestId)).for("update").then(first);
      if (!r) throw new Refused("That leave request is not on record.");
      const person = await lockStaff(tx, r.staffId);
      if (!mayCancel(me, allLeave, { staffUserId: person.userId })) {
        throw new Refused("Only the staff member, the administrator or a login with Leave approvals cancels this leave.");
      }
      const refusal = cancelRefusal({ status: r.status as LeaveStatus, fromDate: r.fromDate }, today);
      if (refusal) throw new Refused(`${refusal} Nothing was changed.`);
      const type = await tx.select().from(leaveType).where(eq(leaveType.id, r.leaveTypeId)).then(one);
      const year = Number(r.fromDate.slice(0, 4));
      const wasApproved = r.status === "approved";
      const balance = wasApproved && type.tracksBalance ? await lockBalance(tx, person.id, type.id, year) : undefined;
      const event =
        r.calendarEventId !== null
          ? await tx.select().from(calendarEvent).where(eq(calendarEvent.id, r.calendarEventId)).for("update").then(first)
          : undefined;

      await claimSubmission(tx, sent);
      const now = new Date();
      const changes: Change[] = [{ field: "Status", from: LEAVE_STATUS_LABEL[r.status as LeaveStatus], to: "Cancelled" }];
      if (balance) {
        const usedAfter = Math.max(balance.used - r.days, 0);
        await tx.update(leaveBalance).set({ used: usedAfter }).where(eq(leaveBalance.id, balance.id));
        changes.push({
          field: `${type.name} left in ${year}`,
          from: fmtBalance(balance.allotted - balance.used),
          to: fmtBalance(balance.allotted - usedAfter),
        });
      }
      let calendar = false;
      if (event && !event.cancelledAt) {
        await tx
          .update(calendarEvent)
          .set({ cancelledAt: now, cancelledBy: me.id, cancelReason: `Leave cancelled: ${reason}`.slice(0, 300) })
          .where(and(eq(calendarEvent.id, event.id), isNull(calendarEvent.cancelledAt)));
        await audit(tx, me.id, {
          entity: "calendar_event",
          entityId: event.id,
          action: "cancelled",
          summary: `Calendar event cancelled with leave request ${r.id}: ${event.title}, ${fmtLeaveDates(r.fromDate, r.toDate)}`,
          changes: [{ field: "Status", from: "Scheduled", to: "Cancelled" }],
          reason,
        });
        changes.push({ field: "Calendar", from: "Leave event on the doctor's calendar", to: "Cancelled" });
        calendar = true;
      }
      const done = await tx
        .update(leaveRequest)
        .set({ status: "cancelled", cancelledBy: me.id, cancelledAt: now, cancelReason: reason })
        .where(and(eq(leaveRequest.id, r.id), eq(leaveRequest.status, r.status)));
      if (done.rowCount !== 1) throw new Refused("This request changed at the same moment. Nothing was changed; look at it again.");
      await audit(tx, me.id, {
        entity: "leave_request",
        entityId: r.id,
        action: "cancelled",
        summary: `${type.name} for ${person.name} cancelled: ${fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)} (${fmtDays(r.days)})`,
        changes,
        reason,
      });
      return { restored: !!balance, calendar, days: r.days };
    })
  );

  refreshLeave(requestId, result.calendar);
  await flash(
    `Leave cancelled.${result.restored ? ` ${fmtDays(result.days).replace("Half day", "Half a day")} went back to the balance.` : ""}${result.calendar ? " The Calendar's Leave event is cancelled too." : ""}`
  );
  redirect(back);
}

/* ════════════════════════════════════════════════════════════════════════════
 * BALANCES
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * Set a staff member's balance of one type for one year ("set": the days
 * allotted), or adjust it by a number of days ("adjust": added, or taken off
 * when negative), with a reason. The administrator or a Leave-granted login.
 * Under the staff record's lock and the balance's: never below the days
 * already used (approved leave), never above LEAVE_DAYS_MAX, whole or half
 * days. A balance not yet opened opens at the type's entitlement first.
 * Audited with the old and new days allotted and left.
 */
export async function setLeaveBalance(fd: FormData): Promise<void> {
  const me = await authorize(EVERY_ROLE);
  await requireLeave(me, "setLeaveBalance");
  const staffId = idOf(fd, "staffId");
  const leaveTypeId = idOf(fd, "leaveTypeId");
  const year = Number(str(fd, "year"));
  const mode = str(fd, "mode") === "adjust" ? "adjust" : "set";
  const reason = oneLine(str(fd, "reason"));
  const back = withParams(BALANCES, { year: Number.isInteger(year) ? year : undefined, staff: staffId, type: leaveTypeId });
  const fail = async (msg: string) => {
    await flash(msg, "error");
    redirect(back);
  };
  if (!staffId) await fail("Choose the staff member.");
  if (!leaveTypeId) await fail("Choose the type of leave.");
  if (!Number.isInteger(year) || year < 2000 || year > 2100) await fail("Choose the year.");
  const value = readDays(str(fd, "days"), { allowNegative: mode === "adjust" });
  if (value === null || (mode === "adjust" && value === 0)) {
    await fail(
      mode === "adjust"
        ? "Give the days to add (or, with a minus sign, to take off), in whole or half days."
        : `Give the days allotted, in whole or half days, from 0 to ${LEAVE_DAYS_MAX}.`
    );
  }
  if (!reason) await fail("Give the reason for the change. Nothing was changed.");
  if (reason.length > LEAVE_TEXT_MAX) await fail(`Keep the reason within ${LEAVE_TEXT_MAX} characters.`);
  const sent = submissionOf(fd, "setLeaveBalance", me.id);

  type Outcome = { kind: "saved"; name: string; typeName: string; allotted: number; left: number } | { kind: "unchanged" };
  let outcome: Outcome;
  try {
    outcome = await refusing(back, () =>
      db.transaction(async (tx): Promise<Outcome> => {
        const person = await lockStaff(tx, staffId!);
        const type = await tx.select().from(leaveType).where(eq(leaveType.id, leaveTypeId!)).then(first);
        if (!type) throw new Refused("Choose the type of leave from the list.");
        if (!type.tracksBalance) throw new Refused(`${type.name} has no balance. Nothing was changed.`);
        const row = await lockBalance(tx, person.id, type.id, year);
        const before = { allotted: row?.allotted ?? type.annualEntitlement ?? 0, used: row?.used ?? 0 };
        const allotted = mode === "set" ? value! : before.allotted + value!;
        if (allotted < 0) throw new Refused(`That would leave fewer than no days allotted (${fmtBalance(before.allotted)} now). Nothing was changed.`);
        if (allotted > LEAVE_DAYS_MAX) throw new Refused(`A balance holds at most ${LEAVE_DAYS_MAX} days. Nothing was changed.`);
        if (allotted < before.used) {
          throw new Refused(
            `${person.name} has used ${daysInText(before.used)} of ${type.name} in ${year} already (approved leave), so the days allotted cannot go below that. Nothing was changed.`
          );
        }
        if (row && allotted === row.allotted) return { kind: "unchanged" };
        await claimSubmission(tx, sent);
        const now = new Date();
        let balanceId: number;
        if (row) {
          await tx.update(leaveBalance).set({ allotted, updatedBy: me.id, updatedAt: now }).where(eq(leaveBalance.id, row.id));
          balanceId = row.id;
        } else {
          balanceId = (
            await tx
              .insert(leaveBalance)
              .values({ staffId: person.id, leaveTypeId: type.id, year, allotted, used: 0, updatedBy: me.id, updatedAt: now })
              .returning({ id: leaveBalance.id })
              .then(one)
          ).id;
        }
        const changes: Change[] = [
          { field: "Days allotted", from: fmtBalance(before.allotted), to: fmtBalance(allotted) },
          { field: "Days left", from: fmtBalance(before.allotted - before.used), to: fmtBalance(allotted - before.used) },
        ];
        if (!row) changes.unshift({ field: "Balance", from: null, to: `Opened at the ${type.name} entitlement of ${fmtBalance(before.allotted)}` });
        await audit(tx, me.id, {
          entity: "leave_balance",
          entityId: balanceId,
          action: "adjusted",
          summary: `${type.name} ${year} for ${person.name}: ${mode === "set" ? "set to" : value! > 0 ? `${fmtBalance(value!)} added, now` : `${fmtBalance(-value!)} taken off, now`} ${fmtBalance(allotted)} allotted`,
          changes,
          reason,
        });
        return { kind: "saved", name: person.name, typeName: type.name, allotted, left: allotted - before.used };
      })
    );
  } catch (e) {
    if (isUniqueViolation(e)) {
      await flash("This balance was opened by someone else at the same moment. Nothing was changed; look at it again.", "error");
      redirect(back);
    }
    throw e;
  }

  refreshLeave();
  if (outcome.kind === "unchanged") {
    await flash("Nothing was changed: the balance already reads like that.", "info");
    redirect(back);
  }
  await flash(`${outcome.typeName} ${year} for ${outcome.name}: ${fmtBalance(outcome.allotted)} days allotted, ${fmtBalance(outcome.left)} left.`);
  redirect(back);
}
