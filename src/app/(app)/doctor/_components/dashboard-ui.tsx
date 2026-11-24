import * as React from "react";
import Link from "next/link";
import { BedDouble, type LucideIcon } from "lucide-react";
import { Sparkline } from "@/components/ui/charts";
import { CardHeader, CardLink } from "@/components/ui/card";
import { CountBadge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/panel";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { dayOfStay } from "@/lib/money";
import { COMPLETED } from "@/lib/surgery";
import type { IpdPatient } from "../_lib/dashboard";

/**
 * The doctor's dashboard pieces, built from the shared design system (Card,
 * CardHeader, CountBadge, EmptyState, Sparkline) in the look of the
 * administrator's dashboard. Server-compatible: no "use client", no hooks.
 */

/** A tile's shell: a card that is itself one link, as the dashboard's Activity tiles. */
const TILE =
  "group flex h-full min-h-[118px] min-w-0 flex-col rounded-card border border-line bg-surface px-[14px] pb-[12px] pt-[14px] shadow-card sm:px-gutter-sm motion-safe:transition-[border-color,box-shadow] duration-150 hover:border-line-2 hover:shadow-card-hover active:bg-surface-3/50";

/**
 * One of "Today at a glance": the label, the count (the link's name says both),
 * and one line of support. `extra` is a second count with its own list, linked
 * on its own under the tile (a link never sits inside another).
 */
export function GlanceTile({
  figure,
  label,
  value,
  note,
  href,
  icon: Icon,
  tone = "default",
  extra,
}: {
  figure: string;
  label: string;
  value: number;
  note: string;
  href: string;
  icon: LucideIcon;
  tone?: "default" | "info" | "warn" | "critical";
  extra?: { text: string; href: string; figure: string };
}) {
  const valueTone =
    value === 0 ? "text-ink-3" : tone === "critical" ? "text-critical" : tone === "warn" ? "text-warn" : tone === "info" ? "text-info" : "text-ink";
  return (
    <li className="flex min-w-0 flex-col gap-[6px]">
      <Link href={href} data-figure={figure} className={TILE}>
        <span className="flex items-start justify-between gap-[8px]">
          <span className="microlabel min-w-0">{label}</span>
          <span
            aria-hidden
            className="hidden h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-2 text-ink-3 motion-safe:transition-colors duration-150 group-hover:border-accent-border group-hover:bg-accent-soft group-hover:text-accent sm:flex"
          >
            <Icon size={15} strokeWidth={1.75} />
          </span>
        </span>
        <span data-value className={cn("mt-[8px] text-kpi-sm font-semibold tnum sm:text-kpi", valueTone)}>
          {value.toLocaleString("en-IN")}
        </span>
        <span className="mt-auto pt-[6px] text-[12px] leading-[17px] text-ink-3">{note}</span>
      </Link>
      {extra && (
        <Link
          href={extra.href}
          data-figure={extra.figure}
          className="inline-flex min-h-[28px] items-center self-start rounded-control px-[6px] text-label font-medium text-accent underline-offset-2 hover:underline pointer-coarse:min-h-[40px]"
        >
          {extra.text}
        </Link>
      )}
    </li>
  );
}

/** One 30-day figure: the total, its daily line, and the link to the list it is counted from where the role has one. */
export function FigureTile({
  figure,
  label,
  value,
  series,
  seriesLabel,
  note,
  href,
  icon: Icon,
}: {
  figure: string;
  label: string;
  value: number;
  series: number[];
  seriesLabel: string;
  note: string;
  href?: string;
  icon: LucideIcon;
}) {
  const max = Math.max(0, ...series);
  const body = (
    <>
      <span className="flex items-start justify-between gap-[8px]">
        <span className="microlabel min-w-0">{label}</span>
        <span
          aria-hidden
          className="hidden h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border border-line bg-surface-2 text-ink-3 sm:flex"
        >
          <Icon size={15} strokeWidth={1.75} />
        </span>
      </span>
      <span className="mt-[8px] flex items-end justify-between gap-[10px]">
        <span data-value className={cn("text-kpi-sm font-semibold tnum sm:text-kpi", value === 0 ? "text-ink-3" : "text-ink")}>
          {value.toLocaleString("en-IN")}
        </span>
        {max === 0 ? (
          <span className="mb-[2px] whitespace-nowrap text-micro text-ink-3">none on any day</span>
        ) : (
          // Thirty points read poorly aloud: the line is hidden and said in words instead.
          <span className="mb-[2px] h-[28px] w-[64px] shrink-0 text-ink-3 sm:w-[84px]">
            <span aria-hidden className="block">
              <Sparkline values={series} label={seriesLabel} />
            </span>
          </span>
        )}
      </span>
      <span className="sr-only">{max === 0 ? `${seriesLabel}: none on any day` : `${seriesLabel}: highest ${max} in a day`}</span>
      <span className="mt-auto pt-[6px] text-[12px] leading-[17px] text-ink-3">{note}</span>
    </>
  );
  return (
    <li className="flex min-w-0">
      {href ? (
        <Link href={href} data-figure={figure} className={cn(TILE, "w-full")}>
          {body}
        </Link>
      ) : (
        <div data-figure={figure} className={cn(TILE, "w-full hover:border-line hover:shadow-card")}>
          {body}
        </div>
      )}
    </li>
  );
}

/**
 * A card of named items with a count beside its title (an h3), the list it is
 * read from where the role can open one, and the compact empty state when it
 * holds nothing. `shown` items at most; the rest are counted in words.
 */
export function ItemsCard({
  id,
  title,
  note,
  count,
  countLabel,
  tone = "neutral",
  list,
  empty,
  emptyIcon,
  children,
  more,
}: {
  id: string;
  title: string;
  note?: string;
  count: number;
  countLabel: string;
  tone?: "neutral" | "info" | "warn" | "critical";
  /** The list (or lists, one per part of the count) the card is read from. */
  list?: { href: string; label: string } | { href: string; label: string }[];
  empty: string;
  emptyIcon: React.ReactNode;
  children: React.ReactNode;
  /** Items left out of the card, said in words, with the list that holds them when there is one. */
  more?: { count: number; href?: string; what: string };
}) {
  return (
    <section aria-labelledby={id} data-card={id} className="min-w-0 overflow-clip rounded-card border border-line bg-surface shadow-card">
      <CardHeader
        id={id}
        as="h3"
        title={title}
        note={note}
        leading={<CountBadge count={count} tone={tone} label={countLabel} />}
        action={
          list &&
          (Array.isArray(list) ? list : [list]).map((l) => (
            <CardLink key={l.href} href={l.href}>
              {l.label}
            </CardLink>
          ))
        }
      />
      {count === 0 ? (
        <EmptyState variant="compact" icon={emptyIcon} title={empty} />
      ) : (
        <>
          <ul className="divide-y divide-line">{children}</ul>
          {more && more.count > 0 && (
            <p className="border-t border-line px-gutter-sm py-[10px] text-label text-ink-3 sm:px-gutter">
              {more.href ? (
                <Link href={more.href} className="font-medium text-accent underline-offset-2 hover:underline">
                  and {more.count} more {more.what}
                </Link>
              ) : (
                <>
                  and {more.count} more {more.what}
                </>
              )}
            </p>
          )}
        </>
      )}
    </section>
  );
}

/** One item of an ItemsCard: the whole row is the link. */
export function ItemRow({
  href,
  icon,
  title,
  detail,
  aside,
  data,
}: {
  href: string;
  icon?: React.ReactNode;
  title: React.ReactNode;
  detail?: React.ReactNode;
  aside?: React.ReactNode;
  /** A test hook naming the record (e.g. "order-12"). */
  data?: string;
}) {
  return (
    <li>
      <Link
        href={href}
        data-item={data}
        className="focus-inset grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-[10px] px-gutter-sm py-[11px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:px-gutter"
      >
        <span className="flex min-w-0 items-start gap-[10px]">
          {icon && (
            <span aria-hidden className="mt-[2px] shrink-0 [&_svg]:h-[15px] [&_svg]:w-[15px]">
              {icon}
            </span>
          )}
          <span className="min-w-0">
            <span className="block break-words text-body font-medium text-ink">{title}</span>
            {detail && <span className="mt-[2px] block break-words text-label text-ink-3">{detail}</span>}
          </span>
        </span>
        {aside && <span className="flex flex-col items-end gap-[4px] text-right">{aside}</span>}
      </Link>
    </li>
  );
}

/** A section of the page: an h2 and its basis, then its content. */
export function DashSection({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="min-w-0">
      <div className="mb-[12px] flex min-w-0 flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[10px]">
        <h2 id={id} className="text-section-title font-semibold text-ink">
          {title}
        </h2>
        {note && <p className="text-label text-ink-3">{note}</p>}
      </div>
      {children}
    </section>
  );
}

/**
 * The stay's state in one word, from the record only (never a clinical
 * judgement such as "Stable"): Post-op once its case is completed, Surgery
 * today or Surgery planned while it is scheduled, Emergency for an emergency
 * admission, otherwise no pill.
 */
export function stayPill(r: IpdPatient, now: Date): { text: string; tone: BadgeTone } | null {
  if (r.surgery?.status === COMPLETED) return { text: "Post-op", tone: "done" };
  if (r.surgery) {
    const d = r.surgery.scheduledAt;
    const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    return today ? { text: "Surgery today", tone: "info" } : { text: "Surgery planned", tone: "neutral" };
  }
  if (/emergency/i.test(r.admissionType)) return { text: "Emergency", tone: "warn" };
  return null;
}

/**
 * My IPD patients: one row per open stay (name, the stay's state, the
 * procedure or the department, and bed, ward and day of stay), each opening
 * the inpatient chart, the rest counted and linked to Inpatients.
 */
export function IpdPatientsCard({
  title,
  note,
  rows,
  total,
  now,
}: {
  title: string;
  note: string;
  rows: IpdPatient[];
  total: number;
  now: Date;
}) {
  return (
    <ItemsCard
      id="ipd-title"
      title={title}
      note={note}
      count={total}
      countLabel={`${total} ${total === 1 ? "patient" : "patients"} admitted`}
      list={{ href: "/doctor/inpatients", label: "Inpatients" }}
      empty="No patient is admitted."
      emptyIcon={<BedDouble />}
      more={{ count: total - rows.length, href: "/doctor/inpatients", what: "on Inpatients" }}
    >
      {rows.map((r) => {
        const pill = stayPill(r, now);
        return (
          <ItemRow
            key={r.admissionId}
            data={`ipd-${r.admissionId}`}
            href={`/doctor/inpatients/${r.admissionId}`}
            title={
              <span className="inline-flex flex-wrap items-center gap-x-[8px] gap-y-[2px]">
                <span>{r.patientName}</span>
                {pill && (
                  <Badge tone={pill.tone} dot>
                    {pill.text}
                  </Badge>
                )}
              </span>
            }
            detail={`${r.surgery ? r.surgery.procedureName : r.department} · ${r.uhid}`}
            aside={
              <>
                <span className="whitespace-nowrap text-label font-semibold text-ink tnum">
                  {r.bedNumber ? `Bed ${r.bedNumber}` : "No bed yet"}
                </span>
                {r.wardName && <span className="text-micro text-ink-3">{r.wardName}</span>}
                <span className="whitespace-nowrap text-micro text-ink-3 tnum">Day {dayOfStay(r.admittedAt, now)}</span>
              </>
            }
          />
        );
      })}
    </ItemsCard>
  );
}

