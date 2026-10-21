import * as React from "react";
import Link from "next/link";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { LinkPending } from "./period-pending";

/**
 * The dashboard's shared pieces. Every panel on the dashboard is built from
 * these, so cards, titles, figures, pills and bars look and behave the same
 * everywhere. Presentation only: nothing here reads data or decides a
 * threshold; a panel passes in what it already computed.
 *
 * Tokens (globals.css): rounded-card / rounded-control / rounded-chip,
 * p-gutter / p-gutter-sm, gap-stack / gap-section, text-page-title,
 * text-section-title, text-card-title, text-kpi, text-kpi-sm, text-body,
 * text-label, text-micro, shadow-card / shadow-card-hover. The design note
 * for the panels is in .harness/dashboard/DESIGN.md.
 */

/* ── Tones ──────────────────────────────────────────────────────────────── */

/**
 * Status tones. Colour is never the only signal: whatever wears a tone also
 * carries a word, an icon or a shape that says the same thing.
 */
export type DashTone = "neutral" | "info" | "ok" | "warn" | "critical" | "done" | "clean";

export const TONE_TEXT: Record<DashTone, string> = {
  neutral: "text-ink-2",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
  done: "text-done",
  clean: "text-clean",
};

/** Soft ground, hairline border and text, for pills and icon tiles. */
export const TONE_SOFT: Record<DashTone, string> = {
  neutral: "border-line bg-surface-3 text-ink-2",
  info: "border-info-border bg-info-soft text-info",
  ok: "border-ok-border bg-ok-soft text-ok",
  warn: "border-warn-border bg-warn-soft text-warn",
  critical: "border-critical-border bg-critical-soft text-critical",
  done: "border-done-border bg-done-soft text-done",
  clean: "border-clean-border bg-clean-soft text-clean",
};

/** Solid fill, for dots and bar segments. */
export const TONE_FILL: Record<DashTone, string> = {
  neutral: "bg-ink-3",
  info: "bg-info",
  ok: "bg-ok",
  warn: "bg-warn",
  critical: "bg-critical",
  done: "bg-done",
  clean: "bg-clean",
};

/* ── Surfaces ───────────────────────────────────────────────────────────── */

/**
 * The one card surface: white, hairline border, faint navy shadow, 12px
 * radius. `overflow-clip` keeps rows inside the rounded corners without
 * making the card a scroll container (no nested scrollbars). `interactive`
 * is for a card that is itself one link: it lifts a step on hover.
 */
export function DashCard({
  as: Tag = "section",
  className,
  interactive = false,
  children,
  ...rest
}: {
  as?: "section" | "div" | "article" | "li";
  className?: string;
  interactive?: boolean;
  children: React.ReactNode;
} & Omit<React.HTMLAttributes<HTMLElement>, "className" | "children">) {
  return (
    <Tag
      className={cn(
        "min-w-0 overflow-clip rounded-card border border-line bg-surface shadow-card",
        interactive && "hover:border-line-2 hover:shadow-card-hover",
        className
      )}
      {...rest}
    >
      {children}
    </Tag>
  );
}

/**
 * A card's header row: title (with its basis beside it) on the left, one
 * action on the right. The action stays on the title row and the note drops
 * under the title when the card is narrow.
 */
export function CardHeader({
  title,
  note,
  id,
  as,
  action,
  leading,
  className,
}: {
  title: string;
  note?: React.ReactNode;
  id?: string;
  as?: "h2" | "h3";
  action?: React.ReactNode;
  /** A small icon or dot before the title. */
  leading?: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={cn(
        "flex min-h-[52px] flex-wrap items-center gap-x-[12px] gap-y-[6px] border-b border-line px-gutter-sm py-[12px] sm:px-gutter",
        className
      )}
    >
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      <SectionTitle title={title} note={note} id={id} as={as} />
      {action && <div className="ml-auto flex shrink-0 flex-wrap items-center gap-[6px]">{action}</div>}
    </header>
  );
}

/**
 * A page section's heading, outside any card ("Right now", "Work queues",
 * "Activity"): a 15px title, its basis in quiet text, and controls on the
 * right that wrap under it on a narrow screen.
 */
export function SectionHeader({
  title,
  note,
  id,
  actions,
  className,
}: {
  title: string;
  note?: React.ReactNode;
  id?: string;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-[12px] flex flex-wrap items-end justify-between gap-x-[16px] gap-y-[10px]", className)}>
      <div className="flex min-w-0 flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[10px]">
        <h2 id={id} className="text-section-title font-semibold text-ink">
          {title}
        </h2>
        {note && <span className="text-label text-ink-3">{note}</span>}
      </div>
      {actions && <div className="flex min-w-0 flex-wrap items-center gap-[8px]">{actions}</div>}
    </div>
  );
}

/**
 * A panel or section title with its basis. It takes the header's free width
 * (so the panel's action stays on the title row) and the note drops under the
 * title on a phone, or wherever it does not fit beside it.
 */
export function SectionTitle({
  title,
  note,
  as: Heading = "h2",
  id,
}: {
  title: string;
  note?: React.ReactNode;
  as?: "h2" | "h3";
  id?: string;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-[150px] flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[8px]">
      <Heading id={id} className="text-card-title font-semibold text-ink">
        {title}
      </Heading>
      {note && <span className="text-label text-ink-3">{note}</span>}
    </div>
  );
}

/* ── Links ──────────────────────────────────────────────────────────────── */

/** The link a card header carries: "Open queue →". 32px tall, 40px on touch. */
export function PanelLink({
  href,
  children,
  className,
}: {
  href: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex min-h-[32px] items-center gap-[4px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px]",
        className
      )}
    >
      {children}
      <ArrowRight size={13} strokeWidth={2} aria-hidden />
    </Link>
  );
}

/** An inline text link in the accent colour, for quiet lines and footers. */
export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("font-medium text-accent underline-offset-2 hover:underline", className)}>
      {children}
    </Link>
  );
}

/* ── Empty states ───────────────────────────────────────────────────────── */

/** What a block says when it has nothing to list, with the next step beside it. */
export function QuietLine({
  children,
  action,
  className,
}: {
  children: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-gutter-sm py-[14px] text-[13px] text-ink-3 sm:px-gutter",
        className
      )}
    >
      <span>{children}</span>
      {action}
    </p>
  );
}

/**
 * A compact empty state inside a card: an icon tile, one line of title, one
 * sentence and the next step. For a list that is empty as a normal state
 * ("Nobody is still to arrive"), not for an error.
 */
export function DashEmpty({
  icon,
  title,
  message,
  action,
  className,
}: {
  icon?: React.ReactNode;
  title: string;
  message?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-start gap-[12px] px-gutter-sm py-[16px] sm:px-gutter", className)}>
      {icon && (
        <span
          aria-hidden
          className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-3 text-ink-3 [&_svg]:h-[16px] [&_svg]:w-[16px]"
        >
          {icon}
        </span>
      )}
      <div className="min-w-0">
        <p className="text-body font-medium text-ink">{title}</p>
        {message && <p className="mt-[2px] text-label text-ink-3">{message}</p>}
        {action && <div className="mt-[8px]">{action}</div>}
      </div>
    </div>
  );
}

/** A grey block standing in for content that is still loading. */
export function Skeleton({ className }: { className?: string }) {
  return <span aria-hidden className={cn("block rounded-chip bg-skeleton", className)} />;
}

/* ── Figures ────────────────────────────────────────────────────────────── */

/**
 * One headline figure: a micro-label, the number, then one line of support.
 * The number carries a tone only when the state is worth seeing at a glance,
 * and the note (or label) always says the same thing in words.
 */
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
  tone?: "default" | "muted" | "ok" | "warn" | "critical";
  size?: "lg" | "md";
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
        <span
          className={cn(
            "break-words tnum font-semibold",
            size === "lg" ? "text-kpi" : "text-kpi-sm",
            tone === "default" && "text-ink",
            tone === "muted" && "text-ink-2",
            tone === "ok" && "text-ok",
            tone === "warn" && "text-warn",
            tone === "critical" && "text-critical"
          )}
        >
          {value}
          {unit && <span className="ml-[2px] text-[0.6em] font-medium text-ink-3">{unit}</span>}
        </span>
        {aside}
      </div>
      {note && <div className="mt-[4px] text-label text-ink-3">{note}</div>}
    </div>
  );
}

/**
 * A change against a comparison figure, as an arrow and words: "up 3",
 * "down 1", "no change". Both numbers are the panel's own; this only prints
 * their difference. Neutral by default (more admissions is neither good nor
 * bad); pass `better` when a direction really is good news.
 */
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

/* ── Pills and counts ───────────────────────────────────────────────────── */

/**
 * A status as a word on a soft ground, with a dot or an icon so it has a
 * shape as well as a colour. Use for "Overdue", "Critical", "Red: immediate".
 */
export function StatusPill({
  tone = "neutral",
  icon,
  dot = !icon,
  children,
  className,
}: {
  tone?: DashTone;
  icon?: React.ReactNode;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[5px] whitespace-nowrap rounded-chip border px-[7px] py-[2px] text-micro font-semibold [&_svg]:h-[12px] [&_svg]:w-[12px]",
        TONE_SOFT[tone],
        className
      )}
    >
      {icon ? <span aria-hidden className="flex">{icon}</span> : dot && <span aria-hidden className={cn("h-[6px] w-[6px] rounded-full", TONE_FILL[tone])} />}
      {children}
    </span>
  );
}

/**
 * A count at the end of a queue row. Tabular, at least 28px wide so a column
 * of them aligns. `label`, when given, is what a screen reader hears instead
 * of the bare number ("3 overdue"): a generic span cannot carry an
 * aria-label, so it is read from visually hidden text.
 */
export function CountBadge({
  count,
  tone = "neutral",
  label,
  className,
}: {
  count: number;
  tone?: DashTone;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[24px] min-w-[28px] items-center justify-center rounded-chip border px-[7px] text-label font-semibold tnum",
        count === 0 ? "border-line bg-surface-3 text-ink-3" : TONE_SOFT[tone],
        className
      )}
    >
      {label && <span className="sr-only">{label}</span>}
      <span aria-hidden={label ? true : undefined}>{count.toLocaleString("en-IN")}</span>
    </span>
  );
}

/* ── Proportions ────────────────────────────────────────────────────────── */

export type ProgressSegment = { value: number; tone: DashTone; label: string };

/**
 * A proportion as a thin rounded bar on a neutral track, one or more
 * segments. An empty total draws an honest empty track. Announced as one
 * image with its words ("occupied 24, discharge pending 2 of 42"), so the
 * colours never have to speak for themselves.
 */
export function Progress({
  segments,
  total,
  label,
  size = "md",
  className,
}: {
  segments: ProgressSegment[];
  total: number;
  /** Overrides the generated description. */
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const pct = (n: number) => (total <= 0 ? 0 : Math.min(100, Math.max(0, (n / total) * 100)));
  const described =
    label ??
    (total > 0
      ? `${segments.filter((s) => s.value > 0).map((s) => `${s.label} ${s.value}`).join(", ") || "none"} of ${total}`
      : "nothing to show");
  return (
    <span
      role="img"
      aria-label={described}
      className={cn(
        "flex w-full overflow-hidden rounded-full bg-line",
        size === "sm" ? "h-[4px]" : "h-[6px]",
        className
      )}
    >
      {segments.map((s, i) =>
        s.value > 0 ? (
          <span key={i} className={cn("block h-full", TONE_FILL[s.tone])} style={{ width: `${pct(s.value)}%` }} />
        ) : null
      )}
    </span>
  );
}

/* ── Controls ───────────────────────────────────────────────────────────── */

/**
 * A row of links that pick one of a few views (Today, Yesterday, 7 days,
 * 30 days). A <nav> with its own name; the current one carries
 * aria-current="page" and a raised white ground, so it is not shown by
 * colour alone. `pendingIndicator`: the pressed link shows a small spinner
 * while its page loads (and tells an enclosing ActivityRegion it is busy).
 */
export function SegmentedNav({
  label,
  items,
  pendingIndicator = false,
  className,
}: {
  label: string;
  items: { href: string; label: string; current?: boolean }[];
  pendingIndicator?: boolean;
  className?: string;
}) {
  return (
    <nav aria-label={label} className={cn("inline-flex max-w-full", className)}>
      <ul className="flex flex-wrap gap-[2px] rounded-control border border-line bg-surface-2 p-[2px]">
        {items.map((it) => (
          <li key={it.href + it.label}>
            <Link
              href={it.href}
              aria-current={it.current ? "page" : undefined}
              className={cn(
                "inline-flex h-[30px] items-center rounded-[6px] px-[10px] text-label font-medium whitespace-nowrap pointer-coarse:h-[36px]",
                it.current
                  ? "bg-surface text-ink shadow-card ring-1 ring-line-2"
                  : "text-ink-2 hover:bg-surface hover:text-ink"
              )}
            >
              {it.label}
              {pendingIndicator && <LinkPending id={it.href} />}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/* ── Layout ─────────────────────────────────────────────────────────────── */

/**
 * A responsive grid of equal cards, measured on the dashboard's own column
 * (the page sets @container/dash). `min` is the narrowest a card may get
 * before the grid drops a column. auto-fit: the cards share the row, so a
 * row of six never leaves empty tracks on a wide screen.
 */
export function CardGrid({
  children,
  min = 220,
  className,
  as: Tag = "div",
}: {
  children: React.ReactNode;
  min?: number;
  className?: string;
  as?: "div" | "ul";
}) {
  return (
    <Tag
      className={cn("grid gap-stack", className)}
      style={{ gridTemplateColumns: `repeat(auto-fit, minmax(min(100%, ${min}px), 1fr))` }}
    >
      {children}
    </Tag>
  );
}
