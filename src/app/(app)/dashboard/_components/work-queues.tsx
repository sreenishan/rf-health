import * as React from "react";
import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { inr } from "@/lib/money";
import { cn } from "@/lib/utils";
import { STALE_MINUTES, awaitingCollection, type LabRow } from "../../lab/_lib/queries";
import { awaitingStudy, type RadiologyRow } from "../../radiology/_lib/queries";
import type { BillableEncounter } from "@/lib/billing";
import { age } from "../_lib/format";
import { QuietLine, SectionTitle } from "./ui";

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
        { label: "Overdue", count: input.followUps.overdue, href: "/follow-ups?view=overdue" },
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

export function WorkQueues({ groups }: { groups: QueueGroup[] }) {
  const busy = groups.filter((g) => g.rows.some((r) => r.count > 0));
  const idle = groups.filter((g) => !busy.includes(g));

  return (
    <Panel
      className="mb-[20px]"
      bodyClassName="p-0"
      title={<SectionTitle title="Work queues" note="waiting now, by department" />}
    >
      {busy.length === 0 ? (
        <QuietLine>Nothing waiting in any department.</QuietLine>
      ) : (
        // Groups flow down the columns rather than across rows, so a one-row group sits under
        // a taller one instead of beside it with a gap. DOM order is still the reading order.
        <div className="gap-x-[32px] px-[20px] py-[16px] md:columns-2 xl:columns-3">
          {busy.map((g) => {
            const id = `queue-${g.name.toLowerCase().replace(/[^a-z]+/g, "-")}`;
            return (
              <section key={g.name} aria-labelledby={id} className="mb-[16px] min-w-0 break-inside-avoid last:mb-0">
                <h3 id={id} className="mb-[4px] text-[13px] font-semibold text-ink">
                  {g.name}
                </h3>
                <ul>
                  {g.rows.map((r) => (
                    <li key={r.label}>
                      <Link
                        href={r.href}
                        className="focus-inset -mx-[8px] flex min-h-[44px] items-center justify-between gap-[12px] rounded-[6px] px-[8px] py-[6px] hover:bg-surface-3 sm:min-h-[36px]"
                      >
                        <span className="min-w-0">
                          <span className="block text-[13.5px] text-ink">{r.label}</span>
                          {r.sub && <span className="block text-[12px] leading-[16px] text-ink-3">{r.sub}</span>}
                          {r.warn && <span className="block text-[12px] font-medium leading-[16px] text-warn">{r.warn}</span>}
                        </span>
                        <span
                          className={cn(
                            "shrink-0 text-[12.5px] tnum",
                            r.count > 0
                              ? "min-w-[32px] rounded-[6px] border border-warn-border bg-warn-soft px-[8px] py-[1px] text-center font-semibold text-warn"
                              : "text-ink-3"
                          )}
                        >
                          {r.count}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
      {idle.length > 0 && (
        <p className="border-t border-line px-[20px] py-[10px] text-[12.5px] text-ink-3">
          Nothing waiting:{" "}
          {idle.map((g, i) => (
            <React.Fragment key={g.name}>
              {i > 0 && " · "}
              <Link href={g.rows[0].href} className="font-medium text-accent hover:underline">
                {g.name}
              </Link>
            </React.Fragment>
          ))}
        </p>
      )}
    </Panel>
  );
}
