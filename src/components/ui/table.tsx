import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Enterprise data table. 48px rows (36px compact), hairline row separators and
 * no vertical rules; the first column carries the weight and identifiers
 * recede. A row tints under the pointer with a short fade (none under reduced
 * motion). On narrow screens the table scrolls sideways inside its panel
 * instead of squeezing.
 */
export function Table({
  className,
  density = "default",
  ...p
}: React.TableHTMLAttributes<HTMLTableElement> & {
  /** `compact` for secondary tables inside narrow panels (reports, side cards). */
  density?: "default" | "compact";
}) {
  return (
    // `relative` keeps absolutely positioned descendants (sr-only labels,
    // stretched row links) inside the scroller instead of widening the page.
    // `table-scroll` (globals.css) shades whichever edge has more columns
    // beyond it, so a table wider than its panel never looks cut off.
    <div className="table-scroll relative overflow-x-auto">
      <table
        data-density={density}
        className={cn(
          "group/table w-full border-collapse",
          // Body size from the type scale (13.5px; 13px compact). The line
          // height stays the 1.5 ratio cells have always inherited, so a
          // cell's smaller second line (text-[12px]) keeps its 18px instead
          // of taking the token's fixed 20px. A caller's own text size (the
          // print routes' text-[11px]) replaces both, as before.
          density === "compact" ? "text-body-sm leading-normal" : "text-body leading-normal",
          // On phones a table keeps each cell on one line and scrolls sideways
          // (with the edge shadow), like a mobile data grid, instead of
          // squeezing names to one word per line. Tables that set their own
          // min-width (long prose such as the audit log) keep their wrapping.
          !className?.includes("min-w-") &&
            "max-sm:[&_td]:whitespace-nowrap max-sm:[&_th]:whitespace-nowrap",
          className
        )}
        {...p}
      />
    </div>
  );
}

/** Row height and gutters shrink together in compact tables. */
const CELL_COMPACT =
  "group-data-[density=compact]/table:h-[36px] group-data-[density=compact]/table:px-[10px] group-data-[density=compact]/table:first:pl-gutter-sm group-data-[density=compact]/table:last:pr-gutter-sm";

/**
 * A body cell's room above and below, so a cell taller than one line (a name over its UHID, a three-line mark)
 * keeps clear of the row lines. The row height stays a minimum: a line of text, or a 36px control (30px in a
 * compact table), still makes a 48px (36px) row.
 */
const CELL_BLOCK = "py-[6px] group-data-[density=compact]/table:py-[3px]";

export function THead({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("bg-surface-3", className)} {...p} />;
}

export function TBody({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("divide-y divide-line", className)} {...p} />;
}

/**
 * A body row. Under the pointer it takes the raised neutral ground (the accent
 * soft ground when the whole row is `clickable`), fading in over 150ms. The
 * hover stays a `hover:bg-*` utility, so a caller's `hover:bg-transparent` or
 * tinted hover replaces it.
 */
export function TR({
  className,
  clickable,
  ...p
}: React.HTMLAttributes<HTMLTableRowElement> & { clickable?: boolean }) {
  return (
    <tr
      className={cn(
        clickable ? "cursor-pointer hover:bg-accent-soft/60" : "hover:bg-surface-3",
        "transition-colors duration-150 motion-reduce:transition-none",
        className
      )}
      {...p}
    />
  );
}

export function TH({
  className,
  numeric,
  srLabel,
  children,
  ...p
}: React.ThHTMLAttributes<HTMLTableCellElement> & {
  numeric?: boolean;
  /** Screen-reader-only heading for a column with no visible title (row actions). */
  srLabel?: string;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "h-[40px] border-b border-line px-[12px] text-left align-middle text-micro font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3 first:pl-gutter last:pr-gutter",
        CELL_COMPACT,
        "group-data-[density=compact]/table:h-[32px]",
        numeric && "text-right",
        className
      )}
      {...p}
    >
      {children}
      {srLabel && <span className="sr-only">{srLabel}</span>}
    </th>
  );
}

export function TD({
  className,
  numeric,
  ...p
}: React.TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean }) {
  return (
    <td
      className={cn(
        "h-[48px] px-[12px] align-middle text-ink first:pl-gutter last:pr-gutter",
        CELL_BLOCK,
        CELL_COMPACT,
        numeric && "text-right tnum tabular-nums",
        className
      )}
      {...p}
    />
  );
}

/** The identifier column: UHIDs, bill numbers, bed numbers. Quiet monospace. */
export function TDCode({
  className,
  children,
  ...p
}: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "h-[48px] px-[12px] align-middle font-mono text-label whitespace-nowrap tnum text-ink-2 first:pl-gutter last:pr-gutter",
        CELL_BLOCK,
        CELL_COMPACT,
        className
      )}
      {...p}
    >
      {children}
    </td>
  );
}
