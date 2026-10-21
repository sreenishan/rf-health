import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  DoorOpen,
  Info,
  LogIn,
  ReceiptText,
  Scissors,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { Sparkline } from "@/components/ui/charts";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { addDays, type DateRange } from "../../reports/_lib/range";
import type { Movement, OpdActivity, Revenue } from "../../reports/_lib/report-data";
import { oneDp, SplitBar } from "../../reports/_lib/report-ui";
import type { AppointmentCounts, Trends } from "../_lib/insights";
import { datesText, periodName, reportsHref, type DashboardPreset } from "../_lib/period";
import { PeriodControl } from "./period-control";
import { ActivityRegion } from "./period-pending";
import { CardHeader, DashCard, DashEmpty, StatValue, TextLink, Trend } from "./ui";

/**
 * Activity: what happened in the chosen period, each figure beside the same
 * figure for the period of equal length just before it. The only part of the
 * dashboard the period drives (with Activity by specialty). Every figure is
 * read through the function Reports & MIS or the module's own screen uses,
 * so a tile always equals the screen it opens for the same dates.
 */

type TileData = {
  figure: string;
  label: string;
  icon: LucideIcon;
  value: number;
  previous: number;
  trend?: number[];
  context?: string;
  href?: string;
};

export type ActivityData = {
  range: DateRange;
  prev: DateRange;
  /** The period asked for, before the 92-day cap (for the Reports link). */
  requested: DateRange;
  capped: boolean;
  presets: DashboardPreset[];
  now: Date;
  opd: OpdActivity;
  prevOpd: OpdActivity;
  registrations: number;
  prevRegistrations: number;
  appts: AppointmentCounts;
  prevAppts: AppointmentCounts;
  census: Movement;
  prevCensus: Movement;
  surgeriesCompleted: number;
  prevSurgeriesCompleted: number;
  trends: Trends;
  revenue: Revenue;
};

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export function ActivitySection(d: ActivityData) {
  const { range, prev, presets } = d;
  const dates = datesText(range);
  const reports = reportsHref(range);
  const appt = (s: string) => d.appts.byStatus[s] ?? 0;

  const prevLabel = range.isToday
    ? "Yesterday, full day"
    : range.days === 1
      ? `Previous day, ${fmtDate(prev.from)}`
      : `Previous ${range.days} days`;
  const trendLabel = (label: string) =>
    range.isToday
      ? `${label}, last 7 days`
      : range.days === 1
        ? `${label}, 7 days to ${fmtDate(range.from)}`
        : `${label}, daily, ${dates}`;
  // Each tile is a link whose name includes its sparkline's values. Up to 14 of them read
  // well; a longer series is hidden from screen readers and put in words instead.
  const seriesWords = (label: string, values: number[]): string | undefined => {
    if (range.days <= 14) return undefined;
    const max = Math.max(0, ...values);
    if (max === 0) return `${label}, daily, ${dates}: none on any day`;
    return `${label}, daily, ${dates}: highest ${max} on ${fmtDate(addDays(range.from, values.indexOf(max)))}`;
  };

  const apptHref =
    range.days === 1
      ? `/appointments?date=${range.fromKey}`
      : range.days === 7
        ? `/appointments?view=week&date=${range.fromKey}`
        : undefined;

  const tiles: TileData[] = [
    {
      figure: "opd-visits",
      label: "OPD visits",
      icon: Users,
      value: d.opd.total,
      previous: d.prevOpd.total,
      trend: d.trends.opd,
      href: reports,
    },
    {
      figure: "registrations",
      label: "New registrations",
      icon: UserPlus,
      value: d.registrations,
      previous: d.prevRegistrations,
      href: reports,
    },
    {
      figure: "appointments",
      label: "Appointments",
      icon: CalendarDays,
      value: d.appts.total,
      previous: d.prevAppts.total,
      trend: d.trends.appointments,
      context: `${appt("arrived") + appt("seen")} arrived or seen · ${appt("booked") + appt("confirmed")} still booked${appt("no_show") > 0 ? ` · ${appt("no_show")} no-show` : ""}`,
      href: apptHref,
    },
    {
      figure: "admissions",
      label: "Admissions",
      icon: LogIn,
      value: d.census.admissionsInPeriod,
      previous: d.prevCensus.admissionsInPeriod,
      trend: d.trends.admissions,
      href: reports,
    },
    {
      figure: "discharges",
      label: "Discharges",
      icon: DoorOpen,
      value: d.census.dischargesInPeriod,
      previous: d.prevCensus.dischargesInPeriod,
      trend: d.trends.discharges,
      context: d.census.alosBasis > 0 ? `mean stay ${oneDp(d.census.alos)} days` : undefined,
      href: reports,
    },
    {
      figure: "surgeries-completed",
      label: "Surgeries completed",
      icon: Scissors,
      value: d.surgeriesCompleted,
      previous: d.prevSurgeriesCompleted,
      href: `/surgeries?tab=completed&from=${range.fromKey}&to=${range.toKey}`,
    },
  ];

  const empty =
    d.opd.total === 0 &&
    d.registrations === 0 &&
    d.appts.total === 0 &&
    d.census.admissionsInPeriod === 0 &&
    d.census.dischargesInPeriod === 0 &&
    d.surgeriesCompleted === 0 &&
    d.revenue.lineCount === 0;
  const preset = (days: number) => presets.find((p) => p.days === days && p.label !== "Yesterday");
  const week = preset(7);
  const month = preset(30);
  const today = presets[0];
  const longer = `/reports?from=${shiftKey(today.to, -89)}&to=${today.to}`;

  return (
    <ActivityRegion id="activity" aria-labelledby="activity-title" className="min-w-0 scroll-mt-[80px]">
      {/* Heading on the left, period control on the right; the control drops under the
          heading when the column is narrow. The period line stays the section's first <p>. */}
      <div className="mb-[14px] flex flex-wrap items-end justify-between gap-x-[24px] gap-y-[12px]">
        <div className="min-w-0">
          <h2 id="activity-title" className="text-section-title font-semibold text-ink">
            Activity
          </h2>
          <p className="mt-[2px] text-label text-ink-3">
            <span className="font-medium text-ink-2">{periodName(range, presets)}</span> · {dates} · compared with{" "}
            {datesText(prev)}
          </p>
          {d.capped && (
            <p className="mt-[2px] text-label text-ink-3">
              Showing the last 92 days. Longer periods: <TextLink href={reportsHref(d.requested)}>Reports &amp; MIS</TextLink>
            </p>
          )}
        </div>
        <PeriodControl range={range} presets={presets} basePath="/dashboard" anchor="activity" />
      </div>

      {empty && (
        <p className="mb-[12px] flex flex-wrap items-center gap-x-[12px] gap-y-[4px] rounded-control border border-line bg-surface px-gutter-sm py-[10px] text-body text-ink-2 shadow-card">
          <span className="inline-flex items-center gap-[8px]">
            <Info size={15} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
            Nothing was recorded in this period.
          </span>
          {range.days < 7 && week && (
            <TextLink href={`/dashboard?from=${week.from}&to=${week.to}#activity`}>See the last 7 days</TextLink>
          )}
          {range.days < 30 && month && (
            <TextLink href={`/dashboard?from=${month.from}&to=${month.to}#activity`}>See the last 30 days</TextLink>
          )}
          {range.days >= 30 && <TextLink href={longer}>Open a longer period in Reports &amp; MIS</TextLink>}
        </p>
      )}

      {/* Two across on a phone, three on a tablet or a laptop, all six in one row from
          about 1280px of content (a 1920 screen and up), so no row is ever left ragged. */}
      <div className="grid grid-cols-2 gap-[12px] group-aria-busy/activity:opacity-60 motion-safe:transition-opacity @dash-md/dash:grid-cols-3 @dash-md/dash:gap-stack @dash-xl/dash:grid-cols-6">
        {tiles.map((t) => (
          <ActivityTile
            key={t.figure}
            tile={t}
            prevLabel={prevLabel}
            trendLabel={trendLabel(t.label)}
            trendWords={t.trend && seriesWords(t.label, t.trend)}
            zeroText={range.isToday || range.days === 1 ? "none in 7 days" : "none on any day"}
          />
        ))}
      </div>

      <BilledCharges revenue={d.revenue} dates={dates} reports={reports} />
    </ActivityRegion>
  );
}

/** yyyy-mm-dd shifted by whole days, read and written in local time. */
function shiftKey(key: string, days: number): string {
  const [y, m, day] = key.split("-").map(Number);
  const d = new Date(y, m - 1, day + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * One activity figure. Label and icon on top, the number with its sparkline,
 * any context line, then a footer that always sits on the tile's bottom edge:
 * the change as an arrow and words, and the comparison figure it is measured
 * against. The change is neutral grey: more admissions is neither good nor bad.
 */
function ActivityTile({
  tile: t,
  prevLabel,
  trendLabel,
  trendWords,
  zeroText,
}: {
  tile: TileData;
  prevLabel: string;
  trendLabel: string;
  /** Set for a long series: the sparkline is hidden from screen readers and this is read instead. */
  trendWords?: string;
  /** Shown in the sparkline's place when every value in the series is 0. */
  zeroText: string;
}) {
  const Icon = t.icon;
  // As before: no change line when there is nothing in either period.
  const showChange = !(t.value === 0 && t.previous === 0);
  // Hover lift only on a tile that opens something.
  const shell = cn(
    "flex h-full min-h-[148px] min-w-0 flex-col rounded-card border border-line bg-surface px-[14px] pb-[12px] pt-[14px] shadow-card sm:px-gutter-sm",
    t.href &&
      "group motion-safe:transition-[border-color,box-shadow] duration-150 hover:border-line-2 hover:shadow-card-hover active:bg-surface-3/50"
  );
  const body = (
    <>
      <div className="flex items-start justify-between gap-[8px]">
        <span className="microlabel min-w-0">{t.label}</span>
        <span
          aria-hidden
          className={cn(
            "hidden h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-2 text-ink-3 sm:flex",
            t.href && "motion-safe:transition-colors duration-150 group-hover:border-accent-border group-hover:bg-accent-soft group-hover:text-accent"
          )}
        >
          <Icon size={15} strokeWidth={1.75} />
        </span>
      </div>

      <div className="mt-[8px] flex items-end justify-between gap-[10px]">
        <span data-value className={cn("text-kpi-sm font-semibold tnum sm:text-kpi", t.value === 0 ? "text-ink-3" : "text-ink")}>
          {t.value}
        </span>
        {t.trend && !t.trend.some((v) => v > 0) ? (
          // An all-zero series says so in words rather than drawing a flat line. The
          // line's values stay available to screen readers (and to a long series' words).
          <span className="mb-[2px] flex h-[28px] shrink-0 items-end whitespace-nowrap text-micro text-ink-3">
            {trendWords ? (
              <>
                <span aria-hidden className="sr-only">
                  <Sparkline values={t.trend} label={trendLabel} />
                </span>
                <span className="sr-only">{trendWords}</span>
              </>
            ) : (
              <span className="sr-only">
                <Sparkline values={t.trend} label={trendLabel} />
              </span>
            )}
            <span aria-hidden>{zeroText}</span>
          </span>
        ) : t.trend ? (
          <span className="mb-[2px] h-[28px] w-[56px] shrink-0 text-ink-3 group-hover:text-ink-2 sm:w-[72px]">
            {trendWords ? (
              <>
                <span aria-hidden className="block">
                  <Sparkline values={t.trend} label={trendLabel} />
                </span>
                <span className="sr-only">{trendWords}</span>
              </>
            ) : (
              <Sparkline values={t.trend} label={trendLabel} />
            )}
          </span>
        ) : null}
      </div>

      {t.context && <p className="mt-[6px] text-[12px] leading-[17px] text-ink-2">{t.context}</p>}

      <div className="mt-auto pt-[10px]">
        <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[2px] border-t border-line pt-[8px] text-[12px] leading-[17px] text-ink-3">
          {showChange && <Trend current={t.value} previous={t.previous} className="text-[12px] leading-[17px]" />}
          <span className="min-w-0">
            {prevLabel}: <span data-previous className="font-medium text-ink-2 tnum">{t.previous}</span>
          </span>
        </div>
      </div>
    </>
  );
  return t.href ? (
    <Link href={t.href} data-figure={t.figure} className={shell}>
      {body}
    </Link>
  ) : (
    <div data-figure={t.figure} className={shell}>
      {body}
    </div>
  );
}

/**
 * What was billed in the period, with Reports' own labels and notes. No
 * comparison: revenue is read once. Gross leads; the four parts that make it
 * up (and the advances against it) follow, separated by hairlines on a wide
 * column and in a two-up grid on a phone.
 */
function BilledCharges({ revenue, dates, reports }: { revenue: Revenue; dates: string; reports: string }) {
  const { gross, payerShare, patientShare } = revenue;
  const share = (n: number) => (gross === 0 ? 0 : Math.round((n / gross) * 100));
  const detail = (
    <TextLink href={reports} className="inline-flex min-h-[32px] items-center text-[12.5px] pointer-coarse:min-h-[40px]">
      Revenue detail in Reports &amp; MIS
    </TextLink>
  );
  // Cells after the first get a left hairline once all six share one row.
  const cell = "min-w-0 @dash-lg/dash:border-l @dash-lg/dash:border-line @dash-lg/dash:pl-[20px]";

  return (
    <DashCard as="div" className="mt-stack group-aria-busy/activity:opacity-60 motion-safe:transition-opacity">
      <CardHeader
        as="h3"
        title="Billed charges"
        note={dates}
        leading={
          <span
            aria-hidden
            className="flex h-[28px] w-[28px] items-center justify-center rounded-control border border-line bg-surface-2 text-ink-3"
          >
            <ReceiptText size={15} strokeWidth={1.75} />
          </span>
        }
        action={detail}
      />
      {revenue.lineCount === 0 ? (
        <DashEmpty icon={<ReceiptText />} title="No charge was posted to any bill in this period." />
      ) : (
        <div className="grid grid-cols-2 gap-x-[16px] gap-y-[18px] px-gutter-sm py-[16px] sm:px-gutter @dash-md/dash:grid-cols-3 @dash-lg/dash:grid-cols-[minmax(0,1.25fr)_repeat(5,minmax(0,1fr))] @dash-lg/dash:gap-x-[20px]">
          <div data-figure="billed-gross" className="col-span-2 min-w-0 @dash-md/dash:col-span-1">
            <StatValue
              label="Billed Gross"
              value={inr(gross)}
              note={`${revenue.lineCount} lines · ${revenue.encounters} ${plural(revenue.encounters, "encounter", "encounters")}`}
            />
          </div>
          <div data-figure="payer-share" className={cell}>
            <StatValue label="Payer Share" value={inr(payerShare)} size="md" tone="muted" note={`${share(payerShare)}% of gross`} />
          </div>
          <div data-figure="patient-share" className={cell}>
            <StatValue label="Patient Share" value={inr(patientShare)} size="md" note={`${share(patientShare)}% of gross`} />
          </div>
          <div className={cn("col-span-2 flex min-w-0 flex-col justify-center @dash-md/dash:col-span-1", cell)}>
            <span className="microlabel">Who pays</span>
            <SplitBar payer={payerShare} patient={patientShare} className="mt-[10px] h-[6px] rounded-full" />
            <div className="mt-[6px] flex items-baseline justify-between text-micro text-ink-3">
              <span className="inline-flex items-center gap-[4px]">
                <span aria-hidden className="h-[6px] w-[6px] rounded-full bg-line-2" />
                Payer
              </span>
              <span className="inline-flex items-center gap-[4px]">
                Patient
                <span aria-hidden className="h-[6px] w-[6px] rounded-full bg-ink" />
              </span>
            </div>
          </div>
          <div data-figure="advances-held" className={cell}>
            <StatValue label="Advances Held" value={inr(revenue.advances)} size="md" tone="muted" note="collected at admission" />
          </div>
          <div data-figure="balance-outstanding" className={cell}>
            <StatValue
              label="Balance Outstanding"
              value={inr(revenue.outstanding)}
              size="md"
              tone={revenue.outstanding > 0 ? "critical" : "ok"}
              note="patient share less advance"
            />
          </div>
        </div>
      )}
    </DashCard>
  );
}

