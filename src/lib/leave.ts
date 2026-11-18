import { isIsoDate } from "@/lib/staff";

/**
 * Leave management (hospital feedback step 5d, owner approval 18 Nov 2026,
 * step 5 design note section 4): the vocabulary and the pure rules, shared by
 * the leave screens and their actions (src/app/actions/leave.ts). No server
 * imports.
 *
 *  - Days are calendar days, from and to inclusive: weekends and holidays are
 *    counted (there is no holiday master). A half day is 0.5, and only on a
 *    single day. A request stays within one calendar year (a balance is per
 *    year).
 *  - A type that tracks a balance (Casual, Sick, Earned) is refused beyond
 *    what is left (allotted minus used, less what is awaiting approval);
 *    Leave without pay has no balance.
 *  - The reporting manager decides: the staff record's `reports_to`, when
 *    that person still works here and has an enabled login. Otherwise the
 *    administrator. The administrator and a login granted Leave may decide
 *    any request. Nobody decides their own.
 *  - Cancelled by the staff member (or the administrator, or a Leave-granted
 *    login) while pending, or once approved before its first day.
 */

export type LeaveStatus = "pending" | "approved" | "rejected" | "cancelled";

export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: "Awaiting approval",
  approved: "Approved",
  rejected: "Rejected",
  cancelled: "Cancelled",
};

export const LEAVE_STATUS_TONE: Record<LeaveStatus, "neutral" | "info" | "warn" | "ok" | "done" | "critical"> = {
  pending: "warn",
  approved: "ok",
  rejected: "critical",
  cancelled: "neutral",
};

/** Pending and approved leave hold the dates: a new request may not overlap them. */
export const HOLDING_STATUSES = ["pending", "approved"] as const;

export function isLeaveStatus(v: string): v is LeaveStatus {
  return v in LEAVE_STATUS_LABEL;
}

/** Free text kept short: a reason or a comment. */
export const LEAVE_TEXT_MAX = 500;
/** The most days a balance or an entitlement holds. */
export const LEAVE_DAYS_MAX = 366;

/* ── Dates ───────────────────────────────────────────────────────────────── */

const DAY_MS = 86_400_000;
const utc = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));

/** The ISO date `n` days after `iso` (before, when negative). */
export function addIsoDays(iso: string, n: number): string {
  return new Date(utc(iso) + n * DAY_MS).toISOString().slice(0, 10);
}

/** The calendar days from `from` to `to`, both counted (1 for the same day). */
export function calendarDays(from: string, to: string): number {
  return Math.round((utc(to) - utc(from)) / DAY_MS) + 1;
}

/** A request's days: 0.5 for a half day, else the calendar days inclusive. */
export function leaveDays(from: string, to: string, halfDay: boolean): number {
  return halfDay ? 0.5 : calendarDays(from, to);
}

/** Do two date ranges (inclusive) share a day? */
export function rangesOverlap(aFrom: string, aTo: string, bFrom: string, bTo: string): boolean {
  return aFrom <= bTo && bFrom <= aTo;
}

/** Applied for dates already begun: the first day is before the day it is applied. */
export function isRetrospective(from: string, today: string): boolean {
  return from < today;
}

/** "1 day", "2.5 days", "Half day". */
export function fmtDays(n: number): string {
  if (n === 0.5) return "Half day";
  const shown = Number.isInteger(n) ? String(n) : n.toFixed(1);
  return `${shown} ${n === 1 ? "day" : "days"}`;
}

/** A balance figure: "12", "4.5". */
export function fmtBalance(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** "18 Nov 2026" from an ISO date. */
export function fmtLeaveDate(iso: string): string {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "20 Nov 2026", "20 to 22 Nov 2026", "30 Nov to 2 Dec 2026", with "(half day)". */
export function fmtLeaveDates(from: string, to: string, halfDay = false): string {
  const half = halfDay ? " (half day)" : "";
  if (from === to) return `${fmtLeaveDate(from)}${half}`;
  const short = (iso: string, withMonth: boolean) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-IN", withMonth ? { day: "numeric", month: "short", timeZone: "UTC" } : { day: "numeric", timeZone: "UTC" });
  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  return `${short(from, !sameMonth)} to ${fmtLeaveDate(to)}${half}`;
}

/* ── Input ───────────────────────────────────────────────────────────────── */

export type LeaveInput = { from: string; to: string; halfDay: boolean; reason: string };
export type LeaveValue = { from: string; to: string; halfDay: boolean; reason: string; days: number; year: number };

/**
 * The application's dates and reason checked: real dates, the last on or
 * after the first, in one calendar year, a half day only on a single day,
 * a reason within LEAVE_TEXT_MAX. The one sentence to correct, or the value.
 */
export function readLeaveInput(input: LeaveInput): { ok: true; value: LeaveValue } | { ok: false; error: string } {
  const from = input.from.trim();
  const to = (input.to.trim() || from).trim();
  const reason = input.reason.replace(/\s+/g, " ").trim();
  if (!isIsoDate(from)) return { ok: false, error: "Choose the first day of leave." };
  if (!isIsoDate(to)) return { ok: false, error: "Choose the last day of leave." };
  if (to < from) return { ok: false, error: "The last day cannot be before the first." };
  if (from.slice(0, 4) !== to.slice(0, 4)) {
    return { ok: false, error: "Leave is counted against each year's balance: apply for the days in each year separately." };
  }
  if (input.halfDay && from !== to) return { ok: false, error: "A half day is a single day: make the first and last day the same." };
  if (!reason) return { ok: false, error: "Give the reason for the leave." };
  if (reason.length > LEAVE_TEXT_MAX) return { ok: false, error: `Keep the reason within ${LEAVE_TEXT_MAX} characters.` };
  return { ok: true, value: { from, to, halfDay: input.halfDay, reason, days: leaveDays(from, to, input.halfDay), year: Number(from.slice(0, 4)) } };
}

/** A number of days typed in a form: whole or half days from 0 to LEAVE_DAYS_MAX, or null. */
export function readDays(raw: string, opts: { allowNegative?: boolean } = {}): number | null {
  const v = raw.replace(/\s+/g, "");
  if (!/^-?\d{1,3}(\.\d)?$/.test(v)) return null;
  const n = Number(v);
  if (!Number.isFinite(n) || Math.round(n * 2) !== n * 2) return null;
  if (!opts.allowNegative && n < 0) return null;
  if (Math.abs(n) > LEAVE_DAYS_MAX) return null;
  return n;
}

/* ── Balances ────────────────────────────────────────────────────────────── */

/** What is left of a balance: allotted less used, less (when given) the days awaiting approval. */
export function daysLeft(b: { allotted: number; used: number }, pending = 0): number {
  return b.allotted - b.used - pending;
}

/** "3 days", "half a day": a number of days inside a sentence. */
export function daysInText(n: number): string {
  return n === 0.5 ? "half a day" : fmtDays(n);
}

/**
 * The refusal of an application beyond the balance, suggesting Leave without
 * pay. `left` is what remains once the days awaiting approval are counted.
 */
export function beyondBalance(typeName: string, year: number, left: number, pending: number, asked: number, own: boolean): string {
  const who = own ? "You have" : "They have";
  const after = pending > 0 ? `, counting ${daysInText(pending)} awaiting approval` : "";
  return `Not applied. ${who} ${daysInText(Math.max(left, 0))} of ${typeName} left in ${year}${after}, and this asks for ${daysInText(asked)}. Apply for what is left, and for the rest as Leave without pay.`;
}

/* ── Who decides ─────────────────────────────────────────────────────────── */

/** The staff record's manager as the routing needs it (null: no manager). */
export type ManagerLink = {
  staffId: number;
  name: string;
  status: "active" | "left";
  userId: number | null;
  userActive: boolean | null;
} | null;

/** Who decides a request: the reporting manager's login, or the administrator (and why). */
export type LeaveRoute = { kind: "manager"; userId: number; name: string } | { kind: "admin"; why: string };

const NO_MANAGER = "No reporting manager is recorded";

/** A reason inside a sentence: "no reporting manager is recorded"; a reason that opens with a name keeps it. */
function whyText(why: string): string {
  return why === NO_MANAGER ? "no reporting manager is recorded" : why;
}

export function routeOf(manager: ManagerLink): LeaveRoute {
  if (!manager) return { kind: "admin", why: NO_MANAGER };
  if (manager.status !== "active") return { kind: "admin", why: `${manager.name}, the reporting manager, has left` };
  if (manager.userId === null) return { kind: "admin", why: `${manager.name}, the reporting manager, has no login` };
  if (manager.userActive === false) return { kind: "admin", why: `${manager.name}'s login is disabled` };
  return { kind: "manager", userId: manager.userId, name: manager.name };
}

/** "Sujatha Kumari (reporting manager)" or "The administrator (no reporting manager is recorded)". */
export function routeLabel(route: LeaveRoute): string {
  return route.kind === "manager" ? `${route.name} (reporting manager)` : `The administrator (${whyText(route.why)})`;
}

/** Who decides, as a sentence: "Sujatha Kumari, the reporting manager, decides it." */
export function routeSentence(route: LeaveRoute): string {
  return route.kind === "manager"
    ? `${route.name}, the reporting manager, decides it.`
    : `The administrator decides it (${whyText(route.why)}).`;
}

/**
 * May this login decide this request? Never the staff member's own login;
 * otherwise the administrator, a login holding Leave, or the routed manager.
 */
export function mayDecide(
  me: { id: number; role: string },
  allLeave: boolean,
  request: { staffUserId: number | null },
  route: LeaveRoute
): boolean {
  if (request.staffUserId === me.id) return false;
  if (me.role === "admin" || allLeave) return true;
  return route.kind === "manager" && route.userId === me.id;
}

/** Why this request can no longer be cancelled, or null when it can. */
export function cancelRefusal(request: { status: LeaveStatus; fromDate: string }, today: string): string | null {
  if (request.status === "pending") return null;
  if (request.status === "approved") {
    return request.fromDate > today ? null : "Approved leave is cancelled only before its first day. This leave has begun.";
  }
  return request.status === "cancelled" ? "This leave was cancelled already." : "A rejected request is closed. Nothing to cancel.";
}

/** May this login cancel this request (leaving aside its state)? The staff member, the administrator, a Leave-granted login. */
export function mayCancel(me: { id: number; role: string }, allLeave: boolean, request: { staffUserId: number | null }): boolean {
  return request.staffUserId === me.id || me.role === "admin" || allLeave;
}

/* ── Team calendar ───────────────────────────────────────────────────────── */

/** "2026-11" from the address, or the month of `today`. */
export function monthOf(raw: string | undefined, today: string): string {
  return raw && /^\d{4}-(0[1-9]|1[0-2])$/.test(raw) && Number(raw.slice(0, 4)) >= 2000 && Number(raw.slice(0, 4)) <= 2100 ? raw : today.slice(0, 7);
}

/** The month before or after "2026-11". */
export function shiftMonth(month: string, by: number): string {
  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7)) - 1 + by;
  const d = new Date(Date.UTC(y, m, 1));
  return d.toISOString().slice(0, 7);
}

/** "November 2026". */
export function monthLabel(month: string): string {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** The first and last day of a month. */
export function monthRange(month: string): { first: string; last: string } {
  const first = `${month}-01`;
  return { first, last: addIsoDays(`${shiftMonth(month, 1)}-01`, -1) };
}

/** The month's weeks, Monday first: each a row of seven ISO dates, days outside the month as null. */
export function monthWeeks(month: string): (string | null)[][] {
  const { first, last } = monthRange(month);
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let d = first; d <= last; d = addIsoDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}
