import Link from "next/link";
import { Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { rangePresets, type DateRange } from "./range";

/**
 * The period control. A plain GET form and four links — no client component,
 * no JavaScript: the range lives entirely in the URL, so a manager can bookmark
 * "last 30 days" or paste a specific fortnight to someone else and they will
 * see exactly the same numbers.
 */
export function RangeControl({ range }: { range: DateRange }) {
  const presets = rangePresets();

  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="flex items-center gap-1">
        {presets.map((p) => {
          const active = range.fromKey === p.from && range.toKey === p.to;
          return (
            <Link
              key={p.label}
              href={`/reports?from=${p.from}&to=${p.to}`}
              aria-current={active ? "page" : undefined}
              className={cn(
                "rounded-[4px] border px-2 py-[5px] text-[11.5px] font-medium leading-none",
                active
                  ? "border-accent-border bg-accent-soft text-accent"
                  : "border-line-2 bg-white text-ink-2 hover:bg-surface-3 hover:text-ink"
              )}
            >
              {p.label}
            </Link>
          );
        })}
      </div>

      <form method="get" action="/reports" className="flex flex-wrap items-end gap-1.5">
        <label className="block">
          <span className="microlabel mb-1 block">From</span>
          <Input
            type="date"
            name="from"
            defaultValue={range.fromKey}
            max={range.toKey}
            className="w-[150px] tnum"
          />
        </label>
        <label className="block">
          <span className="microlabel mb-1 block">To</span>
          <Input type="date" name="to" defaultValue={range.toKey} className="w-[150px] tnum" />
        </label>
        <Button type="submit" variant="secondary">
          Apply
        </Button>
      </form>
    </div>
  );
}
