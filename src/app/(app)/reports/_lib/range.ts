import { fmtDate } from "@/lib/utils";

/**
 * The reporting period.
 *
 * Every figure on /reports is either a live "as of now" reading (bed occupancy,
 * inpatients on the floor) or a flow measured across this window. One type
 * owns the window so no two panels can disagree about where it starts.
 *
 * `from` and `to` are local midnights of the first and last day; `end` is the
 * exclusive upper bound every query compares against, so an event at 23:59 on
 * the last day is inside the period and one at 00:00 the next day is not.
 */
export type DateRange = {
  from: Date;
  /** Local midnight of the LAST day in the period — inclusive. */
  to: Date;
  /** Exclusive upper bound: midnight after `to`. */
  end: Date;
  /** Whole days covered, minimum 1. */
  days: number;
  fromKey: string;
  toKey: string;
  /** The period is exactly today. */
  isToday: boolean;
  /** Today falls inside the period — so "now" figures belong beside it. */
  includesToday: boolean;
  label: string;
};

/** Longest window the screen will honour; beyond this the daily bars stop reading. */
const MAX_DAYS = 366;
const DAY_MS = 86_400_000;

export function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

/** yyyy-mm-dd in local time — the key the daily series buckets on. */
export function dayKey(d: Date): string {
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/**
 * Parses the yyyy-mm-dd a date input submits. Anything else is ignored,
 * including a date that does not exist (2026-02-30, 9999-12-32): Date would
 * roll it over into another day, so it must read back as the same key.
 */
function parseKey(raw: string | undefined): Date | null {
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return Number.isNaN(dt.getTime()) || dayKey(dt) !== raw ? null : startOfDay(dt);
}

/**
 * Resolves ?from=&to= into a period. The default is the last seven days ending
 * today: long enough that the daily bars have a shape, short enough that
 * "yesterday" is still visible in it.
 */
export function resolveRange(params: { from?: string; to?: string }): DateRange {
  const today = startOfDay(new Date());
  let to = parseKey(params.to) ?? today;
  let from = parseKey(params.from) ?? addDays(to, -6);

  if (from.getTime() > to.getTime()) [from, to] = [to, from];
  if ((to.getTime() - from.getTime()) / DAY_MS > MAX_DAYS) from = addDays(to, -MAX_DAYS);

  const end = addDays(to, 1);
  const days = Math.max(1, Math.round((end.getTime() - from.getTime()) / DAY_MS));
  const isToday = days === 1 && from.getTime() === today.getTime();
  const includesToday = today.getTime() >= from.getTime() && today.getTime() < end.getTime();

  return {
    from,
    to,
    end,
    days,
    fromKey: dayKey(from),
    toKey: dayKey(to),
    isToday,
    includesToday,
    label: isToday
      ? `Today · ${fmtDate(from)}`
      : days === 1
        ? fmtDate(from)
        : `${fmtDate(from)} to ${fmtDate(to)}`,
  };
}

/**
 * The period of the same length that ends the day before `r` starts: what a
 * figure for `r` is compared with. Whole days only, so the previous period's
 * figures are exactly what Reports shows for those dates.
 */
export function previousRange(r: DateRange): DateRange {
  return resolveRange({ from: dayKey(addDays(r.from, -r.days)), to: dayKey(addDays(r.from, -1)) });
}

/** Every day in the period, oldest first — the spine the daily bars hang on. */
export function eachDay(range: DateRange): Date[] {
  const out: Date[] = [];
  for (let i = 0; i < range.days; i++) out.push(addDays(range.from, i));
  return out;
}

/** Presets offered beside the date inputs, as (from, to) day keys. */
export function rangePresets(): { label: string; from: string; to: string; days: number }[] {
  const today = startOfDay(new Date());
  const mk = (days: number, label: string) => ({
    label,
    from: dayKey(addDays(today, -(days - 1))),
    to: dayKey(today),
    days,
  });
  return [mk(1, "Today"), mk(7, "7 days"), mk(30, "30 days"), mk(90, "90 days")];
}
