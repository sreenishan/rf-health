import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { ENCOUNTER_STATUS, STATUS_TONE } from "@/lib/constants";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TR } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { OpdActivity } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { DayBars, Meter, PanelTitle, RankBar, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * OPD activity — who came, who they saw, and how far down the queue they got.
 *
 * The status split is the one place on this page where colour is not ink: those
 * are the lifecycle colours the queue itself uses, so a manager reading the bar
 * is reading the same amber "still waiting" they see on /opd.
 */

/** Lifecycle tone → the fill the queue bar and its legend share. */
export const TONE_FILL: Record<string, string> = {
  neutral: "bg-ink-3",
  info: "bg-info",
  warn: "bg-warn",
  ok: "bg-ok",
  done: "bg-done",
};

export function OpdPanel({
  opd,
  registrations,
  range,
}: {
  opd: OpdActivity;
  registrations: number;
  range: DateRange;
}) {
  const maxDept = opd.departments.reduce((m, d) => Math.max(m, d.count), 0);
  const maxCons = opd.consultants.reduce((m, d) => Math.max(m, d.count), 0);
  const peak = opd.series.points.reduce((m, p) => Math.max(m, p.value), 0);

  return (
    <Panel
      className="col-span-12 2xl:col-span-7"
      bodyClassName="p-0"
      title={
        <PanelTitle
          title="OPD Activity"
          note={range.isToday ? "out-patient footfall today" : "out-patient footfall in period"}
        />
      }
      actions={
        <span className="flex items-baseline gap-2">
          <span className="tnum text-[13px] font-semibold text-ink">{opd.total}</span>
          <span className="microlabel">Visits</span>
        </span>
      }
    >
      {opd.total === 0 ? (
        <EmptyState
          icon={<ClipboardList size={26} strokeWidth={1.5} />}
          title="No out-patient visits in this period"
          message="Nobody was booked into OPD between these dates. Widen the range, or open the queue to see who is booked today."
          action={
            <Link href="/opd" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Open OPD queue
            </Link>
          }
        />
      ) : (
        <>
          {/* ── Where the queue stands ──────────────────────────────────── */}
          <div className="border-b border-line px-[20px] py-2.5">
            <Meter
              total={opd.total}
              height="h-2"
              className="w-full"
              segments={opd.statuses.map((s) => ({
                value: s.count,
                className: TONE_FILL[STATUS_TONE[s.status]] ?? "bg-ink-3",
                label: ENCOUNTER_STATUS[s.status],
              }))}
            />
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
              {opd.statuses.map((s) => (
                <span key={s.status} className="flex items-baseline gap-1.5 text-[11px] text-ink-3">
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 translate-y-[-1px] rounded-full",
                      TONE_FILL[STATUS_TONE[s.status]] ?? "bg-ink-3"
                    )}
                  />
                  {ENCOUNTER_STATUS[s.status]}
                  <span className="tnum font-semibold text-ink">{s.count}</span>
                </span>
              ))}
              <span className="ml-auto text-[11px] text-ink-3">
                {opd.openQueue} still short of consulted
              </span>
            </div>
          </div>

          {/* ── Footfall split two ways ─────────────────────────────────── */}
          <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <div className="min-w-0">
              <SubHead title="By department" right={`${opd.departments.length}`} />
              <Table density="compact">
                <caption className="sr-only">Out-patient visits by department</caption>
                <TBody>
                  {opd.departments.map((d) => (
                    <TR key={d.label}>
                      <TD className="h-8 whitespace-nowrap">{d.label}</TD>
                      <TD numeric className="h-8 w-[42px] font-semibold">
                        {d.count}
                      </TD>
                      <TD className="h-8 w-[76px] pr-2.5">
                        <RankBar value={d.count} max={maxDept} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="min-w-0">
              <SubHead title="By consultant" right={`${opd.consultants.length}`} />
              <Table density="compact">
                <caption className="sr-only">Out-patient visits by consultant</caption>
                <TBody>
                  {opd.consultants.map((c) => (
                    <TR key={c.label}>
                      <TD className="h-8 whitespace-nowrap">
                        {c.label}
                        {c.sub && (
                          <span className="ml-1.5 text-[11px] text-ink-3">{c.sub}</span>
                        )}
                      </TD>
                      <TD numeric className="h-8 w-[42px] font-semibold">
                        {c.count}
                      </TD>
                      <TD className="h-8 w-[76px] pr-2.5">
                        <RankBar value={c.count} max={maxCons} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          </div>
        </>
      )}

      {/* ── Daily footfall, always drawn ────────────────────────────────── */}
      <SubHead
        title="Daily footfall"
        right={`${registrations} new registration${registrations === 1 ? "" : "s"} in period`}
        className="border-t"
      />
      <div className="px-2.5 py-2.5">
        <DayBars series={opd.series} className="w-full" />
        <TrendCaption
          left={`OPD visits per day · ${range.label}`}
          right={opd.total > 0 ? `${opd.total} total · peak ${peak}/day` : "no visits"}
        />
      </div>
    </Panel>
  );
}
