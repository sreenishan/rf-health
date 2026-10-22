import * as React from "react";
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * One scale for every figure: the released look of the dashboard (#20), Appointments (#21) and the OPD Queue
 * (#22). `StatValue` is the dashboard's headline figure, `FigureValue` its number, `StatCell` the OPD Queue's
 * figure cell and `Trend` the dashboard's change line. `Stat` and `StatStrip` (panel.tsx) take their value
 * classes from this scale.
 */

/** A figure's colour. A tone only where the state is worth seeing at a glance; words always say it too. */
export type FigureTone = "default" | "muted" | "quiet" | "info" | "ok" | "warn" | "critical";

export const FIGURE_TONE: Record<FigureTone, string> = {
  default: "text-ink",
  muted: "text-ink-2",
  quiet: "text-ink-3",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

/** The figure scale. Font size first, then line height (a line height before its size is dropped by cn()). */
export type FigureSize = "xs" | "sm" | "md" | "lg";

export const FIGURE_SIZE: Record<FigureSize, string> = {
  /** 15/20: a record-header or strip reading (Stat). */
  xs: "text-[15px] leading-[20px] tracking-[-0.01em]",
  /** 20/24: a count card (the Appointments summary). */
  sm: "text-[20px] leading-[24px] tracking-[-0.015em]",
  /** 22/28: a secondary figure. */
  md: "text-kpi-sm",
  /** 28/32: a headline figure. */
  lg: "text-kpi",
};

/** The number itself: tabular, semibold, sized and toned from the scale. */
export function FigureValue({
  value,
  unit,
  size = "lg",
  tone = "default",
  className,
}: {
  value: React.ReactNode;
  unit?: string;
  size?: FigureSize;
  tone?: FigureTone;
  className?: string;
}) {
  return (
    <span className={cn("break-words tnum font-semibold", FIGURE_SIZE[size], FIGURE_TONE[tone], className)}>
      {value}
      {unit && <span className="ml-[2px] text-[0.6em] font-medium text-ink-3">{unit}</span>}
    </span>
  );
}

/** One headline figure: a micro-label, the number, then one line of support. */
export function StatValue({
  label,
  value,
  unit,
  tone = "default",
  size = "lg",
  note,
  aside,
  icon,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  unit?: string;
  tone?: FigureTone;
  size?: FigureSize;
  note?: React.ReactNode;
  /** Beside the number: a progress bar, a sparkline, a trend. */
  aside?: React.ReactNode;
  /** A small icon at the label's right. */
  icon?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col", className)}>
      <div className="flex items-start justify-between gap-[8px]">
        <span className="microlabel min-w-0">{label}</span>
        {icon && (
          <span aria-hidden className="shrink-0 text-ink-3 [&_svg]:h-[15px] [&_svg]:w-[15px]">
            {icon}
          </span>
        )}
      </div>
      <div className="mt-[6px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
        <FigureValue value={value} unit={unit} size={size} tone={tone} />
        {aside}
      </div>
      {note && <div className="mt-[4px] text-label text-ink-3">{note}</div>}
    </div>
  );
}

/**
 * One cell of a figure card (a grid of cells with hairline gaps, as on the OPD Queue). Test hook: the `.microlabel`
 * holds exactly the label and its parent (this cell) holds the value and the note as direct children
 * (tests/casualty-acuity.spec.ts and opd-queue-redesign.spec.ts `figure()`).
 */
export function StatCell({
  label,
  icon,
  iconClassName,
  className,
  children,
  as: Tag = "li",
}: {
  label: string;
  /** A small icon in the top right corner; decorative (the label and the note say it in words). */
  icon?: React.ReactNode;
  /** The icon's colour, e.g. "text-info"; replaces the default text-ink-3. */
  iconClassName?: string;
  className?: string;
  children: React.ReactNode;
  as?: "li" | "div";
}) {
  return (
    <Tag className={cn("relative flex min-w-0 flex-col bg-surface px-[16px] py-[14px] sm:px-[18px]", className)}>
      {icon && (
        <span
          aria-hidden
          className={cn(
            "absolute right-[14px] top-[14px] text-ink-3 sm:right-[16px] [&_svg]:h-[15px] [&_svg]:w-[15px]",
            iconClassName
          )}
        >
          {icon}
        </span>
      )}
      <span className={cn("microlabel min-w-0", icon && "pr-[22px]")}>{label}</span>
      {children}
    </Tag>
  );
}

/** A change against a comparison figure, as an arrow and words ("up 3", "down 1", "no change"). */
export function Trend({
  current,
  previous,
  better,
  format = (n) => n.toLocaleString("en-IN"),
  suffix,
  className,
}: {
  current: number;
  previous: number;
  better?: "up" | "down";
  format?: (n: number) => string;
  /** After the words, e.g. "on yesterday". */
  suffix?: React.ReactNode;
  className?: string;
}) {
  const diff = current - previous;
  const dir = diff > 0 ? "up" : diff < 0 ? "down" : "flat";
  const Icon = dir === "up" ? ArrowUpRight : dir === "down" ? ArrowDownRight : Minus;
  const tone = dir === "flat" || !better ? "text-ink-2" : dir === better ? "text-ok" : "text-critical";
  return (
    <span className={cn("inline-flex items-center gap-[3px] whitespace-nowrap text-label font-medium", tone, className)}>
      <Icon size={13} strokeWidth={2.25} aria-hidden />
      <span>{dir === "flat" ? "no change" : `${dir} ${format(Math.abs(diff))}`}</span>
      {suffix && <span className="font-normal text-ink-3">{suffix}</span>}
    </span>
  );
}
