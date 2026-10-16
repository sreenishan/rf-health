import { ArrowRightLeft, LogOut } from "lucide-react";
import { cn } from "@/lib/utils";
import { BED_STATES, BED_STATE_LABEL, type BedState, type BoardBed } from "./board-data";

/**
 * The visual language of the bed board, kept in one file so the wall board
 * (§5.7) and the bed picker on the admission screen (§5.6) read as the same
 * object. Nothing here is generic enough to belong in `@/components/ui` — it is
 * the bespoke layer for these two screens only.
 */

/* ── Instrument panel ─────────────────────────────────────────────────────── */

const FIGURE_TONE = {
  default: "text-ink",
  muted: "text-ink-3",
  info: "text-info",
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
} as const;

/**
 * One reading on the instrument panel: a large tabular numeral under a small
 * uppercase caption. Deliberately louder than body text — on a board a manager
 * scans from two metres away, the figures are the headline and the captions are
 * the fine print.
 */
export function Figure({
  label,
  value,
  unit,
  tone = "default",
  after,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  tone?: keyof typeof FIGURE_TONE;
  after?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="microlabel whitespace-nowrap">{label}</div>
      <div className="mt-1 flex items-baseline gap-2.5">
        <span
          className={cn(
            "tnum text-[24px] font-semibold leading-none tracking-[-0.03em]",
            FIGURE_TONE[tone]
          )}
        >
          {value}
          {unit && <span className="text-[15px] font-medium">{unit}</span>}
        </span>
        {after && <span className="self-center">{after}</span>}
      </div>
    </div>
  );
}

/** Hairline between readings — a strip of figures, not a row of cards. */
export function FigureRule() {
  return <span aria-hidden className="h-8 w-px shrink-0 self-center bg-line" />;
}

/**
 * Occupancy as a proportion, not just a count. Flat, square-ended, two hard
 * segments — occupied navy, discharge-pending amber — on a neutral track.
 */
export function OccupancyMeter({
  occupied,
  pending = 0,
  total,
  className,
}: {
  occupied: number;
  pending?: number;
  total: number;
  className?: string;
}) {
  const pct = (n: number) => (total === 0 ? 0 : (n / total) * 100);
  const solid = Math.max(0, occupied - pending);
  return (
    <span
      role="img"
      aria-label={`${occupied} of ${total} beds occupied`}
      className={cn(
        "flex h-1.5 w-24 shrink-0 overflow-hidden rounded-[1px] bg-line",
        className
      )}
    >
      {solid > 0 && (
        <span className="block h-full bg-info" style={{ width: `${pct(solid)}%` }} />
      )}
      {pending > 0 && (
        <span className="block h-full bg-warn" style={{ width: `${pct(pending)}%` }} />
      )}
    </span>
  );
}

/* ── Bed tiles ────────────────────────────────────────────────────────────── */

/**
 * Tile chrome per state. The ground carries occupancy — a white card means
 * someone is lying in it, the board tint means the slot is free — and the 3px
 * rail carries the semantic colour, so a ward reads as a rhythm of stripes.
 */
export const TILE: Record<
  BedState,
  { shell: string; rail: string; number: string; chip: string; hover: string }
> = {
  vacant: {
    // Flush with the board and very slightly sunk into it: an empty slot, not
    // a card. That inset is what makes the occupied tiles beside it advance.
    shell: "border-line-2 bg-surface-2 shadow-[inset_0_1px_2px_rgb(12_40_38/0.05)]",
    rail: "bg-ok",
    number: "text-ink-2",
    chip: "text-ok",
    hover: "",
  },
  occupied: {
    shell: "border-line bg-white shadow-[var(--shadow-card)]",
    rail: "bg-info",
    number: "text-ink",
    chip: "bg-info-soft text-info",
    hover: "hover:border-info-border hover:bg-info-soft",
  },
  discharge_pending: {
    shell: "border-warn-border bg-warn-soft shadow-[var(--shadow-card)]",
    rail: "bg-warn",
    number: "text-ink",
    chip: "bg-warn-soft text-warn",
    // Border only: it is one of the properties globals.css transitions, so the
    // feedback lands in 150ms like every other control in the app.
    hover: "hover:border-warn",
  },
  reserved: {
    shell: "border-done-border bg-done-soft",
    rail: "bg-done",
    number: "text-ink-2",
    chip: "text-done",
    hover: "hover:border-done",
  },
  cleaning: {
    shell: "border-clean-border bg-clean-soft",
    rail: "bg-clean",
    number: "text-ink-2",
    chip: "text-clean",
    hover: "hover:border-clean",
  },
  maintenance: {
    // Hatched: out of service reads as unavailable at a glance, not as empty.
    shell:
      "border-line-2 bg-surface-3 bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(15_29_43/0.05)_6px_7px)]",
    rail: "bg-ink-3",
    number: "text-ink-3",
    chip: "text-ink-2",
    hover: "hover:border-ink-3",
  },
};

/**
 * Shared tile geometry — every bed on the board is the same rectangle. The
 * height comes from the content rather than a magic number: identifier line,
 * a two-line name well, and a footer line. Because the well is fixed, a long
 * name wraps inside it instead of pushing the tile out of the grid's rhythm.
 */
export const TILE_BASE =
  "relative flex flex-col overflow-hidden rounded-[4px] border py-[5px] pl-[10px] pr-[6px]";

/**
 * The two-line well that holds the patient's name — or "Vacant". Sized in
 * pixels, not rem: the root is 13px here, so a rem-scale height would not line
 * up with the 14px line box it has to hold exactly twice.
 */
export const TILE_WELL = "mt-[4px] h-[28px] shrink-0";

/** The 3px semantic rail down the left edge of a tile. */
export function TileRail({ state }: { state: BedState }) {
  return (
    <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", TILE[state].rail)} />
  );
}

/** The board's own legend — miniature tiles, so it shows the thing it explains. */
export function BoardLegend({ className }: { className?: string }) {
  const states: BedState[] = BED_STATES;
  return (
    <div className={cn("grid grid-cols-2 gap-x-[14px] gap-y-[3px]", className)}>
      {states.map((s) => (
        <span
          key={s}
          className="flex items-center justify-end gap-1.5 text-[10.5px] leading-none text-ink-3"
        >
          <span
            className={cn(
              "relative block h-3 w-[18px] shrink-0 overflow-hidden rounded-[2px] border",
              TILE[s].shell,
              "shadow-none"
            )}
          >
            <span className={cn("absolute inset-y-0 left-0 w-[2px]", TILE[s].rail)} />
          </span>
          {s === "discharge_pending" && (
            <LogOut size={10} strokeWidth={2.5} aria-hidden className="-mx-[2px] shrink-0 text-warn" />
          )}
          {BED_STATE_LABEL[s]}
        </span>
      ))}
      {/* The mark on an occupied tile whose patient came by a bed move (GAP-005). */}
      <span
        data-legend="moved-in"
        className="col-span-2 flex items-center justify-end gap-1.5 text-[10.5px] leading-none text-ink-3"
      >
        <span
          className={cn(
            "relative block h-3 w-[18px] shrink-0 overflow-hidden rounded-[2px] border",
            TILE.occupied.shell,
            "shadow-none"
          )}
        >
          <span className={cn("absolute inset-y-0 left-0 w-[2px]", TILE.occupied.rail)} />
        </span>
        <ArrowRightLeft size={10} strokeWidth={2.5} aria-hidden className="-mx-[2px] shrink-0 text-info" />
        Moved in from another bed
      </span>
    </div>
  );
}

/** How many of these beds are waiting on a discharge to actually free up. */
export function countPending(beds: BoardBed[]): number {
  return beds.filter((b) => b.state === "discharge_pending").length;
}
