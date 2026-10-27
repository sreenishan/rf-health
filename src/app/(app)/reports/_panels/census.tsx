import Link from "next/link";
import { BedDouble } from "lucide-react";
import { inr } from "@/lib/money";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_560, STACK_560_FOOT, stackCell } from "@/components/ui/stacked-table";
import { cn } from "@/lib/utils";
import type { Census } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { DayBars, HeaderFigure, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * Census and occupancy: where the beds are and how they turn over.
 *
 * Two readings sit side by side deliberately. The ward table is a STOCK: who is
 * lying in a bed at this second, counted off open `bed_occupancy` rows exactly
 * as the bed board counts them, so the two screens can never disagree. The bars
 * beneath are a FLOW: how many arrived and left on each day of the period.
 *
 * The ward table (about 480px; a ward's name wraps between its words) is a table from 560px of panel and small stacked records on a phone
 * (STACK_560), so the free beds and the occupancy bar never go behind a sideways scroll. The panel has the
 * page's width up to a 1760px window and five of the twelve columns from there (about 580px or more): at 1536
 * five columns would be about 485px, and the table would stack on a laptop.
 */
const S = STACK_560;
const FOOT = STACK_560_FOOT;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[560px]:text-right";
export function CensusPanel({ census, range }: { census: Census; range: DateRange }) {
  const { beds, wards } = census;
  const peakIn = census.admissionSeries.points.reduce((m, p) => Math.max(m, p.value), 0);
  const peakOut = census.dischargeSeries.points.reduce((m, p) => Math.max(m, p.value), 0);
  // In and out are read against each other, so they are drawn to one scale.
  const sharedPeak = Math.max(peakIn, peakOut);

  return (
    <Panel
      className="col-span-12 min-[1760px]:col-span-5"
      bodyClassName="p-0"
      title="Census & Occupancy"
      note="beds held now"
      actions={
        <HeaderFigure
          value={
            <>
              {beds.occupied}
              <span className="font-normal text-ink-3">/{beds.total}</span>
            </>
          }
          label="Occupied"
        />
      }
    >
      {wards.length === 0 ? (
        <EmptyState
          icon={<BedDouble />}
          title="No wards configured"
          message="Occupancy is counted off the ward and bed masters. Add a ward and its beds and this table fills itself."
          action={
            <Link href="/masters/wards" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Open Ward Master
            </Link>
          }
        />
      ) : (
        <div className="@container">
        <Table density="compact" role="table" aria-label="Census by ward" className={S.table}>
          <THead role="rowgroup" className={S.head}>
            <TR role="row">
              <TH role="columnheader">Ward</TH>
              <TH role="columnheader" numeric className="w-[84px]">
                Tariff
              </TH>
              <TH role="columnheader" numeric className="w-[56px]">
                Beds
              </TH>
              <TH role="columnheader" numeric className="w-[56px]">
                Occ.
              </TH>
              <TH role="columnheader" numeric className="w-[56px]">
                Free
              </TH>
              <TH role="columnheader" className="w-[140px]">
                Occupancy
              </TH>
            </TR>
          </THead>
          <TBody role="rowgroup" className={S.body}>
            {wards.map((w) => (
              <TR key={w.id} role="row" className={S.row}>
                <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                  {w.name}
                </td>
                <td role="cell" data-label="Tariff" className={stackCell(S, { label: true }, cn(NUM, "text-label text-ink-3"))}>
                  {inr(w.dailyRate)}
                </td>
                <td role="cell" data-label="Beds" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                  {w.total}
                </td>
                <td role="cell" data-label="Occ." className={stackCell(S, { label: true }, cn(NUM, "font-semibold"))}>
                  {w.occupied}
                </td>
                <td
                  role="cell"
                  data-label="Free"
                  className={stackCell(S, { label: true }, cn(NUM, "text-ink-2", w.vacant === 0 && w.total > 0 && "text-critical"))}
                >
                  {w.vacant}
                </td>
                <td role="cell" data-label="Occupancy" className={stackCell(S, { label: true })}>
                  <span className="flex items-center gap-[10px]">
                    <Progress
                      total={w.total}
                      segments={[
                        { value: w.occupied - w.pending, tone: "info", label: "occupied" },
                        { value: w.pending, tone: "warn", label: "discharge pending" },
                      ]}
                      className="w-[72px] shrink-0"
                    />
                    <span className="w-[36px] text-right text-label text-ink-2 tnum">{w.percent}%</span>
                  </span>
                </td>
              </TR>
            ))}
          </TBody>
          <tfoot className={cn(FOOT.foot, "border-t border-line-2 bg-surface-3")}>
            <TR role="row" className={cn(FOOT.row, "hover:bg-transparent")}>
              <td role="cell" className={cn(FOOT.cell, FOOT.title, "text-ink-2")}>
                All wards
              </td>
              <td role="cell" className={cn(FOOT.cell, "hidden @min-[560px]:table-cell")} />
              <td role="cell" data-label="Beds" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                {beds.total}
              </td>
              <td role="cell" data-label="Occ." className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                {beds.occupied}
              </td>
              <td role="cell" data-label="Free" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                {beds.vacant}
              </td>
              <td role="cell" data-label="Occupancy" className={cn(FOOT.cell, FOOT.figure, "@min-[560px]:text-left")}>
                <span className="flex items-center gap-[10px]">
                  <Progress
                    total={beds.total}
                    segments={[
                      { value: beds.occupied - beds.pending, tone: "info", label: "occupied" },
                      { value: beds.pending, tone: "warn", label: "discharge pending" },
                    ]}
                    className="w-[72px] shrink-0"
                  />
                  <span
                    className={`w-[36px] text-right text-label font-semibold tnum ${
                      beds.percent >= 90 ? "text-critical" : "text-ink"
                    }`}
                  >
                    {beds.percent}%
                  </span>
                </span>
              </td>
            </TR>
          </tfoot>
        </Table>
        </div>
      )}

      {/* ── Movement across the period ─────────────────────────────────────
          One column per day, every day drawn even when nothing happened: a
          quiet Sunday in the middle of a week is part of the shape. */}
      <SubHead
        title="Daily movement"
        right={`${census.admissionsInPeriod} in · ${census.dischargesInPeriod} out · ${range.days} day${range.days === 1 ? "" : "s"}`}
        className="border-t"
      />
      <div className="grid grid-cols-1 gap-x-[24px] gap-y-[18px] px-gutter-sm py-[16px] sm:grid-cols-2">
        <div className="min-w-0">
          <DayBars series={census.admissionSeries} tone="info" scaleTo={sharedPeak} ticks className="w-full" />
          <TrendCaption left="Admissions" right={`${census.admissionSeries.total} · peak ${peakIn}/day`} />
        </div>
        <div className="min-w-0">
          <DayBars series={census.dischargeSeries} tone="ink" scaleTo={sharedPeak} ticks className="w-full" />
          <TrendCaption left="Discharges" right={`${census.dischargeSeries.total} · peak ${peakOut}/day`} />
        </div>
      </div>
    </Panel>
  );
}
