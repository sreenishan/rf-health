import * as React from "react";
import {
  CalendarDays,
  CheckCircle2,
  HeartPulse,
  Stethoscope,
  UserRoundCheck,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { acuityLabel, cueTime } from "@/lib/casualty";
import { DashCard, StatusPill, type DashTone } from "@/app/(app)/dashboard/_components/ui";

/** The patient "Next up" names, as the page picked it (nextToCallIn). */
export type NextUp = {
  name: string;
  level: string | null;
  department: string;
  startedAt: Date;
};

/** The pill tone for a triage level; the pill also carries the words. */
const LEVEL_TONE: Record<string, DashTone> = { red: "critical", amber: "warn", green: "ok" };

/**
 * One figure cell. Test hook: the `.microlabel` holds exactly the label and
 * its PARENT (this cell) holds the value and the hint too
 * (tests/casualty-acuity.spec.ts `figure()`), so label, value and note are
 * all direct children of one element.
 */
function Metric({
  label,
  Icon,
  iconTone,
  className,
  children,
}: {
  label: string;
  Icon: LucideIcon;
  /** The icon's colour; the label and the note say the same in words. */
  iconTone?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <li className={cn("relative flex min-w-0 flex-col bg-surface px-[16px] py-[14px] sm:px-[18px]", className)}>
      <span aria-hidden className={cn("absolute right-[14px] top-[14px] text-ink-3 sm:right-[16px]", iconTone)}>
        <Icon size={15} strokeWidth={2} />
      </span>
      <span className="microlabel min-w-0 pr-[22px]">{label}</span>
      {children}
    </li>
  );
}

/** A count: large tabular number, then one line of support. */
function Count({
  value,
  tone,
  note,
}: {
  value: number;
  tone?: "info" | "ok";
  note?: string;
}) {
  return (
    <>
      <span
        className={cn(
          "mt-[6px] tnum text-kpi font-semibold",
          tone === "info" ? "text-info" : tone === "ok" ? "text-ok" : "text-ink"
        )}
      >
        {value}
      </span>
      {note && <span className="mt-[2px] text-label text-ink-3">{note}</span>}
    </>
  );
}

/**
 * The queue's figures: Booked today, Ready to see, Awaiting vitals, Seen and
 * Next up, as one card of five cells with hairline separators. Presentation
 * only: every number is counted by the page and passed in unchanged.
 *
 * Layout (container queries on the summary's own width):
 *  - under 560px: two columns, Next up across both;
 *  - 560 to 960px: four counts in a row, Next up across the row under them;
 *  - from 960px: one row, Next up a little wider.
 * The separators are the card's hairline showing through a 1px grid gap, so
 * they follow the cells however the grid wraps.
 *
 * Test hook: each figure keeps a `.microlabel` element holding exactly its
 * label ("Next up", ...), whose parent element also holds the value and the
 * hint (tests/casualty-acuity.spec.ts `figure()`).
 */
export function QueueSummary({
  bookedToday,
  readyToSee,
  awaitingVitals,
  seen,
  next,
  now,
}: {
  bookedToday: number;
  readyToSee: number;
  awaitingVitals: number;
  seen: number;
  next: NextUp | undefined;
  now: Date;
}) {
  const critical = next?.level === "red";
  return (
    <section aria-label="Queue summary" className="@container mb-[20px]">
      <DashCard as="div">
        <ul
          className={cn(
            "grid grid-cols-2 gap-px bg-line @min-[560px]:grid-cols-4",
            next && "@min-[960px]:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)]"
          )}
        >
          <Metric label="Booked today" Icon={CalendarDays}>
            <Count value={bookedToday} note="visits started today" />
          </Metric>
          <Metric label="Ready to see" Icon={Stethoscope} iconTone={readyToSee > 0 ? "text-info" : undefined}>
            <Count value={readyToSee} tone={readyToSee > 0 ? "info" : undefined} note="vitals on file" />
          </Metric>
          <Metric label="Awaiting vitals" Icon={HeartPulse}>
            <Count value={awaitingVitals} note="with nursing" />
          </Metric>
          <Metric label="Seen" Icon={CheckCircle2} iconTone={seen > 0 ? "text-ok" : undefined}>
            <Count value={seen} tone={seen > 0 ? "ok" : undefined} note="consulted" />
          </Metric>
          {next && (
            <Metric
              label="Next up"
              Icon={UserRoundCheck}
              iconTone={critical ? "text-critical" : undefined}
              className={cn(
                "col-span-2 @min-[560px]:col-span-4 @min-[960px]:col-span-1",
                // A restrained accent, only for a critical (red) patient: a
                // thin red rule on the cell's left edge and a faint tint. The
                // pill below says "Red: immediate" in words.
                critical && "bg-critical-soft/60 shadow-[inset_3px_0_0_var(--color-critical)]"
              )}
            >
              <span className="mt-[6px] flex min-w-0 flex-wrap items-baseline gap-x-[10px] gap-y-[2px]">
                <span className={cn("tnum text-kpi-sm font-semibold", critical ? "text-critical" : "text-ink")}>
                  {cueTime(next.startedAt, now)}
                </span>
                <span className="min-w-0 truncate text-body font-semibold text-ink" title={next.name}>
                  {next.name}
                </span>
              </span>
              <span className="mt-[4px] flex min-w-0 flex-wrap items-center gap-[6px] text-label text-ink-3">
                {next.level !== null ? (
                  <StatusPill tone={LEVEL_TONE[next.level] ?? "neutral"}>{acuityLabel(next.level)}</StatusPill>
                ) : (
                  <span className="min-w-0 truncate">{next.department}</span>
                )}
              </span>
            </Metric>
          )}
        </ul>
      </DashCard>
    </section>
  );
}
