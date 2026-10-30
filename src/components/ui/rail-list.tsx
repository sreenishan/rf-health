import * as React from "react";
import { cn } from "@/lib/utils";
import { FIGURE_TONE, type FigureTone } from "./stat";

/**
 * Rail lists: the label/value "spec sheet" of a page's side rail (payer terms, stay dates, what was ordered and
 * who released it). One shared piece for the seven area copies (WAVE-PLAN section 12): billing, insurance, lab,
 * pharmacy, radiology and MRD (`*_lib/ui.tsx`, `billing/_lib/figures.tsx`) and the patient record's rail.
 *
 * API
 *  - `RailList`: a `<dl>` with hairlines between its rows. `className` and any `data-*` / aria attribute pass
 *    through (e.g. `<RailList data-entered-by className="mt-[6px] border-y border-line">`).
 *  - `RailRow`: one `<div><dt>label</dt><dd>value</dd></div>` line, caption left, fact right on one right edge.
 *      label   ReactNode (a caption, or a drug name on the pharmacy rails)
 *      value   ReactNode (text, a figure, a chip)
 *      tone    "default" | "warn" | "ok" | "critical" | "muted" (the value's colour; muted also drops the weight)
 *      size    "sm" (default: the area rails, 12px caption and value)
 *              | "md" (the patient record: micro-label caption over a 13px value, 8px rows)
 *      wrap    "value" (default: the value wraps, the label holds) | "label" (a long label against a short value)
 *      className  extra classes on the row
 *  - `RailBlock`: a fact that needs its own lines (an address, a consent line, an allergy list) inside the same
 *    `<dl>`: caption above, content below. `size` as RailRow (default "sm"); `data-*` attributes pass through.
 *
 * Test hooks kept from every copy: a `dl` holding `div > dt + dd` (tests/support/ui.ts reads a `dt` and its
 * following `dd`). Rows only ever sit inside a `dl` (a RailList, or a caller's own `<dl>`).
 * Server-compatible: no "use client", no hooks.
 */

export type RailTone = "default" | "warn" | "ok" | "critical" | "muted";
export type RailSize = "sm" | "md";

/** A rail value's colour, on the figure scale's tones (stat.tsx). */
const VALUE_TONE: Record<RailTone, FigureTone> = {
  default: "default",
  warn: "warn",
  ok: "ok",
  critical: "critical",
  muted: "quiet",
};

/** The hairline-divided list the rail rows sit in. */
export function RailList({
  children,
  className,
  ...rest
}: {
  children: React.ReactNode;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDListElement>, "className" | "children">) {
  return (
    <dl {...rest} className={cn("divide-y divide-line", className)}>
      {children}
    </dl>
  );
}

/** One label/value line of a rail: caption left, fact right, everything numeric on the same right edge.
 *  A value with no spaces (a policy number) may break inside a word with `breakAnywhere` (the four Policy no.
 *  rows), so it stays inside the 320px rail; pass it through RefUnits so it breaks after a "/" first. Without
 *  it a value wraps between words only, as released before waves 5 to 7. */
export function RailRow({
  label,
  value,
  tone = "default",
  size = "sm",
  wrap = "value",
  breakAnywhere = false,
  className,
}: {
  label: React.ReactNode;
  value: React.ReactNode;
  tone?: RailTone;
  size?: RailSize;
  wrap?: "value" | "label";
  /** The value may break inside a word (a long policy number with no spaces). Off by default. */
  breakAnywhere?: boolean;
  className?: string;
}) {
  const md = size === "md";
  return (
    <div
      className={cn(
        "flex items-baseline justify-between gap-[12px]",
        md ? "py-[8px]" : "py-[6px] text-caption leading-snug",
        className
      )}
    >
      <dt className={cn(wrap === "label" ? "min-w-0" : "shrink-0", md ? "microlabel" : "text-ink-3")}>{label}</dt>
      <dd
        className={cn(
          "tnum text-right",
          wrap === "label" ? "shrink-0" : "min-w-0",
          breakAnywhere && "wrap-anywhere",
          md && "text-body-sm leading-snug",
          tone !== "muted" && "font-medium",
          FIGURE_TONE[VALUE_TONE[tone]]
        )}
      >
        {value}
      </dd>
    </div>
  );
}

/** A rail fact on its own lines: the caption above, the content below, in the same list as the rows. */
export function RailBlock({
  label,
  children,
  size = "sm",
  className,
  ...rest
}: {
  label: React.ReactNode;
  children: React.ReactNode;
  size?: RailSize;
  className?: string;
} & Omit<React.HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  const md = size === "md";
  return (
    <div {...rest} className={cn(md ? "py-[8px]" : "py-[6px]", className)}>
      <dt className={md ? "microlabel" : "text-caption leading-snug text-ink-3"}>{label}</dt>
      <dd className={cn("mt-[4px] text-ink", md ? "text-body-sm leading-snug" : "text-caption leading-snug")}>
        {children}
      </dd>
    </div>
  );
}
