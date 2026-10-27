import type { ReactNode } from "react";
import { ArrowRightLeft, LogOut, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Progress } from "@/components/ui/progress";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
import { TONE_FILL, type StatusTone } from "@/components/ui/tone";
import { BED_STATES, BED_STATE_LABEL, type BedState, type BoardBed } from "./board-data";

/**
 * The visual language of the bed board, kept in one file so the wall board
 * (§5.7), the bed's own page and the screens that show ward occupancy read as
 * the same object. Built on the shared set (src/components/ui): the bed states
 * wear the shared status tones, the screens' figures are the shared StatCell /
 * FigureValue card and every occupancy meter is Progress. What stays here is
 * the bespoke part: the tile.
 */

/* ── Bed states on the shared tone scale ─────────────────────────────────── */

/**
 * Each bed state's tone (ui/tone.ts): the tile's rail, the state word on a free
 * tile, the day chip on an occupied one, and the state pill on the bed's page.
 * Housekeeping keeps its own `clean` tone; out of service is neutral. A state
 * is never told by colour alone: every tile and pill carries its word.
 */
export const BED_STATE_TONE: Record<BedState, StatusTone> = {
  vacant: "ok",
  occupied: "info",
  discharge_pending: "warn",
  reserved: "done",
  cleaning: "clean",
  maintenance: "neutral",
};

/* ── Figures and meters ──────────────────────────────────────────────────── */

/** The icon takes the figure's tone only where the figure has one worth seeing. */
const SUMMARY_ICON_TONE: Partial<Record<FigureTone, string>> = {
  ok: "text-ok",
  warn: "text-warn",
  critical: "text-critical",
};

/**
 * One cell of the summary card on the Bed Board and on Admission Requests (the
 * shared figure card, the OPD Queue's look, #22): the micro-label, the number
 * on the shared figure scale (FigureValue, 28px) and anything under it (the
 * meter). The icon is decorative; the label says it in words. Callers wrap the
 * cells as `<section aria-label="… summary" className="@container …"><Card
 * as="div"><ul …>`, as the OPD Queue does.
 */
export function SummaryFigure({
  label,
  icon: Icon,
  value,
  unit,
  tone = "default",
  children,
}: {
  label: string;
  icon: LucideIcon;
  value: ReactNode;
  unit?: string;
  tone?: FigureTone;
  children?: ReactNode;
}) {
  return (
    <StatCell label={label} icon={<Icon strokeWidth={2} />} iconClassName={SUMMARY_ICON_TONE[tone]}>
      <FigureValue value={value} unit={unit} tone={tone} className="mt-[6px]" />
      {children}
    </StatCell>
  );
}

/**
 * Occupancy as a proportion, not just a count: the shared Progress bar with two
 * segments, occupied (info) and discharge pending (warn), on the neutral track.
 * Announced in words ("24 of 42 beds occupied"). Callers size it with a width.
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
  const solid = Math.max(0, occupied - pending);
  return (
    <Progress
      total={total}
      label={`${occupied} of ${total} beds occupied`}
      segments={[
        { value: solid, tone: "info", label: "occupied" },
        { value: pending, tone: "warn", label: "discharge pending" },
      ]}
      className={cn("w-[96px] shrink-0", className)}
    />
  );
}

/* ── Bed tiles ────────────────────────────────────────────────────────────── */

/**
 * Tile chrome per state. The ground carries occupancy (a white card means
 * someone is lying in it, the board tint means the slot is free) and the 3px
 * rail carries the state's tone, so a ward reads as a rhythm of stripes. Every
 * tile answers the pointer: free tiles in their own tone's edge, occupied ones
 * lift a step (the card hover), in the base 150ms colour transition.
 */
export const TILE: Record<BedState, { shell: string; number: string; hover: string }> = {
  vacant: {
    // Flush with the board and very slightly sunk into it: an empty slot, not
    // a card. That inset is what makes the occupied tiles beside it advance.
    shell: "border-line-2 bg-surface-2 shadow-[inset_0_1px_2px_rgb(15_29_43/0.05)]",
    number: "text-ink-2",
    hover: "hover:border-ok-border hover:bg-surface",
  },
  occupied: {
    shell: "border-line bg-surface shadow-card",
    number: "text-ink",
    hover: "hover:border-info-border hover:shadow-card-hover",
  },
  discharge_pending: {
    shell: "border-warn-border bg-warn-soft shadow-card",
    number: "text-ink",
    hover: "hover:border-warn hover:shadow-card-hover",
  },
  reserved: {
    shell: "border-done-border bg-done-soft",
    number: "text-ink-2",
    hover: "hover:border-done",
  },
  cleaning: {
    shell: "border-clean-border bg-clean-soft",
    number: "text-ink-2",
    hover: "hover:border-clean",
  },
  maintenance: {
    // Hatched: out of service reads as unavailable at a glance, not as empty.
    shell:
      "border-line-2 bg-surface-3 bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(15_29_43/0.05)_6px_7px)]",
    number: "text-ink-3",
    hover: "hover:border-ink-3",
  },
};

/**
 * Shared tile geometry: every bed on the board is the same rectangle, a small
 * tile on the chip radius. The height comes from the content rather than a
 * magic number: a 16px identifier line, a two-line name well and a footer
 * line. Because the well is fixed, a long name wraps inside it instead of
 * pushing the tile out of the grid's rhythm.
 */
export const TILE_BASE =
  "relative flex flex-col overflow-hidden rounded-chip border py-[6px] pl-[11px] pr-[8px]";

/**
 * The two-line well that holds the patient's name, or the state of a free bed.
 * Sized in pixels, not rem: the root is 13px here, so a rem-scale height would
 * not line up with the 14px line box it has to hold exactly twice.
 */
export const TILE_WELL = "mt-[4px] h-[28px] shrink-0";

/** The 3px rail down the left edge of a tile, in the state's tone. */
export function TileRail({ state }: { state: BedState }) {
  return (
    <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", TONE_FILL[BED_STATE_TONE[state]])} />
  );
}

/** A tile in miniature, for the legend: the same ground, edge and rail. */
function TileSwatch({ state }: { state: BedState }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative block h-[12px] w-[18px] shrink-0 overflow-hidden rounded-[2px] border",
        TILE[state].shell,
        "shadow-none"
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-[2px]", TONE_FILL[BED_STATE_TONE[state]])} />
    </span>
  );
}

/**
 * The board's own legend: miniature tiles, so it shows the thing it explains,
 * each beside its word, in one wrapping row. Test hook: the moved-in entry is
 * `[data-legend="moved-in"]` and reads "Moved in from another bed".
 */
export function BoardLegend({ className }: { className?: string }) {
  return (
    <ul
      aria-label="Legend"
      className={cn("flex flex-wrap items-center gap-x-[16px] gap-y-[6px] text-micro text-ink-3", className)}
    >
      {BED_STATES.map((s) => (
        <li key={s} className="flex items-center gap-[6px]">
          <TileSwatch state={s} />
          {s === "discharge_pending" && (
            <LogOut size={11} strokeWidth={2.5} aria-hidden className="-mx-[1px] shrink-0 text-warn" />
          )}
          {BED_STATE_LABEL[s]}
        </li>
      ))}
      {/* The mark on an occupied tile whose patient came by a bed move (GAP-005). */}
      <li data-legend="moved-in" className="flex items-center gap-[6px]">
        <TileSwatch state="occupied" />
        <ArrowRightLeft size={11} strokeWidth={2.5} aria-hidden className="-mx-[1px] shrink-0 text-info" />
        Moved in from another bed
      </li>
    </ul>
  );
}

/** How many of these beds are waiting on a discharge to actually free up. */
export function countPending(beds: BoardBed[]): number {
  return beds.filter((b) => b.state === "discharge_pending").length;
}
