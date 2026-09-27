import { APPOINTMENT_STATUS, SLOT_TIMES, TRIAGE_LEVELS } from "@/lib/constants";
import { fmtTime } from "@/lib/utils";

/**
 * The scheduling module's shared vocabulary — dates, slots and the appointment
 * lifecycle. Imported by the day grid, the booking form, the appointment record,
 * the casualty board and `@/app/actions/scheduling`, so all five agree on what
 * "today", "09:15" and "arrived" mean without any of them writing it twice.
 */

/* ── Appointment lifecycle ───────────────────────────────────────────────── */

export type AppointmentStatus = keyof typeof APPOINTMENT_STATUS;

/**
 * booked → (confirmed) → arrived → seen, forward only. A slot still waiting for
 * the patient can instead end as cancelled (freeing the slot for a new booking)
 * or, once its time has passed, as a no-show. Nothing moves backwards and
 * nothing is deleted; rebooking is always a new appointment.
 */
export const BOOKED = "booked" satisfies AppointmentStatus;
export const CONFIRMED = "confirmed" satisfies AppointmentStatus;
export const ARRIVED = "arrived" satisfies AppointmentStatus;
export const SEEN = "seen" satisfies AppointmentStatus;
export const CANCELLED = "cancelled" satisfies AppointmentStatus;
export const NO_SHOW = "no_show" satisfies AppointmentStatus;

/** Still waiting for the patient: can be confirmed, arrived, cancelled or missed. */
export const AWAITING: AppointmentStatus[] = [BOOKED, CONFIRMED];

/** Statuses that hold the slot. A cancelled slot is free to book again. */
export const HOLDS_SLOT: AppointmentStatus[] = [BOOKED, CONFIRMED, ARRIVED, SEEN, NO_SHOW];

/** Semantic tone per appointment status. */
export const APPOINTMENT_TONE: Record<
  AppointmentStatus,
  "neutral" | "info" | "ok" | "warn" | "critical" | "done"
> = {
  booked: "neutral",
  confirmed: "done",
  arrived: "info",
  seen: "ok",
  cancelled: "critical",
  no_show: "warn",
};

/* ── Triage acuity ───────────────────────────────────────────────────────── */

export type TriageLevel = (typeof TRIAGE_LEVELS)[number]["value"];

/** Red first, then amber, then green — the order the board is sorted in. */
export function acuityRank(level: string): number {
  const i = TRIAGE_LEVELS.findIndex((l) => l.value === level);
  return i === -1 ? TRIAGE_LEVELS.length : i;
}

export function acuityMeta(level: string) {
  return TRIAGE_LEVELS.find((l) => l.value === level) ?? TRIAGE_LEVELS[TRIAGE_LEVELS.length - 1];
}

/* ── Days ────────────────────────────────────────────────────────────────── */

const pad = (n: number) => String(n).padStart(2, "0");

/** 2026-09-24 — local calendar parts, never UTC, so a day is the day staff had. */
export function isoDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/**
 * `?date=` as a local midnight. Anything missing or malformed — including a
 * date that does not exist, such as 2026-02-31 — falls back to today rather
 * than rendering a day nobody asked for.
 */
export function parseIsoDate(raw: string | undefined, today: Date = new Date()): Date {
  const value = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return startOfDay(today);
  const [y, m, d] = value.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  return isoDate(day) === value ? day : startOfDay(today);
}

export function dayBounds(day: Date): { start: Date; end: Date } {
  const start = startOfDay(day);
  return { start, end: new Date(start.getTime() + 86_400_000) };
}

export function isSameDay(a: Date, b: Date): boolean {
  return isoDate(a) === isoDate(b);
}

/* ── Slots ───────────────────────────────────────────────────────────────── */

export type Slot = (typeof SLOT_TIMES)[number];

function minutesOf(slot: string): number {
  const [h, m] = slot.split(":").map(Number);
  return h * 60 + m;
}

/** The instant a slot occupies on a given day, in the clock the clinic runs on. */
export function slotAt(day: Date, slot: string): Date {
  const [h, m] = slot.split(":").map(Number);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), h, m);
}

/** "09:15" — the grid key a stored `slot_at` belongs to. */
export function slotKey(at: Date): string {
  return `${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** "9:15 am" — the same clock format the rest of the application prints. */
export function slotLabel(slot: string): string {
  return fmtTime(slotAt(new Date(2000, 0, 1), slot));
}

export function isSlot(value: string): value is Slot {
  return (SLOT_TIMES as readonly string[]).includes(value);
}

/**
 * Consulting hours come in blocks with a break between them. The blocks are
 * derived from the gaps in SLOT_TIMES rather than hardcoded, so moving the
 * evening clinic in `@/lib/constants` moves the band on the grid with it.
 */
export const SESSIONS: { name: string; slots: readonly string[] }[] = (() => {
  const step = minutesOf(SLOT_TIMES[1]) - minutesOf(SLOT_TIMES[0]);
  const out: { name: string; slots: string[] }[] = [];
  for (const slot of SLOT_TIMES) {
    const open = out[out.length - 1];
    const previous = open?.slots[open.slots.length - 1];
    if (open && previous && minutesOf(slot) - minutesOf(previous) <= step) open.slots.push(slot);
    else out.push({ name: sessionName(slot), slots: [slot] });
  }
  return out;
})();

function sessionName(first: string): string {
  const hour = minutesOf(first) / 60;
  if (hour < 12) return "Morning Clinic";
  if (hour < 16) return "Afternoon Clinic";
  return "Evening Clinic";
}

/* ── URLs ────────────────────────────────────────────────────────────────── */

/**
 * The selection on these screens lives in the query string, not in client
 * state — so the back button, a refresh and a pasted link all land the clerk
 * exactly where they were. Empty values are dropped rather than written as
 * `&q=`, which keeps the visible URL as short as the choices made so far.
 */
export function withParams(
  path: string,
  params: Record<string, string | number | undefined | null>
): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    const value = v === undefined || v === null ? "" : String(v).trim();
    if (value) search.set(k, value);
  }
  const qs = search.toString();
  return qs ? `${path}?${qs}` : path;
}

/* ── Elapsed time ────────────────────────────────────────────────────────── */

export function minutesSince(from: Date, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
}

/** "18 min" under an hour, "2 h 05 m" beyond it — a waiting time, read at a glance. */
export function waitLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${pad(minutes % 60)} m`;
}
