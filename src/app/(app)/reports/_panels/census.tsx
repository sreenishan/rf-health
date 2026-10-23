import Link from "next/link";
import { BedDouble } from "lucide-react";
import { inr } from "@/lib/money";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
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
 */
export function CensusPanel({ census, range }: { census: Census; range: DateRange }) {
  const { beds, wards } = census;
  const peakIn = census.admissionSeries.points.reduce((m, p) => Math.max(m, p.value), 0);
  const peakOut = census.dischargeSeries.points.reduce((m, p) => Math.max(m, p.value), 0);
  // In and out are read against each other, so they are drawn to one scale.
  const sharedPeak = Math.max(peakIn, peakOut);

  return (
    <Panel
      className="col-span-12 2xl:col-span-5"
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
              Open ward master
            </Link>
          }
        />
      ) : (
        <Table density="compact">
          <THead>
            <TR>
              <TH>Ward</TH>
              <TH numeric className="w-[84px]">
                Tariff
              </TH>
              <TH numeric className="w-[56px]">
                Beds
              </TH>
              <TH numeric className="w-[56px]">
                Occ.
              </TH>
              <TH numeric className="w-[56px]">
                Free
              </TH>
              <TH className="w-[140px]">Occupancy</TH>
            </TR>
          </THead>
          <TBody>
            {wards.map((w) => (
              <TR key={w.id}>
                <TD className="whitespace-nowrap font-medium">{w.name}</TD>
                <TD numeric className="text-label text-ink-3">
                  {inr(w.dailyRate)}
                </TD>
                <TD numeric className="text-ink-2">
                  {w.total}
                </TD>
                <TD numeric className="font-semibold">
                  {w.occupied}
                </TD>
                <TD numeric className={cn("text-ink-2", w.vacant === 0 && w.total > 0 && "text-critical")}>
                  {w.vacant}
                </TD>
                <TD>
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
                </TD>
              </TR>
            ))}
          </TBody>
          <tfoot className="border-t border-line-2 bg-surface-3">
            <TR className="hover:bg-transparent">
              <TD className="text-micro font-semibold uppercase tracking-[0.06em] text-ink-2">All wards</TD>
              <TD />
              <TD numeric className="font-semibold">
                {beds.total}
              </TD>
              <TD numeric className="font-semibold">
                {beds.occupied}
              </TD>
              <TD numeric className="font-semibold">
                {beds.vacant}
              </TD>
              <TD>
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
              </TD>
            </TR>
          </tfoot>
        </Table>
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
