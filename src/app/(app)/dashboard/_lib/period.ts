import { fmtDate } from "@/lib/utils";
import { addDays, dayKey, resolveRange, startOfDay, type DateRange } from "../../reports/_lib/range";
import type { RangePreset } from "../../reports/_lib/range-control";

/**
 * The dashboard's period: the same `?from=&to=` Reports & MIS reads, so a link
 * from one to the other carries the period with it. Unlike Reports, no
 * parameters means today, and a period can neither end in the future nor run
 * longer than 92 days (a longer one is Reports' job).
 */

const MAX_DAYS = 92;

type Params = { from?: string | string[]; to?: string | string[] };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export function dashboardRange(
  sp: Params,
  now: Date
): { range: DateRange; capped: boolean; requested: DateRange } {
  const today = startOfDay(now);
  const todayKey = dayKey(today);
  const from = one(sp.from);
  const to = one(sp.to);

  let range = !from && !to ? resolveRange({ from: todayKey, to: todayKey }) : resolveRange({ from, to });
  // Nothing has happened after today yet: a period ending later stops today.
  // Compared as dates, not as yyyy-mm-dd strings, which stop sorting by date past year 9999.
  if (range.to.getTime() > today.getTime()) {
    range = resolveRange({ from: range.from.getTime() < today.getTime() ? range.fromKey : todayKey, to: todayKey });
  }
  const requested = range;
  let capped = false;
  if (range.days > MAX_DAYS) {
    range = resolveRange({ from: dayKey(addDays(range.to, -(MAX_DAYS - 1))), to: range.toKey });
    capped = true;
  }
  return { range, capped, requested };
}

export type DashboardPreset = RangePreset & { name: string };

/** The four periods offered beside the dates, computed in hospital time. */
export function dashboardPresets(now: Date): DashboardPreset[] {
  const today = startOfDay(now);
  const mk = (label: string, name: string, fromOffset: number, toOffset: number): DashboardPreset => ({
    label,
    name,
    from: dayKey(addDays(today, fromOffset)),
    to: dayKey(addDays(today, toOffset)),
    days: toOffset - fromOffset + 1,
  });
  return [
    mk("Today", "Today", 0, 0),
    mk("Yesterday", "Yesterday", -1, -1),
    mk("7 days", "Last 7 days", -6, 0),
    mk("30 days", "Last 30 days", -29, 0),
  ];
}

/** "Today", "Last 7 days", or "Custom period" when the dates match no preset. */
export function periodName(range: DateRange, presets: DashboardPreset[]): string {
  return presets.find((p) => p.from === range.fromKey && p.to === range.toKey)?.name ?? "Custom period";
}

/** The dates a period covers, as the page prints them. */
export function datesText(range: DateRange): string {
  return range.days === 1 ? fmtDate(range.from) : `${fmtDate(range.from)} to ${fmtDate(range.to)}`;
}

/** The Reports & MIS URL for the same period. */
export function reportsHref(range: DateRange): string {
  return `/reports?from=${range.fromKey}&to=${range.toKey}`;
}
