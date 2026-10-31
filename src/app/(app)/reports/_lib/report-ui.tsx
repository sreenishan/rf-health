import * as React from "react";
import { Progress } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { columnGap, dayTicks, printsValues } from "./day-ticks";
import type { DaySeries } from "./report-data";

/**
 * The instrument vocabulary of the management screen, on the shared design
 * system (Wave 7, WAVE-PLAN section 12).
 *
 * The copies that used to live here are gone: a reading is the shared
 * `StatValue` (@/components/ui/stat), and every proportion (bed occupancy, the
 * OPD status split, coding coverage, a backlog, who pays, a count's share of
 * the largest) is the shared `Progress` (@/components/ui/progress), announced
 * in the same words as before. What stays here is what only Reports draws: the
 * daily columns (DayBars, UI-51), their caption, the panel sub-heading, the
 * header figure and the backlog line.
 *
 * Everything is still a flat element with a width or a height: no chart
 * library, no canvas. A figure and the mark beside it are drawn from exactly
 * the same number, and the page stays printable.
 *
 * Colour rules, as everywhere: the status palette only where it encodes a
 * status (occupied navy, backlog amber, over threshold red). A rank, a daily
 * count and who pays are not statuses, so they wear the neutral fill or the
 * count series' soft navy.
 */

/* ── Panel furniture ──────────────────────────────────────────────────────── */

/**
 * The one figure a panel's header carries ("12 Visits", "Gross ₹4,500"): the
 * number and its word, in the order they read, on a quiet chip.
 */
export function HeaderFigure({
  value,
  label,
  labelFirst = false,
  tone = "default",
}: {
  value: React.ReactNode;
  label: string;
  /** "Gross ₹4,500" rather than "12 Visits". */
  labelFirst?: boolean;
  tone?: "default" | "warn" | "ok";
}) {
  // A plain class string, not cn(): until the type-scale tokens body-sm and caption are registered with
  // tailwind-merge (Wave 1, utils.ts), cn() would read them as colours and drop them beside a text colour.
  const colour = tone === "warn" ? "text-warn" : tone === "ok" ? "text-ok" : "text-ink";
  const figure = <span className={`text-body-sm font-semibold tnum ${colour}`}>{value}</span>;
  const word = <span className="microlabel">{label}</span>;
  return (
    <span className="inline-flex min-h-[28px] items-baseline gap-[6px] rounded-chip border border-line bg-surface-3 px-[10px] py-[4px]">
      {labelFirst ? (
        <>
          {word}
          {figure}
        </>
      ) : (
        <>
          {figure}
          {word}
        </>
      )}
    </span>
  );
}

/**
 * Sub-heading inside a panel that holds two or three related readings: a
 * micro-label on the raised band, with its count or basis on the right.
 */
export function SubHead({
  title,
  right,
  className,
}: {
  title: string;
  right?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[36px] flex-wrap items-center justify-between gap-x-[12px] gap-y-[2px] border-b border-line bg-surface-2 px-gutter-sm py-[6px]",
        className
      )}
    >
      <h3 className="microlabel">{title}</h3>
      {right && <span className="text-caption text-ink-3 tnum">{right}</span>}
    </div>
  );
}

/** A backlog count: the figure a department is actually chased about. */
export function Backlog({
  label,
  value,
  of,
}: {
  label: string;
  value: number;
  of: number;
}) {
  return (
    <div className="flex items-center justify-between gap-[12px] py-[7px] text-body-sm">
      <span className="min-w-0 break-words text-ink-2">{label}</span>
      <span className="flex shrink-0 items-center gap-[10px]">
        <Progress
          size="sm"
          total={of}
          segments={[{ value, tone: value > 0 ? "warn" : "ok", label }]}
          className="w-[64px] shrink-0"
        />
        <span
          className={`w-[32px] text-right text-body-sm font-semibold tnum ${value > 0 ? "text-warn" : "text-ink-3"}`}
        >
          {value}
        </span>
      </span>
    </div>
  );
}

/**
 * A count's share of the largest in its list, beside the count in a ranked
 * table: the shared Progress in the neutral fill (a rank is not a status, and
 * forty amber bars down a column would read as forty warnings). Decorative:
 * the count beside it is the reading, so the bar stays out of the
 * accessibility tree, as the bar it replaces did. A count above zero always
 * shows a sliver, however far ahead the list's leader is.
 */
export function ShareBar({ value, max, className }: { value: number; max: number; className?: string }) {
  const drawn = value > 0 && max > 0 ? Math.max(value, max * 0.03) : value;
  return (
    <span aria-hidden className={cn("block min-w-[40px]", className)}>
      <Progress size="sm" total={max} segments={[{ value: drawn, tone: "neutral", label: "share" }]} />
    </span>
  );
}

/* ── Trends ───────────────────────────────────────────────────────────────── */

/** The count series' soft fill, a step deeper under the pointer (the dashboard's hour bars). */
const DAY_FILL = {
  info: "bg-info/45 group-hover/day:bg-info/70",
  ink: "bg-ink-3/45 group-hover/day:bg-ink-3/70",
  warn: "bg-warn/55 group-hover/day:bg-warn/80",
} as const;

/**
 * A daily series as columns on a baseline (UI-51: 72px tall, with day ticks).
 * Every day in the period gets a column, including the empty ones: a gap in
 * the middle of a week is information, and dropping it would redraw the shape
 * of the trend. A day with no activity keeps a low stub so the axis reads as
 * an axis.
 *
 * Each column fills an equal slot across the full width, capped at 28px so a
 * seven-day range reads as bars, not blocks. The gap narrows as the period
 * grows, so a year never widens the panel.
 *
 * `ticks` prints the days under the baseline (day-ticks.ts has the rules):
 * every day up to a fortnight (the weekday for a week or less, else the date),
 * past that every k-th day counted back from the last, so the latest day always
 * carries one. Up to a fortnight a count series also prints each day's value
 * above its day; an amount (`format`) does not fit a column and stays in the
 * hover title. The ticks repeat the titles and the summary, so they are hidden
 * from screen readers; the chart is announced as one image, as before.
 */
export function DayBars({
  series,
  height = 72,
  tone = "info",
  format,
  scaleTo,
  ticks = false,
  className,
}: {
  series: DaySeries;
  height?: number;
  tone?: "ink" | "info" | "warn";
  /** Formats the per-day value in the hover title, e.g. as rupees. */
  format?: (n: number) => string;
  /**
   * Draw against this maximum instead of the series' own peak. Two series that
   * sit side by side (admissions and discharges) must share a scale, or one
   * bed leaving on a quiet day draws the same column as five arriving.
   */
  scaleTo?: number;
  /** Print day labels (and, for a count up to a fortnight, values) under the bars. */
  ticks?: boolean;
  className?: string;
}) {
  const n = series.points.length;
  const peak = series.points.reduce((m, p) => Math.max(m, p.value), 0);
  const max = Math.max(scaleTo ?? 0, peak);
  const show = (v: number) => (format ? format(v) : String(v));
  const room = height - 2;
  const gap = columnGap(n);
  const values = ticks && printsValues(n, Boolean(format));
  const labels = ticks ? dayTicks(series.points.map((p) => p.key)) : [];

  return (
    <div className={cn("min-w-0", className)}>
      <span
        className={cn("flex items-end border-b border-line-2", gap)}
        style={{ height }}
        role="img"
        aria-label={`${series.total} across ${n} days`}
      >
        {series.points.map((p) => {
          const h = max <= 0 ? 0 : Math.round((p.value / max) * room);
          return (
            <span
              key={p.key}
              title={`${p.key} · ${show(p.value)}`}
              className="group/day flex h-full min-w-0 flex-1 items-end justify-center"
            >
              <span
                className={cn(
                  "block w-full max-w-[28px] rounded-t-[3px]",
                  p.value > 0 ? DAY_FILL[tone] : "bg-surface-2"
                )}
                style={{ height: p.value > 0 ? Math.max(3, h) : 3 }}
              />
            </span>
          );
        })}
      </span>
      {ticks && (
        <div aria-hidden className={cn("mt-[4px] flex", gap)}>
          {series.points.map((p, i) => (
            <span key={p.key} className="flex min-w-0 flex-1 flex-col items-center text-micro tnum">
              {values && (
                <span className={cn("font-semibold", p.value > 0 ? "text-ink-2" : "text-ink-3")}>{p.value}</span>
              )}
              <span className="whitespace-nowrap text-ink-3">{labels[i] ?? " "}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Caption strip under a trend: what it counts, its span, and its peak (11px, UI-51). */
export function TrendCaption({
  left,
  right,
}: {
  left: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="mt-[8px] flex items-baseline justify-between gap-[12px] text-micro text-ink-3">
      {/* Wraps rather than ending in an ellipsis: on a phone a long caption (one that names the period) takes a
          second line, and the figure on the right keeps its place. */}
      <span className="min-w-0 break-words">{left}</span>
      {right && <span className="shrink-0 tnum">{right}</span>}
    </div>
  );
}

/* ── Kept for the released dashboard ─────────────────────────────────────── */

/*
 * The dashboard (#20, released) imports these two from here (its specialty
 * table and its activity panel). They stay
 * exactly as released so the dashboard renders pixel for pixel as before;
 * Reports itself draws these proportions with the shared Progress (ShareBar
 * above, and the revenue panel's payer and patient split). Moving the
 * dashboard onto Progress is a change to a released page, outside Wave 7.
 */

/**
 * The share-of-the-largest bar that sits beside a count in a ranked table. Ink
 * rather than accent: a rank is not a status, and forty amber bars down a
 * column would read as forty warnings.
 */
export function RankBar({
  value,
  max,
  className,
  tone = "ink",
}: {
  value: number;
  max: number;
  className?: string;
  tone?: "ink" | "warn";
}) {
  const w = max <= 0 ? 0 : Math.max(value > 0 ? 3 : 0, (value / max) * 100);
  return (
    <span className={cn("flex h-1.5 w-full min-w-[40px] overflow-hidden bg-line", className)}>
      <span
        className={cn("block h-full", tone === "warn" ? "bg-warn" : "bg-ink-2")}
        style={{ width: `${w}%` }}
      />
    </span>
  );
}

/**
 * Who bears the money, as a proportion. Deliberately monochrome: every colour
 * in this application carries a status meaning and "who pays" is not one. Dark
 * is the patient's part, the part the counter has to collect.
 */
export function SplitBar({
  payer,
  patient,
  className,
}: {
  payer: number;
  patient: number;
  className?: string;
}) {
  const total = payer + patient;
  const payerPct = total > 0 ? (payer / total) * 100 : 0;
  return (
    <span
      role="img"
      aria-label={`payer ${payer}, patient ${patient}`}
      className={cn("flex h-1.5 w-full overflow-hidden rounded-[1px] bg-line", className)}
    >
      {total > 0 && (
        <>
          <span className="block h-full bg-line-2" style={{ width: `${payerPct}%` }} />
          <span className="block h-full flex-1 bg-ink" />
        </>
      )}
    </span>
  );
}

/* ── Numbers ──────────────────────────────────────────────────────────────── */

/** En dash for a figure that has no basis yet: never 0, never NaN. */
export const NIL = "–";

/** One decimal, or the dash when there was nothing to average. */
export function oneDp(n: number | null): string {
  return n === null ? NIL : n.toFixed(1);
}
