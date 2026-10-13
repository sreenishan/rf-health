import type { Tone } from "@/components/ui/badge";
import { fmtDate, fmtTime } from "@/lib/utils";

/**
 * Surgery and operating-theatre vocabulary, shared by the OT list, the surgery
 * record, the patient record, the dashboard helpers and `@/app/actions/surgery`.
 * Pure data and formatting with no server imports.
 *
 * Lifecycle, forward-only:
 *
 *   planned ──► scheduled ──► completed
 *      │            │
 *      └────────────┴──► cancelled (with a reason)
 *
 * A scheduled surgery may be rescheduled (new start, theatre or duration) with
 * a reason; it stays scheduled. A cancelled surgery is planned again as a new
 * row, never revived.
 */

export const SURGERY_STATUS = {
  planned: "Planned",
  scheduled: "Scheduled",
  completed: "Completed",
  cancelled: "Cancelled",
} as const;
export type SurgeryStatus = keyof typeof SURGERY_STATUS;

export const PLANNED = "planned" satisfies SurgeryStatus;
export const SCHEDULED = "scheduled" satisfies SurgeryStatus;
export const COMPLETED = "completed" satisfies SurgeryStatus;
export const CANCELLED = "cancelled" satisfies SurgeryStatus;

/** Still open: can be scheduled or rescheduled, and can be cancelled. */
export const OPEN_SURGERY: SurgeryStatus[] = [PLANNED, SCHEDULED];

/** On the day's theatre list: booked or done (a cancelled one has left it). */
export const ON_THE_LIST: SurgeryStatus[] = [SCHEDULED, COMPLETED];

/** Semantic tone per status, the same reading as appointments. */
export const SURGERY_TONE: Record<SurgeryStatus, Tone> = {
  planned: "neutral",
  scheduled: "info",
  completed: "ok",
  cancelled: "critical",
};

export function surgeryStatusLabel(status: string): string {
  return SURGERY_STATUS[status as SurgeryStatus] ?? status;
}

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
 * Anaesthesia as planned on the record. A pick-list of the standard kinds, so
 * the OT list reads consistently; blank means not decided yet. Choosing one is
 * always the clinician's entry, never a default.
 */
export const ANAESTHESIA_TYPES = [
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

export function endsAt(start: Date, minutes: number): Date {
  return new Date(start.getTime() + minutes * 60_000);
}

/**
 * `YYYY-MM-DDTHH:mm` in the server's own clock (Asia/Kolkata, pinned in
 * instrumentation.ts): the only format `<input type="datetime-local">` takes.
 * Never `toISOString()`, which is UTC and would shift the time by 5½ hours.
 */
export function datetimeLocalValue(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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

/** A whole number of minutes inside the sanity limits, else null. */
export function parseDuration(raw: string | null | undefined): number | null {
  const n = Number(String(raw ?? "").trim());
  return Number.isInteger(n) && n >= MIN_DURATION_MINUTES && n <= MAX_DURATION_MINUTES ? n : null;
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
export const NOTES_MAX = 2000;
export const REASON_MAX = 500;
