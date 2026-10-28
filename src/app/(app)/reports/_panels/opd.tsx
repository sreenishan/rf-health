import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { ENCOUNTER_STATUS, STATUS_TONE } from "@/lib/constants";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { Table, TBody, TD, TR } from "@/components/ui/table";
import { TONE_FILL } from "@/components/ui/tone";
import type { OpdActivity } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { DayBars, HeaderFigure, ShareBar, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * OPD activity: who came, who they saw, and how far down the queue they got.
 *
 * The status split is the one place on this page where colour is not ink:
 * those are the lifecycle tones the queue itself uses (STATUS_TONE, the one
 * map), drawn with the shared Progress and named in words beside a dot, as on
 * the dashboard's OPD today card, so the split never rests on colour alone.
 * A department or a consultant longer than its column wraps between its words
 * (from a tablet up), so a long name never widens the half-panel tables.
 */
/**
 * The two footfall tables have only a name, a count and a bar, so on a phone the name wraps between its words in
 * place of the shared table's one-line sideways scroll (D22): the 52px count and the 96px bar stay in view.
 */
const PHONE_WRAP = "max-sm:[&_td]:whitespace-normal";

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
      className="col-span-12 min-[1760px]:col-span-7"
      bodyClassName="p-0"
      title="OPD Activity"
      note={range.isToday ? "out-patient footfall today" : "out-patient footfall in period"}
      actions={<HeaderFigure value={opd.total} label="Visits" />}
    >
      {opd.total === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title="No out-patient visits in this period"
          message="Nobody was booked into OPD between these dates. Widen the range, or open the queue to see who is booked today."
          action={
            <Link href="/opd" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Open OPD Queue
            </Link>
          }
        />
      ) : (
        <>
          {/* ── Where the queue stands ──────────────────────────────────── */}
          <div className="border-b border-line px-gutter-sm py-[14px]">
            <Progress
              total={opd.total}
              segments={opd.statuses.map((s) => ({
                value: s.count,
                tone: STATUS_TONE[s.status],
                label: ENCOUNTER_STATUS[s.status],
              }))}
            />
            <div className="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[6px]">
              <ul className="flex flex-wrap gap-x-[16px] gap-y-[6px] text-label text-ink-3">
                {opd.statuses.map((s) => (
                  <li key={s.status} className="flex items-center gap-[6px]">
                    <span
                      aria-hidden
                      className={`h-[8px] w-[8px] shrink-0 rounded-full ${TONE_FILL[STATUS_TONE[s.status]]}`}
                    />
                    {ENCOUNTER_STATUS[s.status]}
                    <span className="font-semibold text-ink tnum">{s.count}</span>
                  </li>
                ))}
              </ul>
              <span className="ml-auto text-label text-ink-3">
                <span className="font-semibold text-ink-2 tnum">{opd.openQueue}</span> still short of consulted
              </span>
            </div>
          </div>

          {/* ── Footfall split two ways ─────────────────────────────────── */}
          <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
            <div className="min-w-0">
              <SubHead title="By department" right={`${opd.departments.length}`} />
              <Table density="compact" className={PHONE_WRAP}>
                <caption className="sr-only">Out-patient visits by department</caption>
                <TBody>
                  {opd.departments.map((d) => (
                    <TR key={d.label}>
                      <TD>{d.label}</TD>
                      <TD numeric className="w-[52px] font-semibold">
                        {d.count}
                      </TD>
                      <TD className="w-[96px]">
                        <ShareBar value={d.count} max={maxDept} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>

            <div className="min-w-0">
              <SubHead title="By consultant" right={`${opd.consultants.length}`} />
              <Table density="compact" className={PHONE_WRAP}>
                <caption className="sr-only">Out-patient visits by consultant</caption>
                <TBody>
                  {opd.consultants.map((c) => (
                    <TR key={c.label}>
                      <TD>
                        {c.label}
                        {c.sub && <span className="ml-[6px] whitespace-nowrap text-label text-ink-3">{c.sub}</span>}
                      </TD>
                      <TD numeric className="w-[52px] font-semibold">
                        {c.count}
                      </TD>
                      <TD className="w-[96px]">
                        <ShareBar value={c.count} max={maxCons} />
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
      <div className="px-gutter-sm py-[16px]">
        <DayBars series={opd.series} ticks className="w-full" />
        <TrendCaption
          left={`OPD visits per day · ${range.label}`}
          right={opd.total > 0 ? `${opd.total} total · peak ${peak}/day` : "no visits"}
        />
      </div>
    </Panel>
  );
}
