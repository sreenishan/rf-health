import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  DoorOpen,
  LogIn,
  Scissors,
  UserPlus,
  Users,
  type LucideIcon,
} from "lucide-react";
import { StatStrip } from "@/components/ui/panel";
import { Sparkline } from "@/components/ui/charts";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { addDays, type DateRange } from "../../reports/_lib/range";
import { RangeControl } from "../../reports/_lib/range-control";
import type { Movement, OpdActivity, Revenue } from "../../reports/_lib/report-data";
import { Figure, FigureRule, oneDp, SplitBar } from "../../reports/_lib/report-ui";
import type { AppointmentCounts, Trends } from "../_lib/insights";
import { datesText, periodName, reportsHref, type DashboardPreset } from "../_lib/period";
import { QuietLine, TextLink } from "./ui";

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
    <section id="activity" aria-labelledby="activity-title" className="mb-[20px] scroll-mt-[80px]">
      <div className="mb-[10px] flex flex-wrap items-end justify-between gap-[12px]">
        <div className="min-w-0">
          <h2 id="activity-title" className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
            Activity
          </h2>
          <p className="mt-[2px] text-[12.5px] text-ink-3">
            {periodName(range, presets)} · {dates} · compared with {datesText(prev)}
          </p>
          {d.capped && (
            <p className="mt-[2px] text-[12.5px] text-ink-3">
              Showing the last 92 days. Longer periods: <TextLink href={reportsHref(d.requested)}>Reports &amp; MIS</TextLink>
            </p>
          )}
        </div>
        <RangeControl range={range} basePath="/dashboard" presets={presets} anchor="activity" />
      </div>

      {empty && (
        <p className="mb-[12px] flex flex-wrap items-center gap-x-[8px] gap-y-[4px] rounded-[10px] border border-line bg-white px-[16px] py-[10px] text-[13px] text-ink-2">
          <span>Nothing was recorded in this period.</span>
          {range.days < 7 && week && (
            <TextLink href={`/dashboard?from=${week.from}&to=${week.to}#activity`}>See the last 7 days</TextLink>
          )}
          {range.days < 30 && month && (
            <TextLink href={`/dashboard?from=${month.from}&to=${month.to}#activity`}>See the last 30 days</TextLink>
          )}
          {range.days >= 30 && <TextLink href={longer}>Open a longer period in Reports &amp; MIS</TextLink>}
        </p>
      )}

      <div className="grid grid-cols-2 gap-[12px] md:grid-cols-3 2xl:grid-cols-6">
        {tiles.map((t) => (
          <ActivityTile
            key={t.figure}
            tile={t}
            prevLabel={prevLabel}
            trendLabel={trendLabel(t.label)}
            trendWords={t.trend && seriesWords(t.label, t.trend)}
          />
        ))}
      </div>

      <BilledCharges revenue={d.revenue} dates={dates} reports={reports} />
    </section>
  );
}

/** yyyy-mm-dd shifted by whole days, read and written in local time. */
function shiftKey(key: string, days: number): string {
  const [y, m, day] = key.split("-").map(Number);
  const d = new Date(y, m - 1, day + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function ActivityTile({
  tile: t,
  prevLabel,
  trendLabel,
  trendWords,
}: {
  tile: TileData;
  prevLabel: string;
  trendLabel: string;
  /** Set for a long series: the sparkline is hidden from screen readers and this is read instead. */
  trendWords?: string;
}) {
  const Icon = t.icon;
  const diff = t.value - t.previous;
  const delta =
    t.value === 0 && t.previous === 0 ? "" : diff > 0 ? ` · up ${diff}` : diff < 0 ? ` · down ${-diff}` : " · no change";
  // Hover colour only on a tile that opens something: the accent marks what can be clicked.
  const shell = cn(
    "flex min-h-[132px] min-w-0 flex-col rounded-[12px] border border-line bg-white px-[16px] py-[14px] shadow-[var(--shadow-card)]",
    t.href && "group hover:border-accent-border"
  );
  const body = (
    <>
      <div className="flex items-start justify-between gap-[8px]">
        <span className="microlabel">{t.label}</span>
        <span
          aria-hidden
          className={cn(
            "hidden h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[8px] bg-surface-3 text-ink-3 sm:flex",
            t.href && "group-hover:bg-accent-soft group-hover:text-accent"
          )}
        >
          <Icon size={15} strokeWidth={1.75} />
        </span>
      </div>
      <div className="mt-[6px] flex items-end justify-between gap-[10px]">
        <span
          data-value
          className={cn(
            "text-[22px] font-semibold leading-none tracking-[-0.02em] tnum sm:text-[26px]",
            t.value === 0 ? "text-ink-3" : "text-ink"
          )}
        >
          {t.value}
        </span>
        <span className="h-[28px] w-[56px] shrink-0 text-ink-2 sm:w-[76px]">
          {t.trend &&
            (trendWords ? (
              <>
                <span aria-hidden className="block">
                  <Sparkline values={t.trend} label={trendLabel} />
                </span>
                <span className="sr-only">{trendWords}</span>
              </>
            ) : (
              <Sparkline values={t.trend} label={trendLabel} />
            ))}
        </span>
      </div>
      <p className="mt-[8px] text-[12px] leading-[17px] text-ink-3">
        {prevLabel}: <span data-previous className="tnum">{t.previous}</span>
        {delta}
      </p>
      {t.context && <p className="mt-auto pt-[4px] text-[12px] leading-[17px] text-ink-3">{t.context}</p>}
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

/** What was billed in the period, with Reports' own labels and notes. No comparison: revenue is read once. */
function BilledCharges({ revenue, dates, reports }: { revenue: Revenue; dates: string; reports: string }) {
  const { gross, payerShare, patientShare } = revenue;
  const share = (n: number) => (gross === 0 ? 0 : Math.round((n / gross) * 100));
  const detail = <TextLink href={reports}>Revenue detail in Reports &amp; MIS</TextLink>;

  return (
    <div className="mt-[16px]">
      <h3 className="microlabel mb-[8px]">Billed charges · {dates}</h3>
      {revenue.lineCount === 0 ? (
        <div className="rounded-[12px] border border-line bg-white shadow-[var(--shadow-card)]">
          <QuietLine action={detail}>No charge was posted to any bill in this period.</QuietLine>
        </div>
      ) : (
        <StatStrip className="mb-0 grid grid-cols-2 items-start gap-x-[16px] gap-y-[14px] px-[16px] max-sm:[&_.microlabel]:whitespace-normal sm:flex sm:items-center sm:gap-x-[24px] sm:px-[20px]">
          <div data-figure="billed-gross" className="col-span-2 min-w-0">
            <Figure
              label="Billed Gross"
              value={inr(gross)}
              note={`${revenue.lineCount} lines · ${revenue.encounters} ${plural(revenue.encounters, "encounter", "encounters")}`}
            />
          </div>
          <span className="hidden sm:inline-flex">
            <FigureRule />
          </span>
          <div data-figure="payer-share" className="min-w-0">
            <Figure label="Payer Share" value={inr(payerShare)} size="md" tone="muted" note={`${share(payerShare)}% of gross`} />
          </div>
          <div data-figure="patient-share" className="min-w-0">
            <Figure label="Patient Share" value={inr(patientShare)} size="md" note={`${share(patientShare)}% of gross`} />
          </div>
          <div className="col-span-2 w-full sm:w-[150px]">
            <SplitBar payer={payerShare} patient={patientShare} />
            <div className="mt-1.5 flex items-baseline justify-between text-[11px] leading-none text-ink-3">
              <span>Payer</span>
              <span>Patient</span>
            </div>
          </div>
          <span className="hidden sm:inline-flex">
            <FigureRule />
          </span>
          <div data-figure="advances-held" className="min-w-0">
            <Figure label="Advances Held" value={inr(revenue.advances)} size="md" tone="muted" note="collected at admission" />
          </div>
          <div data-figure="balance-outstanding" className="min-w-0">
            <Figure
              label="Balance Outstanding"
              value={inr(revenue.outstanding)}
              size="md"
              tone={revenue.outstanding > 0 ? "critical" : "ok"}
              note="patient share less advance"
            />
          </div>
          <span className="col-span-2 text-[12.5px] sm:ml-auto">{detail}</span>
        </StatStrip>
      )}
    </div>
  );
}
