import { TextLink } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Panel } from "@/components/ui/panel";
import { StatValue } from "@/components/ui/stat";
import { Table, TBody, TD, TR } from "@/components/ui/table";
import type { Diagnostics } from "../_lib/report-data";
import type { DateRange } from "../_lib/range";
import { Backlog, DayBars, HeaderFigure, ShareBar, SubHead, TrendCaption } from "../_lib/report-ui";

/**
 * Diagnostics: volume on the left of each column, and the backlog on the
 * right of it.
 *
 * The backlog is the point of this panel. A laboratory is not judged on how
 * many samples it ran but on how many are sitting unresulted, and a radiology
 * department on how many studies are waiting to be reported. Both are counted
 * as an absence: an order with no result row is awaiting a result, and a study
 * with no report row is awaiting a report. That means the figures are correct
 * from the first day the lab module writes anything at all; before then they
 * read as a full backlog, which is exactly what an empty result table means.
 */
const TOP_N = 7;

export function DiagnosticsPanel({
  diagnostics,
  range,
}: {
  diagnostics: Diagnostics;
  range: DateRange;
}) {
  const { lab, radiology } = diagnostics;

  return (
    <Panel
      className="col-span-12 min-[1760px]:col-span-7"
      bodyClassName="p-0"
      title="Diagnostics"
      note="ordered in period · backlog as it stands"
      actions={
        <HeaderFigure
          label="Awaiting"
          labelFirst
          tone={lab.awaitingCollection + lab.awaitingResult + radiology.awaitingReport > 0 ? "warn" : "ok"}
          value={lab.awaitingCollection + lab.awaitingResult + lab.awaitingValidation + radiology.awaitingReport}
        />
      }
    >
      <div className="grid grid-cols-1 divide-y divide-line md:grid-cols-2 md:divide-x md:divide-y-0">
        {/* ── Laboratory ───────────────────────────────────────────────── */}
        <section className="min-w-0">
          <SubHead title="Laboratory" right={`${lab.ordered} ordered`} />
          {lab.ordered === 0 ? (
            <EmptyState
              variant="line"
              title={
                <>
                  No laboratory test was ordered between these dates. Tests are raised from the consultation
                  screen and land on the <TextLink href="/lab">laboratory worklist</TextLink>.
                </>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-[16px] border-b border-line px-gutter-sm py-[14px]">
                <StatValue label="Ordered" value={lab.ordered} size="md" />
                <StatValue
                  label="Released"
                  value={lab.validated}
                  size="md"
                  tone={lab.validated > 0 ? "ok" : "quiet"}
                  note={`${lab.resulted} resulted`}
                />
              </div>

              <div className="border-b border-line px-gutter-sm py-[14px]">
                <DayBars series={lab.series} ticks className="w-full" />
                <TrendCaption left="Orders per day" />
              </div>

              <div className="border-b border-line px-gutter-sm py-[6px]">
                <Backlog label="Awaiting sample collection" value={lab.awaitingCollection} of={lab.ordered} />
                <Backlog label="Awaiting result entry" value={lab.awaitingResult} of={lab.ordered} />
                <Backlog label="Awaiting release" value={lab.awaitingValidation} of={lab.ordered} />
              </div>

              <SubHead title="Top tests" right={`${lab.tests.length} distinct`} />
              <VolumeTable rows={lab.tests} />
            </>
          )}
        </section>

        {/* ── Radiology ────────────────────────────────────────────────── */}
        <section className="min-w-0">
          <SubHead title="Radiology" right={`${radiology.ordered} ordered`} />
          {radiology.ordered === 0 ? (
            <EmptyState
              variant="line"
              title={
                <>
                  No imaging study was ordered between these dates ({range.label}). Studies raised on a
                  consultation appear on the <TextLink href="/radiology">radiology worklist</TextLink> and are
                  counted here once ordered.
                </>
              }
            />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-x-[16px] border-b border-line px-gutter-sm py-[14px]">
                <StatValue label="Ordered" value={radiology.ordered} size="md" />
                <StatValue
                  label="Reported"
                  value={radiology.reported}
                  size="md"
                  tone={radiology.reported > 0 ? "ok" : "quiet"}
                  note={`${radiology.performed} performed`}
                />
              </div>

              <div className="border-b border-line px-gutter-sm py-[14px]">
                <DayBars series={radiology.series} ticks className="w-full" />
                <TrendCaption left="Orders per day" />
              </div>

              <div className="border-b border-line px-gutter-sm py-[6px]">
                <Backlog label="Awaiting the study" value={radiology.awaitingStudy} of={radiology.ordered} />
                <Backlog label="Awaiting report" value={radiology.awaitingReport} of={radiology.ordered} />
              </div>

              <SubHead title="By modality" right={`${radiology.modalities.length} in use`} />
              <VolumeTable rows={radiology.modalities} />
            </>
          )}
        </section>
      </div>
    </Panel>
  );
}

/**
 * Volume with its own backlog beside it: the amber count is how many of that
 * test's orders are still unfinished, so a heavy line and a stuck line are
 * distinguishable at a glance rather than by reading two tables against
 * each other.
 */
function VolumeTable({ rows }: { rows: { label: string; count: number; pending: number }[] }) {
  const shown = rows.slice(0, TOP_N);
  const rest = rows.length - shown.length;
  const max = rows.reduce((m, r) => Math.max(m, r.count), 0);

  return (
    <>
      <Table density="compact" className="table-fixed">
        <TBody>
          {shown.map((r) => (
            <TR key={r.label}>
              <TD title={r.label}>
                {/* A long test or study name wraps inside its fixed column (on a phone too, where the table keeps its cells on one line), never cut with an ellipsis. */}
                <span className="block whitespace-normal break-words">{r.label}</span>
              </TD>
              <TD numeric className="w-[52px] font-semibold">
                {r.count}
              </TD>
              <TD className="w-[76px]">
                <ShareBar value={r.count} max={max} />
              </TD>
              <TD
                numeric
                className={`w-[84px] whitespace-nowrap text-label ${r.pending > 0 ? "text-warn" : "text-ink-3"}`}
              >
                {r.pending > 0 ? `${r.pending} open` : "clear"}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
      {rest > 0 && (
        <p className="border-t border-line px-gutter-sm py-[8px] text-caption text-ink-3">
          + {rest} further {rest === 1 ? "line" : "lines"} of lower volume
        </p>
      )}
    </>
  );
}
