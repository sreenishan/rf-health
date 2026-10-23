import Link from "next/link";
import { ArrowRight, CalendarDays, CheckCircle2, CircleDashed, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { FigureValue } from "@/components/ui/stat";
import { ARRIVED, BOOKED, CANCELLED, CONFIRMED, NO_SHOW, SEEN, type AppointmentStatus } from "../_lib/scheduling";
import { ApptStatus, Progress, TONE_TEXT, apptStatusMeta, type DashTone } from "./ui";

/**
 * The figures above the Day and Week views, the Day view's key, and the
 * notice after a booking. Every figure is computed by page.tsx and passed in;
 * the only arithmetic here is a percentage of two of them.
 */

/* ── Figure cards ────────────────────────────────────────────────────────── */

type StackAt = 560 | 980;

/**
 * From this container width a count card sets its label over its number
 * (below it, one row: label left, number right). Whole literal class names,
 * so Tailwind finds them.
 */
const STACK: Record<StackAt, { card: string; note: string }> = {
  560: {
    card: "@min-[560px]:flex-col @min-[560px]:flex-nowrap @min-[560px]:items-start @min-[560px]:justify-between @min-[560px]:gap-[2px] @min-[560px]:px-[14px] @min-[560px]:py-[11px]",
    note: "@min-[560px]:text-left",
  },
  980: {
    card: "@min-[980px]:flex-col @min-[980px]:flex-nowrap @min-[980px]:items-start @min-[980px]:justify-between @min-[980px]:gap-[2px] @min-[980px]:px-[14px] @min-[980px]:py-[11px]",
    note: "@min-[980px]:text-left",
  },
};

/**
 * One count as a compact card: the status icon (in its tone) and the word as
 * a small label, the number beside it. Narrow containers lay the card out as
 * one row (label left, number right) with the note on its own line under
 * them, so the note never squeezes the label; from `stackAt` up, label over
 * number over note.
 */
function CountCard({
  label,
  value,
  Icon,
  tone,
  note,
  stackAt,
}: {
  label: string;
  value: number;
  Icon: LucideIcon;
  tone: DashTone;
  note?: string;
  /** The container width from which the card sets its label over its number. */
  stackAt: StackAt;
}) {
  return (
    <Card
      as="li"
      className={cn("flex flex-wrap items-center justify-between gap-x-[8px] gap-y-[2px] px-[12px] py-[9px]", STACK[stackAt].card)}
    >
      <span className="flex min-w-0 items-center gap-[6px]">
        <Icon size={14} strokeWidth={2} aria-hidden className={cn("shrink-0", TONE_TEXT[tone])} />
        <span className="microlabel min-w-0 break-words">{label}</span>
      </span>
      <FigureValue
        value={value.toLocaleString("en-IN")}
        size="sm"
        tone={value === 0 ? "quiet" : tone === "warn" ? "warn" : "default"}
      />
      {note && <span className={cn("w-full text-right text-micro text-ink-3", STACK[stackAt].note)}>{note}</span>}
    </Card>
  );
}

/**
 * The headline card: booked against capacity, as a number, a percentage and a
 * thin bar announced in words ("34 of 192 slots booked", as before).
 */
function BookedCard({
  label,
  booked,
  capacity,
  className,
}: {
  label: string;
  booked: number;
  capacity: number;
  className?: string;
}) {
  const pct = capacity > 0 ? Math.round((booked / capacity) * 100) : 0;
  return (
    <Card as="li" className={cn("flex flex-col justify-between gap-[8px] px-[14px] py-[11px]", className)}>
      <span className="flex items-center gap-[6px]">
        {/* The accent, not a status tone: info marks Arrived. */}
        <CalendarDays size={14} strokeWidth={2} aria-hidden className="shrink-0 text-accent" />
        <span className="microlabel truncate" title={label}>
          {label}
        </span>
      </span>
      <span className="flex flex-wrap items-baseline justify-between gap-x-[10px] gap-y-[2px]">
        <FigureValue
          size="md"
          value={
            <>
              {booked.toLocaleString("en-IN")}
              <span className="ml-[4px] text-[12.5px] font-medium tracking-normal text-ink-3">
                of {capacity.toLocaleString("en-IN")}
              </span>
            </>
          }
        />
        <span className="tnum text-[12.5px] font-medium text-ink-2">{pct}% full</span>
      </span>
      <Progress
        size="sm"
        total={capacity}
        segments={[{ value: booked, tone: "neutral", label: "booked" }]}
        label={`${booked} of ${capacity} slots booked`}
      />
    </Card>
  );
}

/**
 * Container-query layouts. The summary measures its own width (`@container`),
 * so it fits whatever column the page gives it, sidebar open or not.
 *  - under 560px (phones): two columns, Booked across both, counts as rows;
 *  - 560 to 980px (tablets, laptops with the icon rail up to about 1100px,
 *    1280px with the labelled rail): three columns, Booked across all;
 *  - from 980px: one row, Booked a little wider, counts stacked. Below 980
 *    a one-row count card is too narrow for its uppercase label (CONFIRMED,
 *    NO-SHOW), which would run into the card's edge or break.
 */
const DAY_GRID =
  "grid grid-cols-2 gap-[8px] @min-[560px]:grid-cols-3 @min-[560px]:gap-[10px] @min-[980px]:grid-cols-[minmax(0,1.7fr)_repeat(6,minmax(0,1fr))] @min-[980px]:gap-[12px]";
const DAY_BOOKED = "col-span-2 @min-[560px]:col-span-3 @min-[980px]:col-span-1";

const WEEK_GRID =
  "grid grid-cols-2 gap-[8px] @min-[560px]:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)] @min-[560px]:gap-[12px]";
const WEEK_BOOKED = "col-span-2 @min-[560px]:col-span-1";

/** The Day view's figures: how much of the day is spoken for, and where each booking stands. */
export function DaySummary({
  bookedCount,
  capacity,
  confirmed,
  arrived,
  seen,
  noShow,
  cancelled,
}: {
  bookedCount: number;
  capacity: number;
  confirmed: number;
  arrived: number;
  seen: number;
  noShow: number;
  cancelled: number;
}) {
  const free = capacity - bookedCount;
  const status = (key: AppointmentStatus) => apptStatusMeta(key);
  const counts: { label: string; value: number; Icon: LucideIcon; tone: DashTone; note?: string }[] = [
    { label: "Free", value: free, Icon: CircleDashed, tone: "neutral", note: "slots open" },
    { label: "Confirmed", value: confirmed, Icon: status(CONFIRMED).Icon, tone: status(CONFIRMED).tone },
    { label: "Arrived", value: arrived, Icon: status(ARRIVED).Icon, tone: status(ARRIVED).tone },
    { label: "Seen", value: seen, Icon: status(SEEN).Icon, tone: status(SEEN).tone },
    { label: "No-show", value: noShow, Icon: status(NO_SHOW).Icon, tone: status(NO_SHOW).tone },
    {
      label: "Cancelled",
      value: cancelled,
      Icon: status(CANCELLED).Icon,
      tone: status(CANCELLED).tone,
      note: cancelled > 0 ? "slots released" : undefined,
    },
  ];

  return (
    <section aria-label="Day summary" className="@container mb-[20px]">
      <ul className={DAY_GRID}>
        <BookedCard label="Booked" booked={bookedCount} capacity={capacity} className={DAY_BOOKED} />
        {counts.map((c) => (
          <CountCard key={c.label} {...c} stackAt={980} />
        ))}
      </ul>
      <GridLegend className="mt-[10px]" />
    </section>
  );
}

/** The Week view's figures: the seven days' bookings against their capacity. */
export function WeekSummary({
  weekTotal,
  capacity,
  weekCancelled,
}: {
  weekTotal: number;
  capacity: number;
  weekCancelled: number;
}) {
  const cancelled = apptStatusMeta(CANCELLED);
  return (
    <section aria-label="Week summary" className="@container mb-[20px]">
      <ul className={WEEK_GRID}>
        <BookedCard label="Booked, 7 days" booked={weekTotal} capacity={capacity} className={WEEK_BOOKED} />
        <CountCard
          label="Free"
          value={capacity - weekTotal}
          Icon={CircleDashed}
          tone="neutral"
          note="slots open"
          stackAt={560}
        />
        <CountCard
          label="Cancelled"
          value={weekCancelled}
          Icon={cancelled.Icon}
          tone={cancelled.tone}
          note={weekCancelled > 0 ? "slots released" : undefined}
          stackAt={560}
        />
      </ul>
    </section>
  );
}

/* ── After a booking ─────────────────────────────────────────────────────── */

/** After a booking (`?booked=`): who was booked with whom, and a link to it. */
export function JustBookedNotice({
  id,
  patientName,
  consultantName,
  slotLabel,
}: {
  id: number;
  patientName: string;
  consultantName: string | undefined;
  slotLabel: string;
}) {
  return (
    <div
      role="status"
      className="mb-[16px] flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[6px] rounded-card border border-ok-border bg-ok-soft px-[14px] py-[8px] text-[12.5px] leading-[18px] text-ok"
    >
      <p className="inline-flex min-w-0 items-center gap-[8px] font-medium">
        <CheckCircle2 size={15} strokeWidth={2.25} aria-hidden className="shrink-0" />
        <span>
          {patientName} booked with{" "}
          {consultantName} at{" "}
          {slotLabel}
        </span>
      </p>
      <Link
        href={`/appointments/${id}`}
        className="inline-flex min-h-[32px] items-center gap-[4px] rounded-control px-[8px] font-semibold underline underline-offset-2 hover:bg-surface/70 active:bg-surface motion-safe:transition-colors pointer-coarse:min-h-[40px]"
      >
        Open appointment
        <ArrowRight size={13} strokeWidth={2} aria-hidden />
      </Link>
    </div>
  );
}

/* ── Key ─────────────────────────────────────────────────────────────────── */

/** The statuses a Day grid tile can show, in the order a visit moves through them. */
const KEY_STATUSES = [BOOKED, CONFIRMED, ARRIVED, SEEN, NO_SHOW] as const;

/**
 * The Day grid's key: a free slot, then each status as its icon and word (the
 * same ApptStatus a tile carries), so the key never relies on colour.
 * Cancelled bookings are not drawn in the grid (their slot is free again);
 * they are listed below it.
 */
export function GridLegend({ className }: { className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-[14px] gap-y-[6px]", className)}>
      <span className="microlabel">Key</span>
      <ul className="flex flex-wrap items-center gap-x-[14px] gap-y-[6px]">
        <li className="inline-flex items-center gap-[5px] text-micro font-semibold leading-none text-ink-2">
          {/* A free slot at rest is an empty cell: drawn as an empty outline. */}
          <span
            aria-hidden
            className="block h-[11px] w-[16px] shrink-0 rounded-[3px] border border-dashed border-line-2 bg-transparent"
          />
          Free
        </li>
        {KEY_STATUSES.map((s) => (
          <li key={s} className="inline-flex">
            <ApptStatus status={s} variant="inline" className="text-micro leading-none" />
          </li>
        ))}
      </ul>
    </div>
  );
}
