import { cn } from "@/lib/utils";
import type { BoardWard } from "../../beds/board-data";
import { countPending } from "../../beds/board-ui";
import { CardHeader, DashCard, PanelLink, Progress, StatusPill } from "./ui";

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
    <DashCard aria-labelledby="beds-panel-title">
      <CardHeader
        id="beds-panel-title"
        title="Bed availability"
        note={`${totals.occupied} of ${totals.total} occupied · ${totals.percent}%`}
        action={<PanelLink href="/beds">Bed board</PanelLink>}
      />
      <ul
        className="flex flex-wrap gap-x-[14px] gap-y-[4px] border-b border-line bg-surface-3 px-gutter-sm py-[8px] text-micro text-ink-3 sm:px-gutter"
        aria-label="Legend"
      >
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
            <li key={w.id} className="px-gutter-sm py-[12px] sm:px-gutter">
              <div className="flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[4px]">
                <span className="min-w-0 break-words text-body font-medium text-ink">{w.name}</span>
                <span className="flex items-center gap-[8px] text-label text-ink-3 tnum">
                  {full ? (
                    <StatusPill tone="critical">Full</StatusPill>
                  ) : (
                    <span className="font-semibold text-ok">{w.vacant} free</span>
                  )}
                  <span aria-hidden>·</span>
                  <span>
                    {w.occupied} of {w.total}
                  </span>
                </span>
              </div>
              <Progress
                className="mt-[8px]"
                total={w.total}
                segments={[
                  { value: w.occupied - p, tone: "info", label: "occupied" },
                  { value: p, tone: "warn", label: "discharge pending" },
                  { value: unavailable, tone: "done", label: "unavailable" },
                ]}
              />
              {parts.length > 0 && <p className="mt-[6px] text-label text-ink-3 tnum">{parts.join(" · ")}</p>}
            </li>
          );
        })}
      </ul>
    </DashCard>
  );
}
