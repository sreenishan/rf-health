import { addDays, isoDate, startOfDay } from "@/lib/scheduling";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";

/**
 * The doctors' Calendar (hospital feedback step 2, owner approval 17 Nov
 * 2026): the vocabulary and the pure rules, shared by /calendar, its actions,
 * Book OPD Visit, the OPD Queue and the doctor's dashboard. No server imports,
 * so the rules are checked without a server (tests/calendar-rules.spec.ts).
 *
 * A calendar holds a doctor's NON-patient events only: patients are never
 * booked here (they come in person and join the OPD queue). An event is
 * cancelled with a reason, never deleted (calendar_event, migration 0022).
 *
 * Who (enforced by the actions, see `canManageCalendarOf`): a doctor adds,
 * corrects and cancels events on their own calendar only (their login's
 * consultant); the administrator on everyone's; the front desk reads every
 * doctor's calendar. No other role opens it.
 *
 * Times are the clinic's local clock (the server runs on India time, as every
 * other screen's `fmtTime` assumes); dates read "18 Nov 2026".
 */

/* ── Types ───────────────────────────────────────────────────────────────── */

export const CALENDAR_EVENT_TYPES = ["meeting", "surgery_block", "leave", "rounds", "other"] as const;
export type CalendarEventType = (typeof CALENDAR_EVENT_TYPES)[number];

/** How each type is named on the calendar and its form. */
export const CALENDAR_EVENT_LABEL: Record<CalendarEventType, string> = {
  meeting: "Meeting",
  surgery_block: "Surgery block",
  leave: "Leave",
  rounds: "Ward rounds",
  other: "Other",
};

/** What a doctor is doing while an event of this type covers now ("In a meeting until 3:30 pm"). */
export const CALENDAR_STATUS_WORDS: Record<CalendarEventType, string> = {
  meeting: "In a meeting",
  surgery_block: "In surgery",
  leave: "On leave",
  rounds: "On rounds",
  other: "Away",
};

/** Each type's status tone (`<Badge tone>`): a colour that carries the meaning, never the only cue. */
export const CALENDAR_EVENT_TONE: Record<CalendarEventType, "neutral" | "info" | "warn" | "critical" | "done"> = {
  meeting: "info",
  surgery_block: "critical",
  leave: "warn",
  rounds: "done",
  other: "neutral",
};

export function isCalendarEventType(v: string): v is CalendarEventType {
  return (CALENDAR_EVENT_TYPES as readonly string[]).includes(v);
}

export const TITLE_MAX = 120;
export const LOCATION_MAX = 120;
export const NOTES_MAX = 1000;
export const REASON_MAX = 300;
/** The longest single event: a month of leave. Longer leave is entered as more than one event. */
export const MAX_ALL_DAY_DAYS = 31;

/* ── Who may do what ─────────────────────────────────────────────────────── */

export type CalendarUser = { role: string; consultantId: number | null };

/** May add, correct and cancel events on this consultant's calendar: the administrator, or the doctor who is that consultant. */
export function canManageCalendarOf(user: CalendarUser, consultantId: number): boolean {
  if (user.role === "admin") return true;
  return user.role === "doctor" && user.consultantId !== null && user.consultantId === consultantId;
}

/** May read the calendars: the doctor, the front desk and the administrator (NAV_BY_ROLE's /calendar). */
export function canReadCalendars(role: string): boolean {
  return role === "doctor" || role === "front_desk" || role === "admin";
}

/* ── Form input ──────────────────────────────────────────────────────────── */

export type EventInput = {
  type: string;
  title: string;
  /** YYYY-MM-DD: the day it starts. */
  date: string;
  /** HH:MM, for a timed event. */
  start: string;
  /** HH:MM, for a timed event. */
  end: string;
  allDay: boolean;
  /** YYYY-MM-DD: the last day of an all-day event (optional, the start day if empty). */
  endDate: string;
  location: string;
  notes: string;
};

export type EventValue = {
  type: CalendarEventType;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  location: string | null;
  notes: string | null;
};

/** `YYYY-MM-DD` as a local midnight, or undefined when it is not a real date. */
export function parseDay(raw: string): Date | undefined {
  const value = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  return isoDate(day) === value ? day : undefined;
}

/** `HH:MM` (24-hour) on `day`, or undefined. */
export function timeOn(day: Date, raw: string): Date | undefined {
  const m = /^(\d{2}):(\d{2})$/.exec(raw.trim());
  if (!m) return undefined;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return undefined;
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, min);
}

/** `HH:MM` of a time, for a time field's value. */
export function hhmm(d: Date): string {
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * The form's fields checked and turned into the stored values, or the one
 * sentence that says what to correct. An all-day event runs from the start
 * day's midnight to the midnight after its last day; a timed one starts and
 * ends on its day, the end after the start.
 */
export function readEventInput(input: EventInput): { ok: true; value: EventValue } | { ok: false; error: string } {
  const type = input.type.trim();
  if (!isCalendarEventType(type)) return { ok: false, error: "Choose what kind of event this is." };
  const title = input.title.trim();
  if (!title) return { ok: false, error: "Give the event a title." };
  if (title.length > TITLE_MAX) return { ok: false, error: `Keep the title within ${TITLE_MAX} characters.` };
  const location = input.location.trim();
  if (location.length > LOCATION_MAX) return { ok: false, error: `Keep the location within ${LOCATION_MAX} characters.` };
  const notes = input.notes.trim();
  if (notes.length > NOTES_MAX) return { ok: false, error: `Keep the notes within ${NOTES_MAX} characters.` };
  const day = parseDay(input.date);
  if (!day) return { ok: false, error: "Choose the day the event is on." };

  let startsAt: Date;
  let endsAt: Date;
  if (input.allDay) {
    const last = input.endDate.trim() ? parseDay(input.endDate) : day;
    if (!last) return { ok: false, error: "Choose the last day of the event." };
    if (last.getTime() < day.getTime()) return { ok: false, error: "The last day cannot be before the first." };
    startsAt = startOfDay(day);
    endsAt = addDays(last, 1);
    if (Math.round((endsAt.getTime() - startsAt.getTime()) / 86_400_000) > MAX_ALL_DAY_DAYS) {
      return { ok: false, error: `An all-day event runs for at most ${MAX_ALL_DAY_DAYS} days. Add longer leave as more than one event.` };
    }
  } else {
    const s = timeOn(day, input.start);
    const e = timeOn(day, input.end);
    if (!s || !e) return { ok: false, error: "Give the start and end time, or mark the event all day." };
    if (e.getTime() <= s.getTime()) return { ok: false, error: "The event must end after it starts." };
    startsAt = s;
    endsAt = e;
  }
  return {
    ok: true,
    value: { type, title, startsAt, endsAt, allDay: input.allDay, location: location || null, notes: notes || null },
  };
}

/** The reason a cancellation gives: required, kept short. */
export function readCancelReason(raw: string): { ok: true; reason: string } | { ok: false; error: string } {
  const reason = raw.trim();
  if (!reason) return { ok: false, error: "Say why the event is cancelled." };
  if (reason.length > REASON_MAX) return { ok: false, error: `Keep the reason within ${REASON_MAX} characters.` };
  return { ok: true, reason };
}

/* ── Reading events ──────────────────────────────────────────────────────── */

export type EventTimes = {
  type: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  cancelledAt: Date | null;
};

/** Does this event cover `now`? Never a cancelled one. */
export function coversNow(e: EventTimes, now: Date): boolean {
  return !e.cancelledAt && e.startsAt.getTime() <= now.getTime() && now.getTime() < e.endsAt.getTime();
}

/** Does this event fall (in part) on `day`? Never a cancelled one. */
export function fallsOn(e: EventTimes, day: Date): boolean {
  const from = startOfDay(day).getTime();
  const to = addDays(startOfDay(day), 1).getTime();
  return !e.cancelledAt && e.startsAt.getTime() < to && e.endsAt.getTime() > from;
}

/** "9:00 am to 10:30 am", "All day", or "All day, 18 Nov 2026 to 20 Nov 2026". */
export function eventTimeLabel(e: Pick<EventTimes, "startsAt" | "endsAt" | "allDay">): string {
  if (e.allDay) {
    const last = addDays(e.endsAt, -1);
    return startOfDay(last).getTime() === startOfDay(e.startsAt).getTime()
      ? "All day"
      : `All day, ${fmtDate(e.startsAt)} to ${fmtDate(last)}`;
  }
  const sameDay = isoDate(e.startsAt) === isoDate(new Date(e.endsAt.getTime() - 1));
  return sameDay ? `${fmtTime(e.startsAt)} to ${fmtTime(e.endsAt)}` : `${fmtDateTime(e.startsAt)} to ${fmtDateTime(e.endsAt)}`;
}

/** Which event decides a doctor's status when two cover now: leave, then surgery, a meeting, rounds, other. */
const STATUS_PRIORITY: CalendarEventType[] = ["leave", "surgery_block", "meeting", "rounds", "other"];

export type DoctorStatus = {
  type: CalendarEventType;
  /** "In a meeting until 3:30 pm", "On leave today", "On leave until 20 Nov 2026". */
  label: string;
  tone: (typeof CALENDAR_EVENT_TONE)[CalendarEventType];
  title: string;
};

/**
 * What a doctor is doing now, from their events, or null when no event covers
 * now. Informational only: it never stops a booking.
 *   - all day, ending tonight: "On leave today";
 *   - all day, running past today: "On leave until 20 Nov 2026" (its last day);
 *   - timed, ending today: "In a meeting until 3:30 pm";
 *   - timed, ending on a later day: "In surgery until 18 Nov 2026, 8:00 am".
 */
export function doctorStatus<E extends EventTimes & { title: string }>(events: E[], now: Date): DoctorStatus | null {
  const covering = events.filter((e) => isCalendarEventType(e.type) && coversNow(e, now));
  if (covering.length === 0) return null;
  const rank = (e: E) => STATUS_PRIORITY.indexOf(e.type as CalendarEventType);
  const e = [...covering].sort((a, b) => rank(a) - rank(b) || b.endsAt.getTime() - a.endsAt.getTime())[0];
  const type = e.type as CalendarEventType;
  const words = CALENDAR_STATUS_WORDS[type];
  const tomorrow = addDays(startOfDay(now), 1);
  let label: string;
  if (e.allDay) {
    label = e.endsAt.getTime() <= tomorrow.getTime() ? `${words} today` : `${words} until ${fmtDate(addDays(e.endsAt, -1))}`;
  } else {
    label = e.endsAt.getTime() <= tomorrow.getTime() ? `${words} until ${fmtTime(e.endsAt)}` : `${words} until ${fmtDateTime(e.endsAt)}`;
  }
  return { type, label, tone: CALENDAR_EVENT_TONE[type], title: e.title };
}

/** Each consultant's status now, for the ones an event covers. */
export function statusByConsultant<E extends EventTimes & { title: string; consultantId: number }>(
  events: E[],
  now: Date
): Map<number, DoctorStatus> {
  const by = new Map<number, E[]>();
  for (const e of events) by.set(e.consultantId, [...(by.get(e.consultantId) ?? []), e]);
  const out = new Map<number, DoctorStatus>();
  for (const [id, list] of by) {
    const s = doctorStatus(list, now);
    if (s) out.set(id, s);
  }
  return out;
}

/* ── Views ───────────────────────────────────────────────────────────────── */

export const CALENDAR_VIEWS = ["day", "week"] as const;
export type CalendarView = (typeof CALENDAR_VIEWS)[number];

export function calendarView(raw: string | undefined): CalendarView {
  return raw === "week" ? "week" : "day";
}

/** The Monday of the week `day` is in, at local midnight. */
export function weekStart(day: Date): Date {
  const d = startOfDay(day);
  const back = (d.getDay() + 6) % 7;
  return addDays(d, -back);
}

/** The seven days of the week `day` is in, Monday first. */
export function weekDays(day: Date): Date[] {
  const first = weekStart(day);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** The span a view reads: one day, or Monday to the next Monday. */
export function viewRange(view: CalendarView, day: Date): { from: Date; to: Date } {
  if (view === "week") {
    const from = weekStart(day);
    return { from, to: addDays(from, 7) };
  }
  const from = startOfDay(day);
  return { from, to: addDays(from, 1) };
}

/** Events in time order: all-day first, then by start, then by end. */
export function byStart<E extends Pick<EventTimes, "startsAt" | "endsAt" | "allDay">>(a: E, b: E): number {
  if (a.allDay !== b.allDay) return a.allDay ? -1 : 1;
  return a.startsAt.getTime() - b.startsAt.getTime() || a.endsAt.getTime() - b.endsAt.getTime();
}
