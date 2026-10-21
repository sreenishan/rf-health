import * as React from "react";
import Link from "next/link";
import {
  AlertOctagon,
  AlertTriangle,
  BedDouble,
  CalendarClock,
  ChevronRight,
  CircleCheck,
  FlaskConical,
  Inbox,
  Receipt,
  ScanLine,
  Scissors,
} from "lucide-react";
import { inr } from "@/lib/money";
import { cn } from "@/lib/utils";
import { STALE_MINUTES, awaitingCollection, type LabRow } from "../../lab/_lib/queries";
import { awaitingStudy, type RadiologyRow } from "../../radiology/_lib/queries";
import type { BillableEncounter } from "@/lib/billing";
import { age } from "../_lib/format";
import { CardHeader, CountBadge, DashCard, DashEmpty, SectionHeader, StatusPill, type DashTone } from "./ui";

/**
 * Work queues: what is waiting now, by department, in a fixed order. Every
 * count is read off the module's own worklist (the same rows its screen
 * lists), with the age of the oldest item beside it. A department with
 * nothing waiting folds into one line at the foot instead of a block of zeros.
 */

type QueueRow = {
  label: string;
  count: number;
  href: string;
  /** Plain fine print under the label. */
  sub?: string;
  /** Fine print that is a warning ("12 waiting over 4 hours"). */
  warn?: string;
  /** The row itself counts overdue items (Follow-ups, Overdue): marked when it is not zero. */
  overdue?: boolean;
};

type QueueGroup = { name: string; rows: QueueRow[] };

export type QueueInput = {
  lab: LabRow[];
  rad: RadiologyRow[];
  admissionRequests: number;
  surgeries: { awaitingReview: number; readyToSchedule: number };
  followUps: { overdue: number; dueToday: number; dueThisWeek: number };
  billable: BillableEncounter[];
  coding: { count: number; oldest: Date | null };
};

/** The earliest of these times, or null when there are none. */
function earliest(dates: (Date | null | undefined)[]): Date | null {
  let m: Date | null = null;
  for (const d of dates) if (d && (!m || d.getTime() < m.getTime())) m = d;
  return m;
}

export function workQueueGroups(input: QueueInput, now: Date): QueueGroup[] {
  const oldest = (dates: (Date | null | undefined)[]) => {
    const d = earliest(dates);
    return d ? `oldest ${age(now, d)}` : undefined;
  };

  // As /lab and /radiology list them: not an order still to start on a visit
  // closed without a consultation.
  const toCollect = input.lab.filter(awaitingCollection);
  const onBench = input.lab.filter((r) => r.stage === "collected");
  const toValidate = input.lab.filter((r) => r.stage === "resulted");
  const stale = toCollect.filter((r) => now.getTime() - r.order.orderedAt.getTime() > STALE_MINUTES * 60_000).length;

  const toPerform = input.rad.filter(awaitingStudy);
  const toReport = input.rad.filter((r) => r.order.status === "performed");

  const postValue = input.billable.reduce((n, r) => n + r.unbilledAmount, 0);
  const billOldest = oldest(input.billable.map((r) => r.closedAt));

  return [
    {
      name: "Laboratory",
      rows: [
        {
          label: "Awaiting collection",
          count: toCollect.length,
          href: "/lab",
          sub: oldest(toCollect.map((r) => r.order.orderedAt)),
          warn: stale > 0 ? `${stale} waiting over ${STALE_MINUTES / 60} hours` : undefined,
        },
        {
          label: "Samples on the bench",
          count: onBench.length,
          href: "/lab/results",
          sub: oldest(onBench.map((r) => r.sample?.collectedAt)),
        },
        {
          label: "Awaiting validation",
          count: toValidate.length,
          href: "/lab/results",
          sub: oldest(toValidate.map((r) => r.enteredAt)),
        },
      ],
    },
    {
      name: "Radiology",
      rows: [
        { label: "To perform", count: toPerform.length, href: "/radiology", sub: oldest(toPerform.map((r) => r.order.orderedAt)) },
        { label: "Awaiting report", count: toReport.length, href: "/radiology", sub: oldest(toReport.map((r) => r.order.performedAt)) },
      ],
    },
    {
      name: "Admissions",
      rows: [{ label: "Awaiting bed allocation", count: input.admissionRequests, href: "/admissions" }],
    },
    {
      name: "Surgery",
      rows: [
        { label: "Awaiting review", count: input.surgeries.awaitingReview, href: "/surgeries" },
        { label: "Ready to schedule", count: input.surgeries.readyToSchedule, href: "/surgeries?tab=ready" },
      ],
    },
    {
      name: "Follow-ups",
      rows: [
        { label: "Overdue", count: input.followUps.overdue, href: "/follow-ups?view=overdue", overdue: true },
        { label: "Due today", count: input.followUps.dueToday, href: "/follow-ups?view=week" },
        { label: "Due this week", count: input.followUps.dueThisWeek, href: "/follow-ups?view=week" },
      ],
    },
    {
      name: "Billing and records",
      rows: [
        {
          label: "Billable encounters",
          count: input.billable.length,
          href: "/billing",
          sub: [postValue > 0 ? `${inr(postValue)} value to post` : undefined, billOldest].filter(Boolean).join(" · ") || undefined,
        },
        {
          label: "Records to code",
          count: input.coding.count,
          href: "/mrd",
          sub: input.coding.oldest ? `oldest ${age(now, input.coding.oldest)}` : undefined,
        },
      ],
    },
  ];
}

/** A small icon per department, beside its card title. Unknown names get none. */
const GROUP_ICON: Record<string, React.ReactNode> = {
  Laboratory: <FlaskConical />,
  Radiology: <ScanLine />,
  Admissions: <BedDouble />,
  Surgery: <Scissors />,
  "Follow-ups": <CalendarClock />,
  "Billing and records": <Receipt />,
};

/*
 * Columns by how many departments have work, so a row of cards is never
 * stretched across a wide screen nor left with one orphan: two across on a
 * tablet, three from a laptop up (four sit two by two), and four in one row
 * from a 1920 window when there are four. Five or six stay three across even
 * on QHD and 4K: six across leaves a card too narrow for its title and
 * status pill on one line. Literal class names, so Tailwind can see them.
 */
const COLS_2XL: Record<number, string> = { 4: "@dash-2xl/dash:grid-cols-4" };
const COLS_3XL: Record<number, string> = {
  4: "@dash-3xl/dash:grid-cols-4",
  5: "@dash-3xl/dash:grid-cols-3",
  6: "@dash-3xl/dash:grid-cols-3",
};

/**
 * Fine print whose line may break only between its " · " parts, never inside
 * one, so "oldest 21 d 3 h" or "₹41,360 value to post" stays whole.
 */
function NoBreakParts({ text }: { text: string }) {
  return (
    <>
      {text.split(" · ").map((part, i) => (
        <React.Fragment key={i}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap">{part}</span>
        </React.Fragment>
      ))}
    </>
  );
}

/** The state a row is in, which sets its count's tone and its marker. */
function rowState(r: QueueRow): { tone: DashTone; flag?: "Overdue" | "Delayed" } {
  if (r.count === 0) return { tone: "neutral" };
  if (r.overdue) return { tone: "critical", flag: "Overdue" };
  if (r.warn) return { tone: "warn", flag: "Delayed" };
  return { tone: "info" };
}

export function WorkQueues({ groups }: { groups: QueueGroup[] }) {
  const busy = groups.filter((g) => g.rows.some((r) => r.count > 0));
  const idle = groups.filter((g) => !busy.includes(g));
  const n = busy.length;

  return (
    <section aria-labelledby="queues-title">
      <SectionHeader id="queues-title" title="Work queues" note="waiting now, by department" />
      {n === 0 ? (
        <DashCard as="div">
          <DashEmpty
            icon={<Inbox />}
            title="Nothing waiting in any department."
            message="Each department's worklist is empty. Open one from the line below."
          />
        </DashCard>
      ) : (
        <div
          className={cn(
            "grid grid-cols-1 items-start gap-stack",
            n >= 2 && "@dash-sm/dash:grid-cols-2",
            // Four departments sit two by two until there is room for four across.
            n >= 3 && n !== 4 && "@dash-lg/dash:grid-cols-3",
            COLS_2XL[n],
            COLS_3XL[n]
          )}
        >
          {busy.map((g) => (
            <QueueCard key={g.name} group={g} />
          ))}
        </div>
      )}
      {idle.length > 0 && (
        <p className="mt-[12px] flex flex-wrap items-center gap-x-[6px] gap-y-[4px] text-label text-ink-3">
          <CircleCheck size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ok" />
          <span>Nothing waiting:</span>
          {idle.map((g, i) => (
            <React.Fragment key={g.name}>
              {i > 0 && <span aria-hidden>·</span>}
              <Link href={g.rows[0].href} className="font-medium text-accent underline-offset-2 hover:underline">
                {g.name}
              </Link>
            </React.Fragment>
          ))}
        </p>
      )}
    </section>
  );
}

/**
 * One department: its name and an icon, a marker when anything in it is
 * overdue or delayed, then one row per worklist with its count. Every row is a
 * link to the screen that lists those items.
 */
function QueueCard({ group: g }: { group: QueueGroup }) {
  const id = `queue-${g.name.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  const states = g.rows.map(rowState);
  const overdue = states.some((s) => s.flag === "Overdue");
  const delayed = states.some((s) => s.flag === "Delayed");
  return (
    <DashCard aria-labelledby={id}>
      <CardHeader
        id={id}
        as="h3"
        title={g.name}
        leading={
          GROUP_ICON[g.name] ? (
            <span
              aria-hidden
              className="flex h-[28px] w-[28px] items-center justify-center rounded-control border border-line bg-surface-3 text-ink-2 [&_svg]:h-[15px] [&_svg]:w-[15px]"
            >
              {GROUP_ICON[g.name]}
            </span>
          ) : undefined
        }
        action={
          overdue ? (
            <StatusPill tone="critical" icon={<AlertOctagon />}>
              Overdue
            </StatusPill>
          ) : delayed ? (
            <StatusPill tone="warn" icon={<AlertTriangle />}>
              Delayed
            </StatusPill>
          ) : undefined
        }
      />
      <ul className="divide-y divide-line">
        {g.rows.map((r, i) => {
          const s = states[i];
          return (
            <li key={r.label}>
              <Link
                href={r.href}
                className="focus-inset group flex min-h-[48px] items-center justify-between gap-[12px] px-gutter-sm py-[10px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:min-h-[44px] sm:px-gutter"
              >
                <span className="min-w-0">
                  <span className="block text-body text-ink">{r.label}</span>
                  {r.sub && (
                    <span className="mt-[1px] block text-label text-ink-3">
                      <NoBreakParts text={r.sub} />
                    </span>
                  )}
                  {r.warn && (
                    <span className="mt-[2px] flex items-center gap-[4px] text-label font-medium text-warn">
                      <AlertTriangle size={12} strokeWidth={2.25} aria-hidden className="shrink-0" />
                      {r.warn}
                    </span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-[6px]">
                  <CountBadge count={r.count} tone={s.tone} />
                  <ChevronRight
                    size={14}
                    strokeWidth={2}
                    aria-hidden
                    className="text-ink-3 motion-safe:transition-colors duration-150 group-hover:text-accent"
                  />
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </DashCard>
  );
}
