import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Billing-local visual pieces.
 *
 * The shared primitives in @/components/ui carry the application's language and
 * every screen here uses them. These few extras carry the one thing the billing
 * desk needs that no other screen does: money set large enough to be read
 * across a counter, and the small ledger furniture that goes around it.
 *
 * Nothing here computes anything. Amounts arrive already formatted with `inr()`
 * so the arithmetic lives in @/lib/money and @/lib/billing alone.
 */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-2",
  warn: "text-warn",
  ok: "text-ok",
  critical: "text-critical",
} as const;

const FIGURE_SIZE = {
  /** The one number a clerk watches while posting. */
  xl: "text-[27px] leading-none tracking-[-0.03em]",
  lg: "text-[19px] leading-none tracking-[-0.02em]",
  md: "text-[16px] leading-none tracking-[-0.015em]",
} as const;

/**
 * A caption that recedes over a number that does not. Tabular by default —
 * every figure on these screens is one a reader compares against another.
 */
export function Figure({
  label,
  value,
  note,
  tone = "default",
  size = "lg",
  className,
}: {
  label: string;
  value: React.ReactNode;
  note?: React.ReactNode;
  tone?: keyof typeof FIGURE_TONE;
  size?: keyof typeof FIGURE_SIZE;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="microlabel">{label}</div>
      <div className={cn("tnum mt-1.5 font-semibold", FIGURE_SIZE[size], FIGURE_TONE[tone])}>
        {value}
      </div>
      {note && <div className="mt-1 text-[11px] leading-tight text-ink-3">{note}</div>}
    </div>
  );
}

/**
 * How the gross divides between payer and patient, as a proportion.
 *
 * Deliberately monochrome: every colour in this app carries a status meaning,
 * and who bears a charge is not a status. Dark is the patient's part — the part
 * the counter collects — on a light track that is the payer's.
 */
export function SplitBar({ payer, patient }: { payer: number; patient: number }) {
  const total = payer + patient;
  const payerPct = total > 0 ? (payer / total) * 100 : 0;
  return (
    <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-line">
      <div className="h-full bg-line-2" style={{ width: `${payerPct}%` }} />
      <div className="h-full flex-1 bg-ink" />
    </div>
  );
}

/**
 * One line of a settlement stack. The variants are the steps of the sum:
 * a plain line, a deduction, the subtotal it lands on, an indented note that
 * explains part of a figure above it, and the terminal number.
 */
export function LedgerRow({
  label,
  value,
  variant = "line",
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  variant?: "line" | "less" | "sub" | "note" | "total";
}) {
  if (variant === "note") {
    return (
      <div className="flex items-baseline justify-between gap-3 pb-1 pl-3 text-[11px] leading-snug text-ink-3">
        <span className="min-w-0">{label}</span>
        <span className="tnum shrink-0">{value}</span>
      </div>
    );
  }

  if (variant === "total") {
    return (
      <div className="mt-1.5 flex items-baseline justify-between gap-3 border-t-2 border-ink pt-2">
        <span className="text-[10.5px] font-semibold uppercase leading-tight tracking-[0.07em] text-ink">
          {label}
        </span>
        <span className="tnum shrink-0 text-[21px] font-semibold leading-none tracking-[-0.03em] text-ink">
          {value}
        </span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-3 py-[5px] text-[12px] leading-snug",
        variant === "sub" && "mt-0.5 border-t border-line-2 pt-1.5"
      )}
    >
      <span className={cn("min-w-0", variant === "sub" ? "font-semibold text-ink" : "text-ink-2")}>
        {label}
      </span>
      <span
        className={cn(
          "tnum shrink-0",
          variant === "sub" ? "text-[13.5px] font-semibold text-ink" : "text-ink-2"
        )}
      >
        {value}
      </span>
    </div>
  );
}

/**
 * Label/value line for the reference cards in the right rail — payer terms,
 * ward tariff, stay dates. Reads as a spec sheet: caption left, fact right,
 * hairline between, everything numeric on the same right edge.
 */
export function RailRow({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "warn" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[6px] text-[12px] leading-snug">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd
        className={cn(
          "tnum min-w-0 text-right font-medium",
          tone === "warn" ? "text-warn" : tone === "muted" ? "text-ink-3" : "text-ink"
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** The hairline-divided list the rail rows sit in. */
export function RailList({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}

/**
 * Field caption inside a compact tool — a table-head-weight label sitting on
 * its control. A real `<label>` immediately before the control it names, and
 * tied to it by `htmlFor`, the control's `id` (UI-34), so a screen reader
 * names the field by its caption. The id is unique on the page: a control
 * drawn once per row carries the row's id in it.
 */
export function Cap({
  htmlFor,
  children,
  className,
}: {
  htmlFor: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={cn("microlabel mb-1 block", className)}>
      {children}
    </label>
  );
}
