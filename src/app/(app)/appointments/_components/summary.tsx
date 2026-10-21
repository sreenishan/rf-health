import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { StatStrip } from "@/components/ui/panel";
import { Figure, FigureRule, FillMeter } from "../_lib/scheduling-ui";
import { STATUS_TILE } from "./ui";

/**
 * The figures above the Day and Week views, the Day view's legend, and the
 * notice after a booking. Every figure is computed by page.tsx and passed in.
 */

/** The Day view's instrument panel: how much of the day is spoken for, and how far through it the clinic is. */
export function DaySummary({
  bookedCount,
  capacity,
  confirmed,
  arrived,
  seen,
  noShow,
  cancelled,
}: {
  bookedCount: number;
  capacity: number;
  confirmed: number;
  arrived: number;
  seen: number;
  noShow: number;
  cancelled: number;
}) {
  return (
    <StatStrip className="gap-x-6 py-2.5">
      <Figure
        label="Booked"
        value={bookedCount}
        after={<FillMeter filled={bookedCount} total={capacity} className="w-[132px]" />}
      />
      <FigureRule />
      <Figure label="Free" value={capacity - bookedCount} tone="muted" />
      <FigureRule />
      <Figure label="Confirmed" value={confirmed} tone="muted" />
      <FigureRule />
      <Figure label="Arrived" value={arrived} tone={arrived > 0 ? "info" : "muted"} />
      <FigureRule />
      <Figure label="Seen" value={seen} tone={seen > 0 ? "ok" : "muted"} />
      <FigureRule />
      <Figure label="No-show" value={noShow} tone={noShow > 0 ? "warn" : "muted"} />
      <FigureRule />
      <Figure label="Cancelled" value={cancelled} tone="muted" />
      <GridLegend className="ml-auto" />
    </StatStrip>
  );
}

/** The Week view's figures: the seven days' bookings against their capacity. */
export function WeekSummary({
  weekTotal,
  capacity,
  weekCancelled,
}: {
  weekTotal: number;
  capacity: number;
  weekCancelled: number;
}) {
  return (
    <StatStrip className="gap-x-6 py-2.5">
      <Figure
        label="Booked, 7 days"
        value={weekTotal}
        after={<FillMeter filled={weekTotal} total={capacity} className="w-[132px]" />}
      />
      <FigureRule />
      <Figure label="Free" value={capacity - weekTotal} tone="muted" />
      <FigureRule />
      <Figure label="Cancelled" value={weekCancelled} tone="muted" />
    </StatStrip>
  );
}

/** After a booking (`?booked=`): who was booked with whom, and a link to it. */
export function JustBookedNotice({
  id,
  patientName,
  consultantName,
  slotLabel,
}: {
  id: number;
  patientName: string;
  consultantName: string | undefined;
  slotLabel: string;
}) {
  return (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-ok-border bg-ok-soft px-3 py-2 text-[12px] text-ok">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <CheckCircle2 size={14} strokeWidth={2.5} />
        {patientName} booked with{" "}
        {consultantName} at{" "}
        {slotLabel}
      </span>
      <Link
        href={`/appointments/${id}`}
        className="font-medium underline hover:text-accent"
      >
        Open appointment
      </Link>
    </div>
  );
}

/** Miniature tiles, so the legend shows the thing it explains. */
export function GridLegend({ className }: { className?: string }) {
  const items: { label: string; shell: string; rail?: string }[] = [
    { label: "Free", shell: "border-transparent bg-surface-2" },
    { label: "Booked", shell: STATUS_TILE.booked.shell, rail: STATUS_TILE.booked.rail },
    { label: "Confirmed", shell: STATUS_TILE.confirmed.shell, rail: STATUS_TILE.confirmed.rail },
    { label: "Arrived", shell: STATUS_TILE.arrived.shell, rail: STATUS_TILE.arrived.rail },
    { label: "Seen", shell: STATUS_TILE.seen.shell, rail: STATUS_TILE.seen.rail },
    { label: "No-show", shell: STATUS_TILE.no_show.shell, rail: STATUS_TILE.no_show.rail },
  ];
  return (
    <div className={cn("grid grid-cols-3 gap-x-3 gap-y-[3px]", className)}>
      {items.map((i) => (
        <span
          key={i.label}
          className="flex items-center gap-1.5 text-[10.5px] leading-none text-ink-3"
        >
          <span
            className={cn(
              "relative block h-3 w-[18px] shrink-0 overflow-hidden rounded-[2px] border shadow-none",
              i.shell
            )}
          >
            {i.rail && <span className={cn("absolute inset-y-0 left-0 w-[2px]", i.rail)} />}
          </span>
          {i.label}
        </span>
      ))}
    </div>
  );
}
