"use client";

import * as React from "react";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { TBody, TD, TR } from "@/components/ui/table";

/**
 * UI-52: a run of consecutive room-rent days as one row of the Bill So Far
 * table (see ./day-runs.ts), with the days themselves under it, folded until
 * asked for. The days are the page's own rows (each still a `tr[data-line-id]`
 * for a posted line), rendered by the page and passed in as children; this
 * only shows or hides them.
 *
 * Markup: two `tbody`s, so the run's row and its days keep the table's own
 * rows and columns. The first holds the run's row; its button (`aria-expanded`,
 * `aria-controls`) shows the second, which carries the `hidden` attribute while
 * folded (also in the server HTML, so nothing jumps as the page loads; without
 * script the run's row still says how many days, at what rate, for how much).
 * Test hooks: `data-day-run` on the run's `tbody` and `data-day-run-days` on
 * the days' `tbody`, each holding the run's id.
 */
export function DayRunRows({
  id,
  serial,
  label,
  days,
  cells,
  rowClassName,
  children,
}: {
  /** Unique on the page: the days' tbody id, for aria-controls. */
  id: string;
  /** The first cell: the run's line numbers ("3-19"), or nothing for lines not yet posted. */
  serial?: React.ReactNode;
  /** "Room Rent · ICU Room · Days 1-17". */
  label: string;
  days: number;
  /** The cells after the description (category, quantity, rate, amount), as the page draws them. */
  cells: React.ReactNode;
  /** On the run's row, e.g. the accrued section's tint. */
  rowClassName?: string;
  /** The days: one row each. */
  children: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <TBody data-day-run={id} className="border-t border-line">
        <TR className={rowClassName}>
          <TD className="whitespace-nowrap">
            <span className="text-caption tnum text-ink-3">{serial}</span>
          </TD>
          <TD>
            <span className="flex flex-wrap items-center gap-x-[10px] gap-y-[2px]">
              <span className="font-medium text-ink">{label}</span>
              <button
                type="button"
                aria-expanded={open}
                aria-controls={id}
                onClick={() => setOpen((o) => !o)}
                className="-mx-[4px] inline-flex min-h-[28px] items-center gap-[4px] rounded-chip px-[4px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:min-h-[40px]"
              >
                <ChevronRight
                  size={14}
                  strokeWidth={2}
                  aria-hidden
                  className={cn(
                    "shrink-0 transition-transform duration-150 motion-reduce:transition-none",
                    open && "rotate-90"
                  )}
                />
                {open ? `Hide the ${days} days` : `Show the ${days} days`}
              </button>
            </span>
          </TD>
          {cells}
        </TR>
      </TBody>
      {/* The days on a faint ground, so they read as the run's own when shown. */}
      <TBody id={id} data-day-run-days={id} hidden={!open} className="border-t border-line bg-surface-3/40">
        {children}
      </TBody>
    </>
  );
}
