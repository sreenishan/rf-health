/**
 * Small time formats the dashboard prints. Plain functions, no React, so the
 * insights module (also read by the header alerts API) can use them too.
 *
 * Display only: every function here takes minutes or two dates that were
 * already computed, so no calculation or threshold depends on them.
 */

/**
 * A length of time in whole minutes, at the two units that matter:
 * "35 min", "6 h 05 m", "23 d 14 h". Past a day the minutes are noise, so
 * "566 h 38 m" reads "23 d 14 h". Floors, never rounds up, so it never
 * overstates a wait.
 */
export function duration(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, "0")} m`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh ? `${d} d ${rh} h` : `${d} d`;
}

/** Whole minutes from `then` to `now` (never negative). */
export function minutesBetween(now: Date, then: Date): number {
  return Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000));
}

/** How long something has been waiting: "35 min", "6 h 05 m", "11 d 4 h". */
export function age(now: Date, then: Date): string {
  return duration(minutesBetween(now, then));
}

/** When something happened, relative to now: "5m ago", "3h ago", "2d ago". */
export function ago(now: Date, then: Date): string {
  const m = Math.max(0, Math.round((now.getTime() - then.getTime()) / 60_000));
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

/** A clock hour as people say it: "9 am", "12 pm", "1 pm", "12 am". */
export function hourLabel(h: number): string {
  const hh = ((h % 24) + 24) % 24;
  if (hh === 0) return "12 am";
  if (hh < 12) return `${hh} am`;
  return hh === 12 ? "12 pm" : `${hh - 12} pm`;
}
