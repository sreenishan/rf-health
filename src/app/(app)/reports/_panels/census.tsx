import Link from "next/link";
import { inr } from "@/lib/money";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { Census } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { DayBars, Meter, PanelTitle, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * Census and occupancy — where the beds are and how they turn over.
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
      title={<PanelTitle title="Census & Occupancy" note="beds held now" />}
      actions={
        <span className="flex items-baseline gap-2">
          <span className="tnum text-[13px] font-semibold text-ink">
            {beds.occupied}
            <span className="font-normal text-ink-3">/{beds.total}</span>
          </span>
          <span className="microlabel">Occupied</span>
        </span>
      }
    >
      {wards.length === 0 ? (
        <EmptyState
          title="No wards configured"
          message="Occupancy is counted off the ward and bed masters. Add a ward and its beds and this table fills itself."
          action={
            <Link
              href="/masters/wards"
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Open ward master
            </Link>
          }
        />
      ) : (
        <Table density="compact">
          <THead>
            <TR>
              <TH>Ward</TH>
              <TH numeric className="w-[74px]">
                Tariff
              </TH>
              <TH numeric className="w-[46px]">
                Beds
              </TH>
              <TH numeric className="w-[46px]">
                Occ.
              </TH>
              <TH numeric className="w-[46px]">
                Free
              </TH>
              <TH className="w-[120px]">Occupancy</TH>
            </TR>
          </THead>
          <TBody>
            {wards.map((w) => (
              <TR key={w.id}>
                <TD className="whitespace-nowrap font-medium">{w.name}</TD>
                <TD numeric className="text-[12px] text-ink-3">
                  {inr(w.dailyRate)}
                </TD>
                <TD numeric className="text-ink-2">
                  {w.total}
                </TD>
                <TD numeric className="font-semibold">
                  {w.occupied}
                </TD>
                <TD
                  numeric
                  className={cn("text-ink-2", w.vacant === 0 && w.total > 0 && "text-critical")}
                >
                  {w.vacant}
                </TD>
                <TD>
                  <span className="flex items-center gap-2">
                    <Meter
                      total={w.total}
                      segments={[
                        {
                          value: w.occupied - w.pending,
                          className: "bg-info",
                          label: "occupied",
                        },
                        { value: w.pending, className: "bg-warn", label: "discharge pending" },
                      ]}
                      className="w-[60px]"
                    />
                    <span className="tnum w-8 text-right text-[12px] text-ink-2">{w.percent}%</span>
                  </span>
                </TD>
              </TR>
            ))}
          </TBody>
          <tfoot className="border-t-2 border-ink">
            <TR className="hover:bg-transparent">
              <TD className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink">
                All wards
              </TD>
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
                <span className="flex items-center gap-2">
                  <Meter
                    total={beds.total}
                    segments={[
                      { value: beds.occupied - beds.pending, className: "bg-info", label: "occupied" },
                      { value: beds.pending, className: "bg-warn", label: "discharge pending" },
                    ]}
                    className="w-[60px]"
                  />
                  <span
                    className={cn(
                      "tnum w-8 text-right text-[12px] font-semibold",
                      beds.percent >= 90 ? "text-critical" : "text-ink"
                    )}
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
          One column per day, every day drawn even when nothing happened — a
          quiet Sunday in the middle of a week is part of the shape. */}
      <SubHead
        title="Daily movement"
        right={`${census.admissionsInPeriod} in · ${census.dischargesInPeriod} out · ${range.days} day${range.days === 1 ? "" : "s"}`}
        className="border-t"
      />
      <div className="grid grid-cols-2 gap-x-4 px-2.5 py-2.5">
        <div>
          <DayBars
            series={census.admissionSeries}
            tone="info"
            scaleTo={sharedPeak}
            className="w-full"
          />
          <TrendCaption
            left="Admissions"
            right={`${census.admissionSeries.total} · peak ${peakIn}/day`}
          />
        </div>
        <div>
          <DayBars series={census.dischargeSeries} scaleTo={sharedPeak} className="w-full" />
          <TrendCaption
            left="Discharges"
            right={`${census.dischargeSeries.total} · peak ${peakOut}/day`}
          />
        </div>
      </div>
    </Panel>
  );
}
