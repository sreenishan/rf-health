import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { rangePresets, type DateRange } from "./range";

export type RangePreset = { label: string; from: string; to: string; days: number };

/**
 * The period control. A plain GET form and four links, no form script: the
 * range lives entirely in the URL, so a manager can bookmark "last 30 days" or
 * paste a specific fortnight to someone else and they will see exactly the
 * same numbers.
 *
 * The presets are the shared SegmentedNav (the dashboard's Period control, #20):
 * the same "Period" navigation name, the same hrefs and aria-current, and the
 * pressed preset shows a spinner while its period loads. The dates sit in one
 * 32px row beside it and drop under it where the header is narrow.
 *
 * Reports uses it as is. `basePath`, `presets` and `anchor` let another screen
 * point the presets and the form at itself and land on a section.
 */
export function RangeControl({
  range,
  basePath = "/reports",
  presets = rangePresets(),
  anchor,
}: {
  range: DateRange;
  /** Where the presets and the form go. */
  basePath?: string;
  presets?: RangePreset[];
  /** A fragment (without the #) every preset and the form land on. */
  anchor?: string;
}) {
  const hash = anchor ? `#${anchor}` : "";

  return (
    <div className="flex min-w-0 flex-wrap items-end gap-x-[12px] gap-y-[10px] sm:items-center">
      <SegmentedNav
        label="Period"
        pendingIndicator
        items={presets.map((p) => ({
          href: `${basePath}?from=${p.from}&to=${p.to}${hash}`,
          label: p.label,
          current: range.fromKey === p.from && range.toKey === p.to,
        }))}
      />

      <form
        method="get"
        action={`${basePath}${hash}`}
        className="grid w-full min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-[6px] sm:flex sm:w-auto sm:items-center"
      >
        <label className="flex min-w-0 flex-col gap-[4px] sm:flex-row sm:items-center sm:gap-[6px]">
          <span className="text-label font-medium text-ink-3">From</span>
          <Input
            type="date"
            name="from"
            defaultValue={range.fromKey}
            max={range.toKey}
            className="h-[32px] min-w-0 px-[10px] text-label tnum sm:w-[136px] pointer-coarse:h-[40px]"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-[4px] sm:flex-row sm:items-center sm:gap-[6px]">
          <span className="text-label font-medium text-ink-3">To</span>
          <Input
            type="date"
            name="to"
            defaultValue={range.toKey}
            className="h-[32px] min-w-0 px-[10px] text-label tnum sm:w-[136px] pointer-coarse:h-[40px]"
          />
        </label>
        <Button type="submit" variant="secondary" size="sm" className="h-[32px] pointer-coarse:h-[40px]">
          Apply
        </Button>
      </form>
    </div>
  );
}
