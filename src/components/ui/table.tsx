import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * Enterprise data table. 48px rows, subtle row separators and no vertical
 * rules; the first column carries the weight and identifiers recede. On narrow
 * screens the table scrolls sideways inside its panel instead of squeezing.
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
          density === "compact" ? "text-[13px]" : "text-[13.5px]",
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
  "group-data-[density=compact]/table:h-[36px] group-data-[density=compact]/table:px-[10px] group-data-[density=compact]/table:first:pl-[16px] group-data-[density=compact]/table:last:pr-[16px]";

export function THead({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <thead className={cn("bg-surface-3", className)} {...p} />;
}

export function TBody({ className, ...p }: React.HTMLAttributes<HTMLTableSectionElement>) {
  return <tbody className={cn("divide-y divide-line", className)} {...p} />;
}

export function TR({
  className,
  clickable,
  ...p
}: React.HTMLAttributes<HTMLTableRowElement> & { clickable?: boolean }) {
  return (
    <tr
      className={cn(
        clickable ? "cursor-pointer hover:bg-accent-soft/60" : "hover:bg-surface-3",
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
        "h-[40px] border-b border-line px-[12px] text-left align-middle text-[11px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap text-ink-3 first:pl-[20px] last:pr-[20px]",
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
        "h-[48px] px-[12px] align-middle text-ink first:pl-[20px] last:pr-[20px]",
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
        "h-[48px] px-[12px] align-middle font-mono text-[12.5px] whitespace-nowrap tnum text-ink-2 first:pl-[20px] last:pr-[20px]",
        CELL_COMPACT,
        className
      )}
      {...p}
    >
      {children}
    </td>
  );
}
