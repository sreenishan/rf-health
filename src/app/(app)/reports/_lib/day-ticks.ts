/**
 * The day ticks under a daily chart (UI-51), as pure rules so they can be
 * checked without a browser (tests/reports-rules.spec.ts).
 *
 *  - Up to a fortnight every day is labelled: the weekday for a week or less
 *    ("Mon"), else the date ("17").
 *  - Past a fortnight every k-th day is labelled (about ten labels whatever the
 *    length), counted back from the last day so the latest day always carries
 *    one.
 *  - Up to a fortnight a count also prints each day's value; an amount does not
 *    fit a column and stays in the bar's hover title.
 *  - The gap between columns narrows as the period grows, so a year of columns
 *    never widens the panel.
 */

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The local calendar day a series key (yyyy-mm-dd) names. */
function dayOf(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** One label per day key, or null where the day goes unlabelled. */
export function dayTicks(keys: string[]): (string | null)[] {
  const n = keys.length;
  const step = n <= 14 ? 1 : Math.ceil(n / 10);
  return keys.map((key, i) => {
    if ((n - 1 - i) % step !== 0) return null;
    const day = dayOf(key);
    return n <= 7 ? WEEKDAY[day.getDay()] : String(day.getDate());
  });
}

/** Whether each day's value is printed under its column. */
export function printsValues(days: number, formatted: boolean): boolean {
  return !formatted && days <= 14;
}

/** The gap between columns for a period of this many days. */
export function columnGap(days: number): "gap-[4px]" | "gap-[2px]" | "gap-0" {
  return days <= 31 ? "gap-[4px]" : days <= 92 ? "gap-[2px]" : "gap-0";
}
