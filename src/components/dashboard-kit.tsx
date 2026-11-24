import * as React from "react";
import Link from "next/link";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  ChartColumn,
  ChevronRight,
  CircleDot,
  FileCheck,
  History,
  Info,
  LayoutDashboard,
  LogIn,
  LogOut,
  ScanLine,
  Scissors,
  Stethoscope,
  type LucideIcon,
} from "lucide-react";
import { cn, fmtWhen } from "@/lib/utils";
import { quickAccessItems } from "@/lib/quick-access";
import type { ActivityItem, ActivityKind } from "@/lib/recent-activity";
import { ACTIVITY_WINDOW_DAYS } from "@/lib/recent-activity";
import { Card, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { TONE_SOFT, type StatusTone } from "@/components/ui/tone";
import { navIcon } from "@/components/nav-icons";
import { LiveClock } from "@/components/live-clock";

/**
 * The minimal dashboards' shared pieces (owner request, 24 Nov 2026), used by
 * the doctor's dashboard and the administrator's, in RF Health's own design
 * system (tokens, Card, SegmentedNav, tones):
 *
 *   DashboardBanner   the navy title band: role, title, hospital, live clock
 *   KpiGrid, KpiCard  the four headline cards, each one link
 *   AttentionStrip    the safety items still pending, one link each; nothing when none
 *   DashboardTabs     Overview | Analytics as plain links (?tab=analytics)
 *   ActivityCard      the Recent activity feed
 *   QuickAccess       the screens the login may open, as tiles
 *
 * Server components except the clock (a client island). Presentation only:
 * every number and list is read by the page that uses them.
 */

/* ── Banner ──────────────────────────────────────────────────────────────── */

export function DashboardBanner({
  role,
  title,
  subtitle,
  now,
  children,
}: {
  role: string;
  title: string;
  subtitle: string;
  /** The instant the page was read: the clock's first (server) render. */
  now: Date;
  /** Anything under the subtitle (the doctor's consultant line). */
  children?: React.ReactNode;
}) {
  return (
    <section
      aria-labelledby="dashboard-title"
      data-dashboard-banner
      className="relative overflow-clip rounded-card bg-rail px-gutter-sm py-[18px] shadow-card sm:px-[24px] sm:py-[22px]"
    >
      {/* A faint accent glow on the right, decorative. */}
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 right-0 w-1/2 bg-[radial-gradient(ellipse_at_right,var(--color-rail-hover),transparent_70%)] opacity-60"
      />
      <div className="relative flex flex-col gap-[14px] sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <p className="text-micro font-semibold uppercase tracking-[0.1em] text-rail-accent">{role}</p>
          <h1 id="dashboard-title" className="mt-[4px] text-page-title font-semibold text-rail-ink">
            {title}
          </h1>
          <p className="mt-[4px] break-words text-body text-rail-ink-2">{subtitle}</p>
          {children}
        </div>
        {/* Without script the server's reading stands: the clock renders it first. */}
        <LiveClock initial={now.getTime()} className="shrink-0 sm:text-right" />
      </div>
    </section>
  );
}

/* ── KPI cards ───────────────────────────────────────────────────────────── */

export function KpiGrid({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul aria-label={label} className="grid grid-cols-2 gap-[10px] sm:gap-[12px] xl:grid-cols-4">
      {children}
    </ul>
  );
}

/**
 * One headline card: icon tile, the figure and its unit word, the label in
 * small capitals, one line of detail; the whole card is one link (its name
 * reads all of it), with the arrow of a link that opens a list.
 */
export function KpiCard({
  kpi,
  href,
  icon: Icon,
  value,
  unit,
  label,
  detail,
  tone = "info",
}: {
  /** Test hook: data-kpi on the link. */
  kpi: string;
  href: string;
  icon: LucideIcon;
  value: React.ReactNode;
  unit: string;
  label: string;
  detail: React.ReactNode;
  tone?: StatusTone;
}) {
  return (
    <li className="flex min-w-0">
      <Link
        href={href}
        data-kpi={kpi}
        className="group flex w-full min-w-0 flex-col rounded-card border border-line bg-surface px-[14px] pb-[12px] pt-[14px] shadow-card motion-safe:transition-[border-color,box-shadow] duration-150 hover:border-line-2 hover:shadow-card-hover active:bg-surface-3/50 sm:px-gutter"
      >
        <span className="flex items-start justify-between gap-[8px]">
          <span aria-hidden className={cn("flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-control border", TONE_SOFT[tone])}>
            <Icon size={18} strokeWidth={1.9} />
          </span>
          <ArrowUpRight
            size={16}
            strokeWidth={2}
            aria-hidden
            className="text-ink-3 motion-safe:transition-[color,transform] duration-150 group-hover:text-accent motion-safe:group-hover:-translate-y-[1px] motion-safe:group-hover:translate-x-[1px]"
          />
        </span>
        <span className="mt-[12px] flex min-w-0 flex-wrap items-baseline gap-x-[6px]">
          <span data-value className="text-kpi-sm font-semibold text-ink tnum sm:text-kpi">
            {value}
          </span>
          <span className="text-label text-ink-3">{unit}</span>
        </span>
        <span className="mt-[2px] text-micro font-semibold uppercase tracking-[0.08em] text-accent">{label}</span>
        <span className="mt-auto block pt-[10px]">
          <span className="block border-t border-line pt-[8px] text-label text-ink-3">{detail}</span>
        </span>
      </Link>
    </li>
  );
}

/* ── Needs attention ─────────────────────────────────────────────────────── */

export type AttentionItem = {
  key: string;
  /** What is pending, with its count ("2 critical results"). */
  text: string;
  href: string;
  tone: "critical" | "warn" | "info";
};

const ATTENTION_ICON: Record<AttentionItem["tone"], LucideIcon> = {
  critical: AlertOctagon,
  warn: AlertTriangle,
  info: Info,
};
const ATTENTION_WORD: Record<AttentionItem["tone"], string> = {
  critical: "Critical: ",
  warn: "Follow up: ",
  info: "To do: ",
};

/**
 * The safety items still pending, right under the cards: one compact line of
 * links, each to where the item is dealt with. Shown only while something is
 * pending; nothing at all when nothing is. Severity is said by the icon's
 * shape and a screen-reader word as well as colour, critical first.
 */
export function AttentionStrip({ items }: { items: AttentionItem[] }) {
  if (items.length === 0) return null;
  const order = { critical: 0, warn: 1, info: 2 } as const;
  const sorted = [...items].sort((a, b) => order[a.tone] - order[b.tone]);
  const critical = sorted.some((i) => i.tone === "critical");
  return (
    <section
      aria-label="Needs attention"
      data-attention-strip
      className={cn(
        "flex min-w-0 flex-col gap-[8px] rounded-card border px-gutter-sm py-[10px] sm:flex-row sm:items-center sm:gap-[14px] sm:px-gutter",
        critical ? "border-critical-border bg-critical-soft" : "border-warn-border bg-warn-soft"
      )}
    >
      <p
        aria-hidden
        className={cn(
          "flex shrink-0 items-center gap-[6px] text-label font-semibold",
          critical ? "text-critical" : "text-warn"
        )}
      >
        <CircleDot size={14} strokeWidth={2.2} aria-hidden />
        Needs attention
      </p>
      <ul className="flex min-w-0 flex-wrap items-center gap-x-[4px] gap-y-[4px]">
        {sorted.map((item, i) => {
          const Icon = ATTENTION_ICON[item.tone];
          return (
            <li key={item.key} className="flex min-w-0 items-center">
              {i > 0 && (
                <span aria-hidden className="mx-[4px] text-ink-3">
                  ·
                </span>
              )}
              <Link
                href={item.href}
                data-attention-item={item.key}
                className={cn(
                  "inline-flex min-h-[32px] min-w-0 items-center gap-[6px] rounded-control px-[6px] text-label font-semibold underline-offset-2 hover:bg-surface/70 hover:underline pointer-coarse:min-h-[40px]",
                  item.tone === "critical" ? "text-critical" : item.tone === "warn" ? "text-warn" : "text-info"
                )}
              >
                <Icon size={14} strokeWidth={2.2} aria-hidden className="shrink-0" />
                <span className="sr-only">{ATTENTION_WORD[item.tone]}</span>
                <span className="break-words">{item.text}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "1 critical result", "2 critical results". */
export function counted(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/* ── Tabs ────────────────────────────────────────────────────────────────── */

/**
 * Overview | Analytics: plain links in a named nav, the current one marked
 * aria-current="page" (SegmentedNav), so the choice lives in the address
 * (?tab=analytics), works without script, is linkable, and is reached with Tab
 * and opened with Enter like any link.
 */
export function DashboardTabs({
  overviewHref,
  analyticsHref,
  analyticsLabel,
  current,
}: {
  overviewHref: string;
  analyticsHref: string;
  analyticsLabel: string;
  current: "overview" | "analytics";
}) {
  return (
    <SegmentedNav
      label="Dashboard views"
      size="md"
      pendingIndicator
      items={[
        { href: overviewHref, label: "Overview", current: current === "overview", icon: LayoutDashboard },
        { href: analyticsHref, label: analyticsLabel, current: current === "analytics", icon: ChartColumn },
      ]}
    />
  );
}

/** The two-column body of the Overview: one column on phones and tablets, two from lg. */
export function OverviewColumns({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-stack lg:grid-cols-2">
      <div className="flex min-w-0 flex-col gap-stack">{left}</div>
      <div className="flex min-w-0 flex-col gap-stack">{right}</div>
    </div>
  );
}

/* ── Recent activity ─────────────────────────────────────────────────────── */

const ACTIVITY_ICON: Record<ActivityKind, LucideIcon> = {
  visit: Stethoscope,
  admitted: LogIn,
  discharged: LogOut,
  surgery: Scissors,
  lab: FileCheck,
  imaging: ScanLine,
};

export function ActivityCard({ items, now, note }: { items: ActivityItem[]; now: Date; note: string }) {
  return (
    <Card aria-labelledby="recent-activity-title" data-card="recent-activity">
      <CardHeader id="recent-activity-title" title="Recent activity" note={note} />
      {items.length === 0 ? (
        <EmptyState
          variant="compact"
          icon={<History />}
          title={`Nothing in the last ${ACTIVITY_WINDOW_DAYS} days.`}
        />
      ) : (
        <ul className="divide-y divide-line">
          {items.map((a) => {
            const Icon = ACTIVITY_ICON[a.kind];
            return (
              <li key={a.key}>
                <Link
                  href={`/patients/${a.patientId}`}
                  data-activity={a.key}
                  className="focus-inset grid grid-cols-[28px_minmax(0,1fr)] items-start gap-x-[10px] px-gutter-sm py-[10px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:px-gutter"
                >
                  <span aria-hidden className="flex h-[28px] w-[28px] items-center justify-center rounded-control border border-line bg-surface-2 text-ink-3">
                    <Icon size={14} strokeWidth={2} />
                  </span>
                  <span className="min-w-0">
                    <span className="block break-words text-body text-ink">
                      <span className="font-medium">{a.what}</span> · {a.patientName}
                    </span>
                    <span className="mt-[1px] block break-words text-label text-ink-3 tnum">
                      {fmtWhen(a.at, now)} · {a.where} · {a.uhid}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

/* ── Quick access ────────────────────────────────────────────────────────── */

export function QuickAccess({
  role,
  modules,
  exclude,
}: {
  role: string;
  modules: readonly string[];
  /** The dashboard the tiles sit on. */
  exclude: string[];
}) {
  const items = quickAccessItems(role, modules, exclude);
  return (
    <section aria-labelledby="quick-access-title" data-quick-access className="min-w-0">
      <div className="mb-[12px] flex items-center gap-[12px]">
        <h2 id="quick-access-title" className="shrink-0 text-micro font-semibold uppercase tracking-[0.1em] text-ink-3">
          Quick access
        </h2>
        <span aria-hidden className="h-px flex-1 bg-line" />
      </div>
      {items.length === 0 ? (
        <EmptyState variant="compact" title="No other screen is open to this login." />
      ) : (
        <ul className="grid grid-cols-2 gap-[10px] md:grid-cols-3 lg:grid-cols-5">
          {items.map((i) => {
            const Icon = navIcon(i.icon);
            return (
              <li key={i.href} className="flex min-w-0">
                <Link
                  href={i.href}
                  data-quick={i.href}
                  className="group flex w-full min-w-0 items-center gap-[10px] rounded-card border border-line bg-surface px-[12px] py-[12px] shadow-card motion-safe:transition-[border-color,box-shadow] duration-150 hover:border-accent-border hover:shadow-card-hover active:bg-surface-3/50"
                >
                  <span
                    aria-hidden
                    className="flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-control border border-accent-border bg-accent-soft text-accent"
                  >
                    <Icon size={17} strokeWidth={1.9} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-body font-semibold text-ink">{i.label}</span>
                    {i.note && <span className="mt-[1px] block break-words text-label text-ink-3">{i.note}</span>}
                  </span>
                  <ChevronRight size={14} strokeWidth={2} aria-hidden className="hidden shrink-0 text-ink-3 group-hover:text-accent lg:block" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
