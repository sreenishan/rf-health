import * as React from "react";
import { Clock } from "lucide-react";
import { Card } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/panel";
import { Progress } from "@/components/ui/progress";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { fmtTime } from "@/lib/utils";
import { resolveRange } from "./_lib/range";
import { RangeControl } from "./_lib/range-control";
import {
  getCensus,
  getClinicalMix,
  getDiagnostics,
  getNewRegistrations,
  getOpdActivity,
  getRevenue,
} from "./_lib/report-data";
import { oneDp } from "./_lib/report-ui";
import { CensusPanel } from "./_panels/census";
import { ClinicalMixPanel } from "./_panels/clinical-mix";
import { DiagnosticsPanel } from "./_panels/diagnostics";
import { OpdPanel } from "./_panels/opd";
import { RevenuePanel } from "./_panels/revenue";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Reports & MIS: the management view.
 *
 * An instrument panel, not an analytics page. It answers the five questions a
 * hospital administrator asks every morning, in the order they ask them: how
 * full are we, how busy was out-patients, what did we bill, what is the lab
 * sitting on, and what are we treating.
 *
 * Two kinds of reading, and the page never mixes them silently. The figure
 * card at the top is AS OF NOW: beds held this second, movement since
 * midnight. Every panel below is measured across the period in the URL, which
 * defaults to the last seven days and is stated in the subtitle so no figure is
 * ambiguous about what it counts.
 *
 * Every number is a query. Where a table is still empty the panel says what
 * would fill it rather than drawing a zero and calling it a trend.
 *
 * Presentation (Wave 7): the shared PageHeader, a figure card of shared
 * figure cells (StatCell and FigureValue, the OPD Queue's card, #22) in place
 * of the strip of local figures and rules, the shared Progress for occupancy,
 * and the period presets on the shared SegmentedNav (RangeControl).
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  await requirePageAccess();
  await ensureSeeded();

  const range = resolveRange(await searchParams);

  // Six independent sections: read together, not one round trip after another.
  const [census, opd, revenue, diagnostics, mix, registrations] = await Promise.all([
    getCensus(range),
    getOpdActivity(range),
    getRevenue(range),
    getDiagnostics(range),
    getClinicalMix(range),
    getNewRegistrations(range),
  ]);

  const now = new Date();

  return (
    <>
      <PageHeader
        title="Reports & MIS"
        subtitle={
          <>
            <span className="font-medium text-ink-2">{range.label}</span> · {range.days} day
            {range.days === 1 ? "" : "s"} · every figure is a live query against the operational database
          </>
        }
        actions={<RangeControl range={range} />}
      />

      {/* ── As of now ───────────────────────────────────────────────────────
          Bed state and today's movement do not belong to the reporting period:
          a manager reading a 30-day report still wants to know how many beds
          are free this minute. Kept in its own card and stamped with the time.
          Two readings a row on a phone, three on a tablet, all six in one row
          on a wide card; the separators are the card's hairline showing through
          a 1px grid gap, so they follow the cells however the grid wraps. */}
      <section aria-label="As of now" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[600px]:grid-cols-3 @min-[1080px]:grid-cols-6">
            <Reading
              label="Inpatients Now"
              value={census.inpatientsNow}
              note={census.beds.pending > 0 ? `${census.beds.pending} pending discharge` : undefined}
            />
            <Reading
              label="Occupancy"
              value={census.beds.percent}
              unit="%"
              tone={census.beds.percent >= 90 ? "critical" : "default"}
              note={`${census.beds.occupied} of ${census.beds.total} beds · ${census.beds.vacant} free`}
              aside={
                <Progress
                  total={census.beds.total}
                  segments={[
                    { value: census.beds.occupied - census.beds.pending, tone: "info", label: "occupied" },
                    { value: census.beds.pending, tone: "warn", label: "discharge pending" },
                  ]}
                  className="w-[72px] shrink-0"
                />
              }
            />
            <Reading label="Admissions Today" value={census.admissionsToday} />
            <Reading label="Discharges Today" value={census.dischargesToday} />
            <Reading
              label="Avg Length of Stay"
              value={oneDp(census.alos)}
              unit=" days"
              tone={census.alos === null ? "quiet" : "default"}
              note={
                census.alosBasis === 0
                  ? "no discharge in period"
                  : `mean of ${census.alosBasis} discharge${census.alosBasis === 1 ? "" : "s"} in period`
              }
            />
            <Reading
              label="Current Stays"
              value={oneDp(census.meanStaySoFar)}
              unit=" days"
              tone="muted"
              note={
                census.inpatientsNow === 0
                  ? "no one on the floor"
                  : `mean day of stay, ${census.inpatientsNow} inpatients`
              }
            />
          </ul>
          <p className="flex items-center justify-end gap-[6px] border-t border-line bg-surface-3 px-gutter-sm py-[7px] text-caption text-ink-3 tnum">
            <Clock size={13} strokeWidth={2} aria-hidden className="shrink-0" />
            As of {fmtTime(now)}
          </p>
        </Card>
      </section>

      {/* Each panel has the page's width up to a 1760px window; from there the census and the clinical mix take
          five columns beside the seven of OPD Activity and Diagnostics, so the census table stays a table. */}
      <div className="grid grid-cols-12 items-start gap-stack">
        <CensusPanel census={census} range={range} />
        <OpdPanel opd={opd} registrations={registrations} range={range} />
        <RevenuePanel revenue={revenue} range={range} />
        <DiagnosticsPanel diagnostics={diagnostics} range={range} />
        <ClinicalMixPanel mix={mix} range={range} />
      </div>
    </>
  );
}

/**
 * One reading of the "as of now" card, in the shared figure cell (StatCell, a white cell over the card's
 * hairline, as on the OPD Queue): its label, the number at the secondary figure size with a bar beside it where
 * there is one, then one line of support.
 */
function Reading({
  label,
  value,
  unit,
  tone = "default",
  aside,
  note,
}: {
  label: string;
  value: React.ReactNode;
  unit?: string;
  tone?: FigureTone;
  aside?: React.ReactNode;
  note?: string;
}) {
  return (
    <StatCell label={label}>
      <span className="mt-[6px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px]">
        <FigureValue value={value} unit={unit} size="md" tone={tone} />
        {aside}
      </span>
      {note && <span className="mt-[2px] text-label text-ink-3">{note}</span>}
    </StatCell>
  );
}
