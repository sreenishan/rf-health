import * as React from "react";
import { cn } from "@/lib/utils";
import { StatValue, type FigureTone } from "@/components/ui/stat";
import { NoteBandOffset } from "./note-band-offset";

/**
 * Bespoke chrome for the clinical screens: the doctor's consultation and ward
 * chart, and the nurse's queue and ward chart. Everything here composes the
 * shared primitives (`@/components/ui/*`); nothing re-implements one. Sizes are
 * in px or design tokens (the root font is 13px).
 *
 * The section-band classes below deliberately restyle `<TemplateForm>` and
 * `<TemplateView>` from the outside with descendant selectors. That renderer is
 * shared, and it must stay the single generic renderer for all the specialty
 * templates, so the clinical note earns its structure here, in one place,
 * rather than by growing per-specialty markup.
 */

/* ── Figures ─────────────────────────────────────────────────────────────── */

/**
 * Deprecated: the local figure is replaced by the shared `StatValue` / `Stat`
 * (`@/components/ui/stat`, `@/components/ui/panel`; WAVE-PLAN section 12). Kept
 * as a thin adapter over `StatValue` only while the nurse screens still import
 * it; new code uses `StatValue` (or `StatCell` + `FigureValue`) directly.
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
  tone?: Extract<FigureTone, "default" | "ok" | "info" | "warn" | "critical">;
}) {
  return <StatValue label={label} value={value} unit={unit} note={hint} tone={tone} size="sm" />;
}

/** A hairline between two groups of figures inside a strip. */
export function FigureDivider() {
  return <span aria-hidden className="h-[28px] w-px shrink-0 bg-line" />;
}

/* ── Clinical note bands ─────────────────────────────────────────────────── */

/**
 * `<TemplateForm>` emits `section > h3 + div.grid`. Banding those headers (a
 * tinted full-bleed strip that sticks while its own section is on screen) is
 * what turns one endless column of fields into a note a consultant can land on
 * "Examination" in. Descendant selectors out-specify the renderer's own
 * utilities, so nothing in the shared component changes.
 *
 * UI-35: a band sticks where the pinned chrome above it ends (`--note-band-top`,
 * kept by NoteBandOffset: under the app header, or under the patient banner
 * while the banner is pinned), one layer below the banner, so the two never
 * collide. Use inside a panel whose body carries no padding.
 */
const BAND =
  "[&_section>h3]:sticky [&_section>h3]:top-[var(--note-band-top,61px)] [&_section>h3]:z-[9] [&_section>h3]:mb-0 " +
  "[&_section>h3]:flex [&_section>h3]:items-center [&_section>h3]:justify-between " +
  "[&_section>h3]:border-y [&_section>h3]:border-line [&_section>h3]:bg-surface-3 " +
  "[&_section>h3]:px-gutter [&_section>h3]:py-[8px] [&_section>h3]:text-micro " +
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
        // The field block. Roomier row rhythm than a filing form: this one is
        // typed into while a patient is talking.
        "[&_section>div]:gap-y-[16px] [&_section>div]:px-gutter [&_section>div]:py-[16px]",
        className
      )}
    >
      <NoteBandOffset />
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
        "[&_section>h4]:bg-surface-3 [&_section>h4]:px-gutter [&_section>h4]:py-[6px]",
        "[&_section>h4]:text-micro [&_section>h4]:tracking-[0.07em] [&_section>h4]:text-ink-2",
        "[&_section:first-child>h4]:border-t-0",
        "[&_section>dl]:gap-y-[12px] [&_section>dl]:px-gutter [&_section>dl]:py-[12px]",
        "[&_dt]:text-micro [&_dt]:font-semibold [&_dt]:uppercase [&_dt]:tracking-[0.06em]",
        "[&_dd]:mt-[2px] [&_dd]:text-body-sm [&_dd]:leading-[1.5]",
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
        "flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px]",
        "border-t border-line bg-surface-3 px-gutter py-[12px]",
        sticky && "sticky bottom-0 z-10"
      )}
    >
      <p className="flex min-w-0 items-center gap-[6px] text-caption text-ink-3">{note}</p>
      <div className="flex flex-wrap items-center gap-[8px]">{children}</div>
    </div>
  );
}

/** The hairline that separates a destructive-feeling final action from the rest. */
export function ActionSplit() {
  return <span aria-hidden className="mx-[2px] h-[20px] w-px bg-line-2" />;
}

/* ── Order pad ───────────────────────────────────────────────────────────── */

/**
 * What has been raised reads as a list on white; what raises another sits in a
 * tinted well beneath it. The split is the whole point of an order pad: a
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
    <li className={cn("flex gap-[10px] px-gutter py-[10px]", className)}>
      {index !== undefined && (
        <span className="microlabel w-[14px] shrink-0 pt-[3px] text-right tnum">{index}</span>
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
    <div className="border-t border-line bg-surface-3 px-gutter py-[14px]">
      <div className="mb-[10px] flex items-center justify-between gap-[8px]">
        <span className="microlabel">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

/** A quiet line where a table would be overkill: a rail panel with nothing in it. */
export function PadEmpty({ children }: { children: React.ReactNode }) {
  return <p className="px-gutter py-[14px] text-label text-pretty text-ink-3">{children}</p>;
}

/** The prescribing shorthand (1-0-1, SOS, STAT) set as a token, not prose. */
export function SigToken({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-chip border border-line bg-surface-3 px-[6px] py-px text-micro font-medium tnum text-ink-2">
      {children}
    </span>
  );
}
