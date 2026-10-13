import type { Tone } from "@/components/ui/badge";
import { fmtDate, fmtTime } from "@/lib/utils";

/**
 * Surgery and operating-theatre vocabulary, shared by the surgery list, the
 * surgery record, the patient record, the dashboard helpers and
 * `@/app/actions/surgery`. Pure data and formatting with no server imports.
 *
 * The case workflow, forward-only (owner-approved):
 *
 *   tentative ──► under_review ──► decision by a doctor
 *                     ▲               ├─► fit ──► scheduled ──► completed
 *                     │               ├─► not_fit                 (final)
 *                     ├── resume ◄────┼─► deferred        (review-on date, reason)
 *                     └── resume ◄────┴─► investigations  (what is still needed)
 *
 *   Any state that is not final may be cancelled, with a reason.
 *   Final: not_fit, completed, cancelled. A closed case is planned again as a
 *   new row, never revived.
 *
 * A scheduled case may be rescheduled (new start, theatre or duration) with a
 * reason; it stays scheduled. Only scheduling reserves a theatre: a tentative
 * date and a preferred theatre are a plan, not a booking.
 *
 * The clinical decision (fit, not fit, deferred, investigations) is recorded
 * only by a user whose role is doctor. The administrator passes every
 * authorize() call but is not a clinician, so is refused here explicitly.
 */

export const SURGERY_STATUS = {
  tentative: "Tentative",
  under_review: "Under review",
  fit: "Fit for surgery",
  not_fit: "Not fit",
  deferred: "Deferred",
  investigations: "Investigations needed",
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;
export type SurgeryStatus = keyof typeof SURGERY_STATUS;

export const TENTATIVE = "tentative" satisfies SurgeryStatus;
export const UNDER_REVIEW = "under_review" satisfies SurgeryStatus;
export const FIT = "fit" satisfies SurgeryStatus;
export const NOT_FIT = "not_fit" satisfies SurgeryStatus;
export const DEFERRED = "deferred" satisfies SurgeryStatus;
export const INVESTIGATIONS = "investigations" satisfies SurgeryStatus;
export const SCHEDULED = "scheduled" satisfies SurgeryStatus;
export const COMPLETED = "completed" satisfies SurgeryStatus;
export const CANCELLED = "cancelled" satisfies SurgeryStatus;

export const ALL_STATUSES = Object.keys(SURGERY_STATUS) as SurgeryStatus[];

/** Nothing moves out of these. */
export const FINAL_STATUSES: SurgeryStatus[] = [NOT_FIT, COMPLETED, CANCELLED];

/** Every state that is not final can be cancelled, with a reason. */
export const CANCELLABLE: SurgeryStatus[] = [TENTATIVE, UNDER_REVIEW, FIT, DEFERRED, INVESTIGATIONS, SCHEDULED];

/** Waiting on the clinician's review: not yet sent, or sent and not decided. */
export const AWAITING_REVIEW: SurgeryStatus[] = [TENTATIVE, UNDER_REVIEW];

/** Decided for now, but coming back to review: a deferral or more investigations. */
export const PENDING_FOLLOW_UP: SurgeryStatus[] = [DEFERRED, INVESTIGATIONS];

/** On a day's theatre list: booked or done (a cancelled one has left it). */
export const ON_THE_LIST: SurgeryStatus[] = [SCHEDULED, COMPLETED];

export function isSurgeryStatus(value: string): value is SurgeryStatus {
  return Object.hasOwn(SURGERY_STATUS, value);
}

export function isFinal(status: string): boolean {
  return (FINAL_STATUSES as string[]).includes(status);
}

/** Semantic tone per status. Colour only carries meaning; the label always reads first. */
export const SURGERY_TONE: Record<SurgeryStatus, Tone> = {
  tentative: "neutral",
  under_review: "info",
  fit: "ok",
  not_fit: "critical",
  deferred: "warn",
  investigations: "warn",
  scheduled: "info",
  completed: "done",
  cancelled: "critical",
};

export function surgeryStatusLabel(status: string): string {
  return isSurgeryStatus(status) ? SURGERY_STATUS[status] : status;
}

/* ── The clinician's decision ───────────────────────────────────────────── */

/**
 * The four outcomes of a review. Each moves the case to the status of the same
 * name. Nothing here chooses one: the doctor picks it on the form, and the
 * form starts with none selected.
 */
export const SURGERY_DECISION = {
  fit: "Fit for surgery",
  not_fit: "Not fit for surgery",
  deferred: "Deferred",
  investigations: "Additional investigations",
} as const;
export type SurgeryDecision = keyof typeof SURGERY_DECISION;

export function isSurgeryDecision(value: string): value is SurgeryDecision {
  return Object.hasOwn(SURGERY_DECISION, value);
}

export function decisionLabel(decision: string | null | undefined): string {
  if (!decision) return "None";
  return isSurgeryDecision(decision) ? SURGERY_DECISION[decision] : decision;
}

/**
 * Who may record a decision: a user whose role IS doctor. Deliberately not
 * canAct(): the administrator passes canAct and authorize(), and the owner has
 * ruled that an administrator never records a clinical fitness decision.
 */
export function canRecordSurgeryDecision(role: string | null | undefined): boolean {
  return role === "doctor";
}

/** Existing lab or radiology orders of the patient, linked to an investigations decision. */
export type InvestigationLink = { kind: "lab" | "radiology"; orderId: number };

/**
 * What a decision event keeps besides its notes (which travel in the event's
 * reason), so a later decision overwriting the case's decision columns never
 * loses an earlier one.
 */
export type SurgeryEventDetail = {
  decision?: SurgeryDecision;
  /** yyyy-mm-dd, the review-on day of a deferral. */
  reviewOn?: string;
  investigationsRequired?: string;
  orders?: InvestigationLink[];
};

/* ── Theatres, anaesthesia, times ────────────────────────────────────────── */

/**
 * The operating theatres. There is no theatre master screen: a hospital's
 * theatres change rarely, so they are this fixed list. Changing it here
 * changes every form and filter; stored rows keep the name they were booked in.
 */
export const THEATRES = ["OT 1", "OT 2", "Minor OT"] as const;
export type Theatre = (typeof THEATRES)[number];

export function isTheatre(value: string): value is Theatre {
  return (THEATRES as readonly string[]).includes(value);
}

/**
 * Anaesthesia as planned is free text. These are only suggestions offered in a
 * datalist while typing; any wording the clinician enters is kept as entered,
 * and blank means not decided yet.
 */
export const ANAESTHESIA_SUGGESTIONS = [
  "General",
  "Spinal",
  "Epidural",
  "Combined spinal-epidural",
  "Regional nerve block",
  "Local",
  "Local with sedation",
] as const;

/** Expected time in theatre, in minutes. Sanity limits that catch a typing slip, not a policy. */
export const MIN_DURATION_MINUTES = 15;
export const MAX_DURATION_MINUTES = 720;

/**
 * How far a start time may sit from now. Back-dating lets a surgery done out of
 * hours (an emergency at night) be scheduled and closed the next morning; the
 * forward limit catches a mistyped year. The forms offer the same bounds.
 */
export const MAX_BACKDATE_DAYS = 7;
export const MAX_AHEAD_DAYS = 365;

const DAY_MS = 86_400_000;

/** Is this start inside the bounds above? Returns the refusal message, or null. */
export function startOutOfBounds(start: Date, now: Date = new Date()): string | null {
  if (start.getTime() < now.getTime() - MAX_BACKDATE_DAYS * DAY_MS) {
    return `A surgery can be scheduled at most ${MAX_BACKDATE_DAYS} days in the past. Check the date.`;
  }
  if (start.getTime() > now.getTime() + MAX_AHEAD_DAYS * DAY_MS) {
    return `A surgery can be scheduled at most ${MAX_AHEAD_DAYS} days ahead. Check the date.`;
  }
  return null;
}

/**
 * A tentative date or a review-on date: a whole day from today up to
 * MAX_AHEAD_DAYS ahead. Returns the refusal message, or null.
 */
export function dayOutOfBounds(day: Date, what: string, now: Date = new Date()): string | null {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (day.getTime() < today.getTime()) return `The ${what} cannot be before today. Check the date.`;
  if (day.getTime() > today.getTime() + MAX_AHEAD_DAYS * DAY_MS) {
    return `The ${what} can be at most ${MAX_AHEAD_DAYS} days ahead. Check the date.`;
  }
  return null;
}

export function endsAt(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60_000);
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * `YYYY-MM-DDTHH:mm` in the server's own clock (Asia/Kolkata, pinned in
 * instrumentation.ts): the only format `<input type="datetime-local">` takes.
 * Never `toISOString()`, which is UTC and would shift the time by 5½ hours.
 */
export function datetimeLocalValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** `YYYY-MM-DD` in the server's clock, for `<input type="date">`. */
export function dateValue(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** A datetime-local value read back as local time; anything else is null. */
export function parseDatetimeLocal(raw: string | null | undefined): Date | null {
  const value = String(raw ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const at = new Date(y, mo - 1, d, h, mi);
  // 2026-02-31T10:00 rolls over into March; refuse it rather than guess.
  return datetimeLocalValue(at) === value ? at : null;
}

/** A date value read back as local midnight; anything else (2026-02-31 included) is null. */
export function parseDateValue(raw: string | null | undefined): Date | null {
  const value = String(raw ?? "").trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return null;
  const [y, mo, d] = m.slice(1).map(Number);
  const day = new Date(y, mo - 1, d);
  return dateValue(day) === value ? day : null;
}

/** A whole number of minutes inside the sanity limits, else null. */
export function parseDuration(raw: string | null | undefined): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isInteger(n) && n >= MIN_DURATION_MINUTES && n <= MAX_DURATION_MINUTES ? n : null;
}

/** A positive whole id from a form or query value ("12"), else null. "1e3", "-4", "2.5" and "" are null. */
export function parsePositiveId(raw: string | null | undefined): number | null {
  const value = String(raw ?? "").trim();
  if (!/^\d{1,9}$/.test(value)) return null;
  const n = Number(value);
  return n > 0 ? n : null;
}

/** "90 min", "2 h", "2 h 30 min". */
export function durationLabel(minutes: number | null | undefined): string {
  if (!minutes) return "–";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** "14 Oct 2026, 10:00 am to 11:30 am" (or both dates when it runs past midnight). */
export function timeWindowLabel(start: Date | null | undefined, minutes: number | null | undefined): string {
  if (!start) return "Not scheduled";
  if (!minutes) return `${fmtDate(start)}, ${fmtTime(start)}`;
  const end = endsAt(start, minutes);
  return fmtDate(start) === fmtDate(end)
    ? `${fmtDate(start)}, ${fmtTime(start)} to ${fmtTime(end)}`
    : `${fmtDate(start)}, ${fmtTime(start)} to ${fmtDate(end)}, ${fmtTime(end)}`;
}

/** Free-text limits, so a pasted document cannot fill a row. */
export const PROCEDURE_MAX = 200;
export const ANAESTHESIA_MAX = 100;
export const NOTES_MAX = 2000;
export const REASON_MAX = 500;
export const DECISION_NOTES_MAX = 2000;
export const INVESTIGATIONS_MAX = 1000;
/** Existing orders that can be linked to one investigations decision. */
export const MAX_LINKED_ORDERS = 20;
