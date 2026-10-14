import { Panel } from "@/components/ui/panel";
import { cn } from "@/lib/utils";
import type { BoardWard } from "../../beds/board-data";
import { countPending } from "../../beds/board-ui";
import { Meter } from "../../reports/_lib/report-ui";
import { PanelLink, SectionTitle } from "./ui";

/**
 * Bed availability per ward, read off the bed board itself (the same single
 * read the Right now strip uses), so every figure here is the bed board's.
 */

const LEGEND = [
  { label: "Occupied", className: "bg-info" },
  { label: "Discharge pending", className: "bg-warn" },
  { label: "Unavailable", className: "bg-done" },
  { label: "Free", className: "border border-line-2 bg-line" },
];

export function BedsPanel({
  wards,
  totals,
}: {
  wards: BoardWard[];
  totals: { total: number; occupied: number; percent: number };
}) {
  return (
    <Panel
      bodyClassName="px-[20px] pb-[8px] pt-0"
      title={
        <SectionTitle
          title="Bed availability"
          note={`${totals.occupied} of ${totals.total} occupied · ${totals.percent}%`}
        />
      }
      actions={<PanelLink href="/beds">Bed board</PanelLink>}
    >
      <ul className="flex flex-wrap gap-x-[14px] gap-y-[4px] pt-[12px] text-[12px] text-ink-3" aria-label="Legend">
        {LEGEND.map((l) => (
          <li key={l.label} className="flex items-center gap-[6px]">
            <span aria-hidden className={cn("h-[8px] w-[8px] rounded-full", l.className)} />
            {l.label}
          </li>
        ))}
      </ul>
      <ul className="divide-y divide-line">
        {wards.map((w) => {
          const p = countPending(w.beds);
          const unavailable = w.reserved + w.cleaning + w.maintenance;
          const parts = [
            p > 0 && `${p} discharge pending`,
            w.reserved > 0 && `${w.reserved} reserved`,
            w.cleaning > 0 && `${w.cleaning} cleaning`,
            w.maintenance > 0 && `${w.maintenance} maintenance`,
          ].filter(Boolean) as string[];
          const full = w.total > 0 && w.vacant === 0;
          return (
            <li key={w.id} className="py-[12px]">
              <div className="flex flex-wrap items-baseline justify-between gap-x-[12px]">
                <span className="text-[13.5px] font-medium text-ink">{w.name}</span>
                <span className="text-[12.5px] text-ink-3 tnum">
                  {full ? (
                    <span className="font-semibold text-critical">Full</span>
                  ) : (
                    <span className="font-semibold text-ok">{w.vacant} free</span>
                  )}{" "}
                  · {w.occupied} of {w.total}
                </span>
              </div>
              <Meter
                className="mt-[8px] w-full"
                height="h-[6px]"
                total={w.total}
                segments={[
                  { value: w.occupied - p, className: "bg-info", label: "occupied" },
                  { value: p, className: "bg-warn", label: "discharge pending" },
                  { value: unavailable, className: "bg-done", label: "unavailable" },
                ]}
              />
              {parts.length > 0 && <p className="mt-[6px] text-[12px] text-ink-3">{parts.join(" · ")}</p>}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
