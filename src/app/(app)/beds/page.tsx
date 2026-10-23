import Link from "next/link";
import {
  ArrowRightLeft,
  Bed,
  BedDouble,
  CalendarClock,
  CheckCircle2,
  Gauge,
  LogOut,
  Sparkles,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { dayOfStay, inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
import { TONE_SOFT, TONE_TEXT } from "@/components/ui/tone";
import { BED_STATE_LABEL, boardTotals, loadBedBoard, type BoardBed, type BoardWard } from "./board-data";
import {
  BED_STATE_TONE,
  BoardLegend,
  countPending,
  OccupancyMeter,
  TILE,
  TILE_BASE,
  TILE_WELL,
  TileRail,
} from "./board-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function BedBoardPage({
  searchParams,
}: {
  searchParams: Promise<{ admitted?: string }>;
}) {
  const user = await requirePageAccess();
  const { admitted } = await searchParams;
  // Doctors and nurses read the board too; only some roles work admissions.
  const canOpenAdmissions = canAccess(user.role, "/admissions");
  const admittedBedId = Number(admitted);

  const board = await loadBedBoard();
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
        subtitle={`${totals.occupied} of ${totals.total} beds occupied · ${totals.vacant} ready for admission across ${board.length} wards`}
        actions={
          canOpenAdmissions ? (
            <Link
              href="/admissions"
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Admission Requests
            </Link>
          ) : undefined
        }
      />

      {justAdmitted?.bed.occupant && (
        <div className="mb-[20px] flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px] rounded-card border border-ok-border bg-ok-soft px-[16px] py-[12px] text-label text-ok">
          <span className="inline-flex min-w-0 items-center gap-[8px] font-medium">
            <CheckCircle2 size={16} strokeWidth={2.25} aria-hidden className="shrink-0" />
            {justAdmitted.bed.occupant.patientName} admitted to {justAdmitted.ward.name} ·{" "}
            {justAdmitted.bed.bedNumber}
          </span>
          <Link
            href={`/beds/${justAdmitted.bed.id}`}
            className="font-medium underline underline-offset-2 hover:text-accent"
          >
            Open ward record
          </Link>
        </div>
      )}

      {/* ── Summary ─────────────────────────────────────────────────────────
          The figures a ward manager asks for before anything else, on the
          shared figure card (the OPD Queue's look, #22): occupancy with the
          hospital-wide meter, then the counts per state, then the tile legend
          in the card's footer band. Two cells a row on a phone, four from a
          560px card up; the separators are the card's hairline showing
          through a 1px gap, so they follow the cells however the grid wraps. */}
      <section aria-label="Bed summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[560px]:grid-cols-4">
            <Count
              label="Occupancy"
              icon={Gauge}
              value={totals.percent}
              unit="%"
              tone={totals.percent >= 90 ? "critical" : "default"}
            >
              <OccupancyMeter
                occupied={totals.occupied}
                pending={pendingTotal}
                total={totals.total}
                className="mt-[10px] w-full max-w-[220px]"
              />
            </Count>
            <Count label="Total Beds" icon={Bed} value={totals.total} />
            <Count label="Occupied" icon={BedDouble} value={totals.occupied} />
            <Count
              label="Vacant"
              icon={CheckCircle2}
              value={totals.vacant}
              tone={totals.vacant === 0 ? "critical" : "ok"}
            />
            <Count
              label="Discharge Pending"
              icon={LogOut}
              value={pendingTotal}
              tone={pendingTotal > 0 ? "warn" : "quiet"}
            />
            <Count label="Reserved" icon={CalendarClock} value={totals.reserved} tone="quiet" />
            <Count label="Cleaning" icon={Sparkles} value={totals.cleaning} tone="quiet" />
            <Count label="Maintenance" icon={Wrench} value={totals.maintenance} tone="quiet" />
          </ul>
          <div className="border-t border-line bg-surface-3 px-gutter-sm py-[10px] sm:px-gutter">
            <BoardLegend />
          </div>
        </Card>
      </section>

      {/* ── Wards ─────────────────────────────────────────────────────────
          A ward of eight beds or fewer takes half the row, so the board fills
          its width instead of trailing off into empty grid. */}
      <div className="grid grid-cols-12 gap-stack">
        {board.map((w) => (
          <WardSection key={w.id} ward={w} highlightBedId={justAdmitted?.bed.id} />
        ))}
      </div>
    </>
  );
}

/**
 * One figure cell of the summary card: the micro-label, the number on the
 * shared figure scale (FigureValue, 28px), and anything under it (the meter).
 * The icon is decorative; it takes the figure's tone only where the figure
 * has one worth seeing.
 */
function Count({
  label,
  icon: Icon,
  value,
  unit,
  tone = "default",
  children,
}: {
  label: string;
  icon: LucideIcon;
  value: number;
  unit?: string;
  tone?: FigureTone;
  children?: React.ReactNode;
}) {
  const iconTone: Partial<Record<FigureTone, string>> = {
    ok: "text-ok",
    warn: "text-warn",
    critical: "text-critical",
  };
  return (
    <StatCell label={label} icon={<Icon strokeWidth={2} />} iconClassName={iconTone[tone]}>
      <FigureValue value={value} unit={unit} tone={tone} className="mt-[6px]" />
      {children}
    </StatCell>
  );
}

function WardSection({ ward, highlightBedId }: { ward: BoardWard; highlightBedId?: number }) {
  const pending = countPending(ward.beds);
  return (
    <Panel
      className={ward.total > 8 ? "col-span-12" : "col-span-12 md:col-span-6"}
      bodyClassName="bg-surface-2 p-[12px]"
      title={ward.name}
      note={<span className="tnum">{inr(ward.dailyRate)}/day</span>}
      actions={
        <span className="flex items-center gap-[10px]">
          <OccupancyMeter
            occupied={ward.occupied}
            pending={pending}
            total={ward.total}
            className="w-[80px]"
          />
          <span className="tnum text-label font-semibold text-ink">
            {ward.occupied}
            <span className="font-normal text-ink-3">/{ward.total}</span>
          </span>
          <span className="microlabel">Occupied</span>
        </span>
      }
    >
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-[6px]">
        {ward.beds.map((b) => (
          <li key={b.id} className="flex min-w-0 flex-col">
            <BedTile bed={b} ward={ward} highlight={b.id === highlightBedId} />
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/**
 * A bed is a tile, not a card: one fixed rectangle, four lines of hierarchy.
 * The bed number identifies it, the patient names it, the consultant qualifies
 * it and the day-of-stay chip times it. Occupied tiles are white and lift off
 * the board; free tiles sit flush with it and recede, and say their state in
 * words. Every tile opens its bed: the ward record when someone is in it,
 * otherwise the housekeeping actions (reserve, mark cleaned, maintenance) for
 * its current state.
 *
 * Test hooks: the link's `title` ("<bed> · <state>[ detail]", or with the
 * patient and UHID), `data-moved-in`, and the bed number as its own element.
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
  const tone = BED_STATE_TONE[bed.state];
  // The bed just admitted into: its own ring, apart from the focus ring.
  const ring = highlight && "ring-2 ring-accent ring-offset-2 ring-offset-surface-2";

  if (!bed.occupant) {
    const detail =
      bed.state === "reserved"
        ? bed.reservedFor
          ? `for ${bed.reservedFor.patientName}`
          : "for an admission"
        : bed.state === "maintenance"
          ? (bed.note ?? "Out of service")
          : bed.state === "cleaning"
            ? "Housekeeping"
            : null;
    return (
      <Link
        href={`/beds/${bed.id}`}
        title={`${bed.bedNumber} · ${BED_STATE_LABEL[bed.state]}${detail ? ` ${detail}` : ""}`}
        className={cn(TILE_BASE, "flex-1", t.shell, t.hover, ring)}
      >
        <TileRail state={bed.state} />
        <span className={cn("tnum shrink-0 text-[12.5px] font-semibold leading-[16px]", t.number)}>
          {bed.bedNumber}
        </span>
        <span className={cn(TILE_WELL, "leading-[14px]")}>
          <span className={cn("block text-[12px] font-medium", TONE_TEXT[tone])}>{BED_STATE_LABEL[bed.state]}</span>
          {detail && <span className="block truncate text-[11px] text-ink-3">{detail}</span>}
        </span>
        <span className="tnum mt-[3px] shrink-0 text-[11px] leading-[12px] text-ink-3">
          {inr(ward.dailyRate)}/day
        </span>
      </Link>
    );
  }

  const o = bed.occupant;
  const movedIn = o.movedIn ? `Moved in from ${o.movedIn.from}, ${fmtDateTime(o.movedIn.at)}` : null;
  return (
    <Link
      href={`/beds/${bed.id}`}
      title={`${bed.bedNumber} · ${BED_STATE_LABEL[bed.state]} · ${o.patientName} (${o.uhid})${movedIn ? ` · ${movedIn}` : ""}`}
      data-moved-in={o.movedIn ? o.movedIn.from : undefined}
      className={cn(TILE_BASE, "flex-1", t.shell, t.hover, ring)}
    >
      <TileRail state={bed.state} />
      <span className="flex h-[16px] shrink-0 items-center justify-between gap-[4px]">
        <span className={cn("tnum text-[12.5px] font-semibold leading-[16px]", t.number)}>
          {bed.bedNumber}
        </span>
        <span className="sr-only">{BED_STATE_LABEL[bed.state]}</span>
        <span
          className={cn(
            "tnum inline-flex shrink-0 items-center gap-[3px] rounded-chip border px-[5px] text-[11px] font-semibold leading-[14px]",
            TONE_SOFT[tone]
          )}
        >
          {/* A shape as well as a colour: discharge pending is never told by amber alone. */}
          {bed.state === "discharge_pending" && (
            <LogOut size={11} strokeWidth={2.5} aria-hidden className="shrink-0" />
          )}
          {/* Came to this bed by a move during the stay (GAP-005). */}
          {movedIn && (
            <>
              <ArrowRightLeft size={11} strokeWidth={2.5} aria-hidden className="shrink-0" />
              <span className="sr-only">{movedIn}. </span>
            </>
          )}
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
      <span className="mt-[3px] shrink-0 truncate text-[11px] leading-[12px] text-ink-3">
        {o.consultantName}
      </span>
    </Link>
  );
}
