import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { dayOfStay, inr } from "@/lib/money";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { boardTotals, loadBedBoard, type BoardBed, type BoardWard } from "./board-data";
import {
  BoardLegend,
  countPending,
  Figure,
  FigureRule,
  OccupancyMeter,
  TILE,
  TILE_BASE,
  TILE_WELL,
  TileRail,
} from "./board-ui";

export const dynamic = "force-dynamic";

export default async function BedBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ admitted?: string }>;
}) {
  const { admitted } = await searchParams;
  const admittedBedId = Number(admitted);

  const board = loadBedBoard();
  const totals = boardTotals(board);
  const pendingTotal = board.reduce((n, w) => n + countPending(w.beds), 0);

  const justAdmitted = Number.isInteger(admittedBedId)
    ? board
        .flatMap((w) => w.beds.map((b) => ({ ward: w, bed: b })))
        .find((x) => x.bed.id === admittedBedId && x.bed.occupant)
    : undefined;

  return (
    <>
      <PageHeader
        title="Bed Board"
        subtitle={`${totals.occupied} of ${totals.total} beds occupied · ${totals.vacant} vacant across ${board.length} wards`}
        actions={
          <Link
            href="/admissions"
            className={buttonVariants({ variant: "secondary", size: "md" })}
          >
            Admission Requests
          </Link>
        }
      />

      {justAdmitted?.bed.occupant && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded border border-ok-border bg-ok-soft px-3 py-2 text-[12px] text-ok">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 size={14} strokeWidth={2.5} />
            {justAdmitted.bed.occupant.patientName} admitted to {justAdmitted.ward.name} ·{" "}
            {justAdmitted.bed.bedNumber}
          </span>
          <Link
            href={`/beds/${justAdmitted.bed.id}`}
            className="font-medium underline hover:text-accent"
          >
            Open ward record
          </Link>
        </div>
      )}

      {/* ── Instrument panel ───────────────────────────────────────────────
          The four figures a ward manager asks for before anything else, at a
          size that reads across a room, with the hospital-wide meter beside
          the occupancy percentage and the tile legend on the right. */}
      <StatStrip className="gap-x-6 py-2.5">
        <Figure label="Total Beds" value={totals.total} />
        <FigureRule />
        <Figure label="Occupied" value={totals.occupied} />
        <FigureRule />
        <Figure label="Vacant" value={totals.vacant} />
        <FigureRule />
        <Figure
          label="Discharge Pending"
          value={pendingTotal}
          tone={pendingTotal > 0 ? "warn" : "muted"}
        />
        <FigureRule />
        <Figure
          label="Occupancy"
          value={totals.percent}
          unit="%"
          tone={totals.percent >= 90 ? "critical" : "default"}
          after={
            <OccupancyMeter
              occupied={totals.occupied}
              pending={pendingTotal}
              total={totals.total}
              className="w-[132px]"
            />
          }
        />
        <BoardLegend className="ml-auto" />
      </StatStrip>

      {/* ── Wards ─────────────────────────────────────────────────────────
          A ward of eight beds or fewer takes half the row, so the board fills
          its width instead of trailing off into empty grid. */}
      <div className="grid grid-cols-12 gap-4">
        {board.map((w) => (
          <WardSection key={w.id} ward={w} highlightBedId={justAdmitted?.bed.id} />
        ))}
      </div>
    </>
  );
}

function WardSection({ ward, highlightBedId }: { ward: BoardWard; highlightBedId?: number }) {
  const pending = countPending(ward.beds);
  return (
    <Panel
      className={cn("overflow-hidden", ward.total > 8 ? "col-span-12" : "col-span-12 md:col-span-6")}
      bodyClassName="bg-surface-2 p-[12px]"
      title={
        <h2 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-[13px] font-semibold tracking-[-0.005em] text-ink">
          {ward.name}
          <span className="tnum text-[11px] font-normal text-ink-3">
            {inr(ward.dailyRate)}/day
          </span>
        </h2>
      }
      actions={
        <span className="flex items-center gap-2.5">
          <OccupancyMeter
            occupied={ward.occupied}
            pending={pending}
            total={ward.total}
            className="w-[72px]"
          />
          <span className="tnum text-[12px] font-semibold leading-none text-ink">
            {ward.occupied}
            <span className="font-normal text-ink-3">/{ward.total}</span>
          </span>
          <span className="microlabel">Occupied</span>
        </span>
      }
    >
      <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-1.5">
        {ward.beds.map((b) => (
          <BedTile key={b.id} bed={b} ward={ward} highlight={b.id === highlightBedId} />
        ))}
      </div>
    </Panel>
  );
}

/**
 * A bed is a tile, not a card — one fixed rectangle, four lines of hierarchy:
 * the bed number identifies it, the patient names it, the consultant qualifies
 * it and the day-of-stay chip times it. Occupied tiles are white and lift off
 * the board; vacant tiles sit flush with it and recede. Occupied tiles open the
 * patient; vacant tiles are inert until someone is admitted from /admissions.
 */
function BedTile({
  bed,
  ward,
  highlight,
}: {
  bed: BoardBed;
  ward: BoardWard;
  highlight?: boolean;
}) {
  const t = TILE[bed.state];

  if (!bed.occupant) {
    return (
      <div className={cn(TILE_BASE, t.shell)}>
        <TileRail state={bed.state} />
        <span className={cn("tnum shrink-0 text-[12.5px] font-semibold leading-[13px]", t.number)}>
          {bed.bedNumber}
        </span>
        <span className={cn(TILE_WELL, "text-[11.5px] font-medium leading-[14px]", t.chip)}>
          Vacant
        </span>
        <span className="tnum mt-[3px] shrink-0 text-[10.5px] leading-[11px] text-ink-3">
          {inr(ward.dailyRate)}/day
        </span>
      </div>
    );
  }

  const o = bed.occupant;
  return (
    <Link
      href={`/beds/${bed.id}`}
      title={`${bed.bedNumber} · ${o.patientName} (${o.uhid})`}
      className={cn(
        TILE_BASE,
        t.shell,
        t.hover,
        highlight && "outline outline-2 outline-offset-1 outline-accent"
      )}
    >
      <TileRail state={bed.state} />
      <span className="flex shrink-0 items-center justify-between gap-1">
        <span className={cn("tnum text-[12.5px] font-semibold leading-[13px]", t.number)}>
          {bed.bedNumber}
        </span>
        <span
          className={cn(
            "tnum shrink-0 rounded-[3px] px-1 text-[10px] font-semibold leading-[13px]",
            t.chip
          )}
        >
          Day {dayOfStay(o.admittedAt)}
        </span>
      </span>
      {/* Two lines are reserved on every tile, so a long name wraps at the
          space instead of truncating mid-word and the consultant line stays on
          the same baseline right across the board. */}
      <span
        className={cn(
          TILE_WELL,
          "line-clamp-2 break-words text-[12px] font-medium leading-[14px] text-ink"
        )}
      >
        {o.patientName}
      </span>
      <span className="mt-[3px] shrink-0 truncate text-[10.5px] leading-[11px] text-ink-3">
        {o.consultantName}
      </span>
    </Link>
  );
}
