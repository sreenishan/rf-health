/**
 * Time helpers shared by every part of the demo seed.
 *
 * Nothing in the seed hardcodes a calendar date. Every instant is derived from
 * the `new Date()` captured once at the top of the seed run, so the hospital
 * reads as current whenever the demo is shown — today's clinic really is today,
 * an eight-day inpatient really has been in for eight days.
 */

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

/**
 * A wall-clock time `daysAgo` days before today. Built from the calendar fields
 * rather than by subtracting milliseconds, so it survives a DST boundary.
 * A negative `daysAgo` reaches forward — used only for appointment slots.
 */
export function dayAt(now: Date, daysAgo: number, h: number, m: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, h, m, 0, 0);
}

export function addMinutes(d: Date, mins: number): Date {
  return new Date(d.getTime() + mins * MIN);
}

export function addHours(d: Date, hours: number): Date {
  return new Date(d.getTime() + hours * HOUR);
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, d.getHours(), d.getMinutes(), 0, 0);
}

/** Never let a generated timestamp drift into the future mid-demo. */
export function clampPast(d: Date, now: Date): Date {
  return d.getTime() > now.getTime() - MIN ? new Date(now.getTime() - MIN) : d;
}

/** Keeps a timestamp inside [floor, now − 1 min] — a record cannot predate its parent. */
export function between(d: Date, floor: Date, now: Date): Date {
  const capped = clampPast(d, now);
  return capped.getTime() < floor.getTime() ? floor : capped;
}

/**
 * Last calendar day of the month `months` from now, at 23:59 — how a drug
 * batch actually prints its expiry. A negative offset gives an expired batch.
 */
export function expiryEndOfMonth(now: Date, months: number): Date {
  return new Date(now.getFullYear(), now.getMonth() + months + 1, 0, 23, 59, 0, 0);
}

/** Midnight at the start of today. */
export function startOfDay(now: Date): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

/** "HH:MM" from SLOT_TIMES applied to a day offset (0 = today, 1 = tomorrow). */
export function slotOn(now: Date, daysAhead: number, hhmm: string): Date {
  const [h, m] = hhmm.split(":").map((x) => Number(x));
  return dayAt(now, -daysAhead, h, m);
}
