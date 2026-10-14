import { PageHeader, StatStrip } from "@/components/ui/panel";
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
import { Figure, FigureRule, Meter, oneDp } from "./_lib/report-ui";
import { CensusPanel } from "./_panels/census";
import { ClinicalMixPanel } from "./_panels/clinical-mix";
import { DiagnosticsPanel } from "./_panels/diagnostics";
import { OpdPanel } from "./_panels/opd";
import { RevenuePanel } from "./_panels/revenue";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Reports & MIS — the management view.
 *
 * An instrument panel, not an analytics page. It answers the five questions a
 * hospital administrator asks every morning, in the order they ask them: how
 * full are we, how busy was out-patients, what did we bill, what is the lab
 * sitting on, and what are we treating.
 *
 * Two kinds of reading, and the page never mixes them silently. The strip at
 * the top is AS OF NOW — beds held this second, movement since midnight. Every
 * panel below is measured across the period in the URL, which defaults to the
 * last seven days and is stated in the subtitle so no figure is ambiguous about
 * what it counts.
 *
 * Every number is a query. Where a table is still empty the panel says what
 * would fill it rather than drawing a zero and calling it a trend.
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
            {range.label} · {range.days} day{range.days === 1 ? "" : "s"} · every figure is a live
            query against the operational database
          </>
        }
        actions={<RangeControl range={range} />}
      />

      {/* ── As of now ───────────────────────────────────────────────────────
          Bed state and today's movement do not belong to the reporting period
          — a manager reading a 30-day report still wants to know how many beds
          are free this minute. Kept in its own strip and labelled as such. */}
      <StatStrip className="gap-x-6 py-2.5">
        <Figure
          label="Inpatients Now"
          value={census.inpatientsNow}
          note={census.beds.pending > 0 ? `${census.beds.pending} pending discharge` : undefined}
        />
        <FigureRule />
        <Figure
          label="Occupancy"
          value={census.beds.percent}
          unit="%"
          tone={census.beds.percent >= 90 ? "critical" : "default"}
          note={`${census.beds.occupied} of ${census.beds.total} beds · ${census.beds.vacant} free`}
          after={
            <Meter
              total={census.beds.total}
              segments={[
                {
                  value: census.beds.occupied - census.beds.pending,
                  className: "bg-info",
                  label: "occupied",
                },
                { value: census.beds.pending, className: "bg-warn", label: "discharge pending" },
              ]}
              className="w-[120px]"
            />
          }
        />
        <FigureRule />
        <Figure label="Admissions Today" value={census.admissionsToday} />
        <FigureRule />
        <Figure label="Discharges Today" value={census.dischargesToday} />
        <FigureRule />
        <Figure
          label="Avg Length of Stay"
          value={oneDp(census.alos)}
          unit=" days"
          tone={census.alos === null ? "muted" : "default"}
          note={
            census.alosBasis === 0
              ? "no discharge in period"
              : `mean of ${census.alosBasis} discharge${census.alosBasis === 1 ? "" : "s"} in period`
          }
        />
        <FigureRule />
        <Figure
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
        <span className="ml-auto self-end text-[10.5px] leading-none text-ink-3">
          As of {fmtTime(now)}
        </span>
      </StatStrip>

      <div className="grid grid-cols-12 items-start gap-4">
        <CensusPanel census={census} range={range} />
        <OpdPanel opd={opd} registrations={registrations} range={range} />
        <RevenuePanel revenue={revenue} range={range} />
        <DiagnosticsPanel diagnostics={diagnostics} range={range} />
        <ClinicalMixPanel mix={mix} range={range} />
      </div>
    </>
  );
}
