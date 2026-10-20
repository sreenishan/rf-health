import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Bespoke chrome for the clinical screens — the doctor's consultation and ward
 * chart, and the nurse's queue and ward chart. Everything here composes the
 * shared primitives; nothing re-implements one.
 *
 * The section-band classes below deliberately restyle `<TemplateForm>` and
 * `<TemplateView>` from the outside with descendant selectors. That renderer is
 * shared and frozen, and it must stay the single generic renderer for all four
 * specialty templates — so the clinical note earns its structure here, in one
 * place, rather than by growing per-specialty markup.
 */

/* ── Instrument figures ──────────────────────────────────────────────────── */

/**
 * A figure meant to be read across a room: large, tabular, with its caption
 * receding to a micro-label and its unit riding small alongside. `Stat` stays
 * the right choice for a record header; this is for a gauge.
 */
export function Figure({
  label,
  value,
  unit,
  hint,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  hint?: string;
  tone?: "default" | "ok" | "info" | "warn" | "critical";
}) {
  return (
    <div className="min-w-0">
      <div className="microlabel">{label}</div>
      <div className="mt-1 flex items-baseline gap-1">
        <span
          className={cn(
            "tnum text-[19px] font-semibold leading-none tracking-[-0.02em]",
            tone === "ok" && "text-ok",
            tone === "info" && "text-info",
            tone === "warn" && "text-warn",
            tone === "critical" && "text-critical",
            tone === "default" && "text-ink"
          )}
        >
          {value}
        </span>
        {unit && <span className="text-[11px] font-medium leading-none text-ink-3">{unit}</span>}
      </div>
      {hint && <div className="mt-1 whitespace-nowrap text-[11px] leading-none text-ink-3">{hint}</div>}
    </div>
  );
}

/** A hairline between two groups of figures inside a strip. */
export function FigureDivider() {
  return <span aria-hidden className="h-7 w-px shrink-0 bg-line" />;
}

/* ── Clinical note bands ─────────────────────────────────────────────────── */

/**
 * `<TemplateForm>` emits `section > h3 + div.grid`. Banding those headers — a
 * tinted full-bleed strip that sticks under the app header while its own
 * section is on screen — is what turns one endless column of fields into a note
 * a consultant can land on "Examination" in. Descendant selectors out-specify
 * the renderer's own utilities, so nothing in the shared component changes.
 *
 * Use inside a panel whose body carries no padding.
 */
const BAND =
  "[&_section>h3]:sticky [&_section>h3]:top-[52px] [&_section>h3]:z-10 [&_section>h3]:mb-0 " +
  "[&_section>h3]:flex [&_section>h3]:items-center [&_section>h3]:justify-between " +
  "[&_section>h3]:border-y [&_section>h3]:border-line [&_section>h3]:bg-surface-3 " +
  "[&_section>h3]:px-3.5 [&_section>h3]:py-[7px] [&_section>h3]:text-[11px] " +
  "[&_section>h3]:tracking-[0.07em] [&_section>h3]:text-ink-2 " +
  "[&_section:first-child>h3]:border-t-0";

export function NoteBands({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // The renderer spaces its sections with `space-y`; the bands own the
        // rhythm here instead, so that margin is cancelled.
        "[&_section]:my-0 [&_section]:border-t-0 [&_section]:pt-0",
        BAND,
        // The field block. Roomier row rhythm than a filing form — this one is
        // typed into while a patient is talking.
        "[&_section>div]:gap-y-4 [&_section>div]:px-3.5 [&_section>div]:py-4",
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * The same bands over a signed note. No stickiness: a signed note is a document
 * read top to bottom, and several of them stack on the inpatient chart.
 */
export function NoteReadBands({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "[&_section]:my-0",
        "[&_section>h4]:mb-0 [&_section>h4]:border-y [&_section>h4]:border-line",
        "[&_section>h4]:bg-surface-3 [&_section>h4]:px-3.5 [&_section>h4]:py-[6px]",
        "[&_section>h4]:text-[11px] [&_section>h4]:tracking-[0.07em] [&_section>h4]:text-ink-2",
        "[&_section:first-child>h4]:border-t-0",
        "[&_section>dl]:gap-y-3 [&_section>dl]:px-3.5 [&_section>dl]:py-3",
        "[&_dt]:text-[10px] [&_dt]:font-semibold [&_dt]:uppercase [&_dt]:tracking-[0.06em]",
        "[&_dd]:mt-0.5 [&_dd]:text-[12.5px] [&_dd]:leading-[1.5]",
        className
      )}
    >
      {children}
    </div>
  );
}

/**
 * The bar a long note ends on. It sticks to the bottom of the viewport while
 * the note is being written, so the primary action is never a scroll away, and
 * carries the consequence of pressing it in plain words on the left.
 *
 * A sticky bar is marked `data-sticky-action-bar`: while one is on the page
 * the toast stack rises clear of it, so a toast that stays never sits over
 * the Sign buttons (UI-10, globals.css).
 */
export function NoteActionBar({
  note,
  children,
  sticky = true,
}: {
  note: React.ReactNode;
  children: React.ReactNode;
  sticky?: boolean;
}) {
  return (
    <div
      data-sticky-action-bar={sticky ? "" : undefined}
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-b-[5px]",
        "border-t border-line bg-surface-3 px-3.5 py-2.5",
        sticky && "sticky bottom-0 z-10"
      )}
    >
      <p className="flex items-center gap-1.5 text-[11px] leading-snug text-ink-3">{note}</p>
      <div className="flex flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

/** The hairline that separates a destructive-feeling final action from the rest. */
export function ActionSplit() {
  return <span aria-hidden className="mx-0.5 h-5 w-px bg-line-2" />;
}

/* ── Order pad ───────────────────────────────────────────────────────────── */

/**
 * What has been raised reads as a list on white; what raises another sits in a
 * tinted well beneath it. The split is the whole point of an order pad — a
 * consultant should never have to work out which half of the panel is a record
 * and which half is an input.
 */
export function PadList({ children }: { children: React.ReactNode }) {
  return <ul className="divide-y divide-line">{children}</ul>;
}

export function PadRow({
  index,
  children,
  className,
}: {
  index?: number;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <li className={cn("flex gap-2.5 px-3 py-2", className)}>
      {index !== undefined && (
        <span className="microlabel w-3.5 shrink-0 pt-[3px] text-right tnum">{index}</span>
      )}
      <div className="min-w-0 flex-1">{children}</div>
    </li>
  );
}

/** The tinted well an order is raised from. */
export function RaiseBlock({
  title,
  children,
  action,
}: {
  title: string;
  children: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <div className="rounded-b-[5px] border-t border-line bg-surface-3 px-[20px] py-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="microlabel">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

/** A quiet line where a table would be overkill — a rail panel with nothing in it. */
export function PadEmpty({ children }: { children: React.ReactNode }) {
  return <p className="px-3 py-3 text-[12px] leading-snug text-ink-3">{children}</p>;
}

/** The prescribing shorthand — 1-0-1, SOS, STAT — set as a token, not prose. */
export function SigToken({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded border border-line bg-surface-3 px-1.5 py-px text-[11px] font-medium tnum text-ink-2">
      {children}
    </span>
  );
}
