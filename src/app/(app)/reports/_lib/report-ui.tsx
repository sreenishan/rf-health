import * as React from "react";
import { cn } from "@/lib/utils";
import type { DaySeries } from "./report-data";

/**
 * The instrument vocabulary of the management screen.
 *
 * Everything here is a flat div or an inline span — no chart library, no
 * dependency, no canvas. A proportional bar is a box with a width; a daily
 * trend is a row of boxes with heights. That keeps the page printable, keeps it
 * legible at 13px, and means a figure and the mark beside it are drawn from
 * exactly the same number.
 *
 * Colour rules, same as the bed board: the semantic palette only, and only
 * where it encodes something — occupied navy, backlog amber, over-threshold
 * red. Proportions that carry no status (payer vs patient) are drawn in ink.
 */

/* ── Readings ─────────────────────────────────────────────────────────────── */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-3",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
} as const;

const FIGURE_SIZE = {
  lg: "text-[24px] leading-none tracking-[-0.03em]",
  md: "text-[19px] leading-none tracking-[-0.025em]",
  sm: "text-[15px] leading-none tracking-[-0.015em]",
} as const;

/**
 * One reading: a large tabular numeral under a small uppercase caption. The
 * figure is the headline and the caption is the fine print — a manager scanning
 * the strip reads numbers first and only then what they are.
 */
export function Figure({
  label,
  value,
  unit,
  tone = "default",
  size = "lg",
  note,
  after,
  className,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  tone?: keyof typeof FIGURE_TONE;
  size?: keyof typeof FIGURE_SIZE;
  note?: React.ReactNode;
  after?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="microlabel whitespace-nowrap">{label}</div>
      <div className="mt-1 flex items-baseline gap-2.5">
        <span className={cn("tnum font-semibold", FIGURE_SIZE[size], FIGURE_TONE[tone])}>
          {value}
          {unit && <span className="text-[0.62em] font-medium">{unit}</span>}
        </span>
        {after && <span className="self-center">{after}</span>}
      </div>
      {note && <div className="mt-1 text-[11px] leading-tight text-ink-3">{note}</div>}
    </div>
  );
}

/** Hairline between readings — a strip of figures, not a row of cards. */
export function FigureRule() {
  return <span aria-hidden className="h-8 w-px shrink-0 self-center bg-line" />;
}

/* ── Proportions ──────────────────────────────────────────────────────────── */

export type Segment = { value: number; className: string; label?: string };

/**
 * A proportion as a flat, square-ended bar on a neutral track. Segments are
 * drawn in the order given and anything unaccounted for stays track — so an
 * empty denominator renders an honest empty track rather than a full bar.
 */
export function Meter({
  segments,
  total,
  className,
  height = "h-1.5",
}: {
  segments: Segment[];
  total: number;
  className?: string;
  height?: string;
}) {
  const width = (n: number) => (total <= 0 ? 0 : Math.max(0, (n / total) * 100));
  const described = segments
    .filter((s) => s.value > 0 && s.label)
    .map((s) => `${s.label} ${s.value}`)
    .join(", ");
  return (
    <span
      role="img"
      aria-label={total > 0 ? `${described || "none"} of ${total}` : "nothing to show"}
      className={cn("flex w-24 shrink-0 overflow-hidden rounded-[1px] bg-line", height, className)}
    >
      {segments.map((s, i) =>
        s.value > 0 ? (
          <span
            key={i}
            className={cn("block h-full", s.className)}
            style={{ width: `${width(s.value)}%` }}
          />
        ) : null
      )}
    </span>
  );
}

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
 * Who bears the money, as a proportion. Deliberately monochrome — every colour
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

/* ── Trends ───────────────────────────────────────────────────────────────── */

/**
 * A daily series as flat columns on a baseline. Every day in the period gets a
 * column, including the empty ones — a gap in the middle of a week is
 * information, and dropping it would redraw the shape of the trend.
 *
 * A day with no activity still draws a 1px stub so the axis reads as an axis.
 */
export function DayBars({
  series,
  height = 26,
  tone = "ink",
  format,
  scaleTo,
  className,
}: {
  series: DaySeries;
  height?: number;
  tone?: "ink" | "info" | "warn";
  /** Formats the per-day value in the hover title, e.g. as rupees. */
  format?: (n: number) => string;
  /**
   * Draw against this maximum instead of the series' own peak. Two series that
   * sit side by side — admissions and discharges — must share a scale, or one
   * bed leaving on a quiet day draws the same column as five arriving.
   */
  scaleTo?: number;
  className?: string;
}) {
  const peak = series.points.reduce((m, p) => Math.max(m, p.value), 0);
  const max = Math.max(scaleTo ?? 0, peak);
  const fill = tone === "info" ? "bg-info" : tone === "warn" ? "bg-warn" : "bg-ink-2";
  const show = (n: number) => (format ? format(n) : String(n));

  return (
    <span
      className={cn("flex items-end gap-[2px]", className)}
      style={{ height }}
      role="img"
      aria-label={`${series.total} across ${series.points.length} days`}
    >
      {series.points.map((p) => {
        const h = max <= 0 ? 0 : Math.round((p.value / max) * (height - 2));
        return (
          <span
            key={p.key}
            title={`${p.key} · ${show(p.value)}`}
            // Capped width: with a seven-day range an uncapped flex column
            // would be ninety pixels of solid ink and read as a block, not a bar.
            className="flex h-full min-w-[3px] max-w-[16px] flex-1 items-end"
          >
            <span
              className={cn("block w-full", p.value > 0 ? fill : "bg-line-2")}
              style={{ height: p.value > 0 ? Math.max(2, h) : 1 }}
            />
          </span>
        );
      })}
    </span>
  );
}

/** Caption strip under a trend: what it counts, its span, and its peak. */
export function TrendCaption({
  left,
  right,
}: {
  left: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="mt-1 flex items-baseline justify-between gap-3 text-[10.5px] leading-none text-ink-3">
      <span className="truncate">{left}</span>
      {right && <span className="tnum shrink-0">{right}</span>}
    </div>
  );
}

/* ── Panel furniture ──────────────────────────────────────────────────────── */

/** A panel title with its basis spelled out beside it — never a bare noun. */
export function PanelTitle({ title, note }: { title: string; note?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <h2 className="shrink-0 text-[12px] font-semibold tracking-[-0.005em] text-ink">{title}</h2>
      {note && <span className="truncate text-[11px] text-ink-3">{note}</span>}
    </div>
  );
}

/** Sub-heading inside a panel that holds two or three related tables. */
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
        "flex h-7 items-center justify-between gap-2 border-b border-line bg-surface-3/60 px-2.5",
        className
      )}
    >
      <span className="microlabel">{title}</span>
      {right && <span className="tnum text-[11px] text-ink-3">{right}</span>}
    </div>
  );
}

/**
 * The line a panel shows instead of a figure it cannot derive. Never a blank
 * space: a panel with nothing in it still has to say what would put something
 * there.
 */
export function NoData({ children }: { children: React.ReactNode }) {
  return <p className="px-2.5 py-3 text-[11.5px] leading-snug text-ink-3">{children}</p>;
}

/** A backlog count — the figure a department is actually chased about. */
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
    <div className="flex items-baseline justify-between gap-2 py-[5px] text-[12px] leading-snug">
      <span className="min-w-0 truncate text-ink-2">{label}</span>
      <span className="flex shrink-0 items-baseline gap-2">
        <Meter
          segments={[{ value, className: value > 0 ? "bg-warn" : "bg-ok", label }]}
          total={of}
          className="w-[56px] self-center"
        />
        <span
          className={cn(
            "tnum w-8 text-right text-[13px] font-semibold",
            value > 0 ? "text-warn" : "text-ink-3"
          )}
        >
          {value}
        </span>
      </span>
    </div>
  );
}

/** Em dash for a figure that has no basis yet — never 0, never NaN. */
export const NIL = "–";

/** One decimal, or the em dash when there was nothing to average. */
export function oneDp(n: number | null): string {
  return n === null ? NIL : n.toFixed(1);
}
