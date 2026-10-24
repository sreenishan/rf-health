import * as React from "react";
import { cn } from "@/lib/utils";
import { FIGURE_TONE } from "./stat";

/**
 * Ledger rows: the lines of a settlement stack, read top to bottom as one sum. One shared piece for the billing
 * (`billing/_lib/figures.tsx`) and insurance (`insurance/_lib/ui.tsx`) copies (WAVE-PLAN section 12, Wave 6).
 *
 * API
 *  <LedgerRow label="Patient share" value={inr(x)} variant="sub" />
 *    label    ReactNode (the step's words, e.g. "Less: advance received")
 *    value    ReactNode, already formatted (inr() and the sign live with the caller; nothing here computes)
 *    variant  "line" (default: a plain line)
 *             | "less" (a deduction; drawn as a line, the label says "Less:")
 *             | "sub" (the subtotal it lands on: hairline above, semibold)
 *             | "note" (an indented quiet note explaining part of a figure above)
 *             | "total" (the terminal number: a 2px rule above, a micro-label and a large figure)
 *    tone     "default" | "warn" | "ok" | "critical" (the value's colour; default keeps each variant's own ink)
 *    className  extra classes on the row
 *
 * Markup: a `div` with two `span`s (label, then value), as both copies. Server-compatible: no "use client".
 */

export type LedgerVariant = "line" | "less" | "sub" | "note" | "total";
export type LedgerTone = "default" | "warn" | "ok" | "critical";

export function LedgerRow({
  label,
  value,
  variant = "line",
  tone = "default",
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  variant?: LedgerVariant;
  tone?: LedgerTone;
  className?: string;
}) {
  const toneClass = tone === "default" ? null : FIGURE_TONE[tone];

  if (variant === "note") {
    return (
      <div
        className={cn(
          "flex items-baseline justify-between gap-[10px] pb-[4px] pl-[10px] text-micro leading-snug text-ink-3",
          className
        )}
      >
        <span className="min-w-0">{label}</span>
        <span className={cn("tnum shrink-0", toneClass)}>{value}</span>
      </div>
    );
  }

  if (variant === "total") {
    return (
      <div
        className={cn(
          "mt-[6px] flex items-baseline justify-between gap-[10px] border-t-2 border-ink pt-[8px]",
          className
        )}
      >
        <span className="text-[10.5px] font-semibold uppercase leading-tight tracking-[0.07em] text-ink">{label}</span>
        <span
          className={cn(
            "tnum shrink-0 text-[21px] font-semibold leading-none tracking-[-0.03em]",
            toneClass ?? "text-ink"
          )}
        >
          {value}
        </span>
      </div>
    );
  }

  const sub = variant === "sub";
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-[10px] py-[5px] text-caption leading-snug",
        sub && "mt-[2px] border-t border-line-2 pt-[6px]",
        className
      )}
    >
      <span className={cn("min-w-0", sub ? "font-semibold text-ink" : "text-ink-2")}>{label}</span>
      <span
        className={cn("tnum shrink-0", sub && "text-body leading-snug font-semibold", toneClass ?? (sub ? "text-ink" : "text-ink-2"))}
      >
        {value}
      </span>
    </div>
  );
}
