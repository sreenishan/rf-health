import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import type { DateRange } from "../../reports/_lib/range";
import type { DashboardPreset } from "../_lib/period";
import { SegmentedNav } from "./ui";

/**
 * The Activity period control: the dashboard's own compact take on Reports'
 * RangeControl, with the same behaviour. Four preset links and a plain GET
 * form, no client JavaScript: the period lives in the URL (`?from=&to=`), and
 * every preset and the form land back on the Activity section.
 *
 * Same hrefs, same field names, same `max` on From, same "Period" navigation
 * name and aria-current as RangeControl, so bookmarks and tests are unchanged.
 * Only the look differs: a segmented control and one 32px row of dates.
 */
export function PeriodControl({
  range,
  presets,
  basePath = "/dashboard",
  anchor = "activity",
}: {
  range: DateRange;
  presets: DashboardPreset[];
  basePath?: string;
  anchor?: string;
}) {
  const hash = anchor ? `#${anchor}` : "";
  return (
    <div className="flex min-w-0 flex-wrap items-end gap-x-[12px] gap-y-[10px] sm:items-center">
      <SegmentedNav
        label="Period"
        items={presets.map((p) => ({
          href: `${basePath}?from=${p.from}&to=${p.to}${hash}`,
          label: p.label,
          current: range.fromKey === p.from && range.toKey === p.to,
        }))}
      />

      <form
        method="get"
        action={`${basePath}${hash}`}
        aria-label="Custom period"
        className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-[6px] sm:flex sm:w-auto sm:items-center"
      >
        <label className="flex min-w-0 flex-col gap-[4px] sm:flex-row sm:items-center sm:gap-[6px]">
          <span className="text-label font-medium text-ink-3">From</span>
          <Input
            type="date"
            name="from"
            defaultValue={range.fromKey}
            max={range.toKey}
            className="h-[32px] min-w-0 px-[10px] text-[12.5px] tnum sm:w-[136px] pointer-coarse:h-[40px]"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-[4px] sm:flex-row sm:items-center sm:gap-[6px]">
          <span className="text-label font-medium text-ink-3">To</span>
          <Input
            type="date"
            name="to"
            defaultValue={range.toKey}
            className="h-[32px] min-w-0 px-[10px] text-[12.5px] tnum sm:w-[136px] pointer-coarse:h-[40px]"
          />
        </label>
        <Button type="submit" variant="secondary" size="sm" className="h-[32px] active:bg-surface-2 pointer-coarse:h-[40px]">
          Apply
        </Button>
      </form>
    </div>
  );
}
