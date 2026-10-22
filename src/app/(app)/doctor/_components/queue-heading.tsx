import { BedDouble, CalendarDays } from "lucide-react";
import Link from "next/link";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

/**
 * The OPD Queue's heading: title, the day and how many visits are on it, and
 * the way to the doctor's inpatients. Presentation only: the page counts the
 * visits and passes them in. Laid out like the Appointments heading (#21):
 * the date first, each fact after it on one muted line that wraps on a phone.
 */
export function QueueHeading({
  day,
  bookedToday,
  carried,
}: {
  /** Midnight of today, as the page computed it. */
  day: Date;
  /** Visits on the queue that started today. */
  bookedToday: number;
  /** Casualty arrivals from an earlier day still on the queue. */
  carried: number;
}) {
  // The same words the heading always carried, one fact per item.
  const facts = [
    `${bookedToday} booked today`,
    ...(carried === 0
      ? []
      : [
          carried === 1
            ? "1 casualty arrival from an earlier day"
            : `${carried} casualty arrivals from earlier days`,
        ]),
  ];

  return (
    <header className="mb-[20px] flex flex-col gap-[12px] sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
      <div className="min-w-0 sm:min-w-[260px] sm:flex-1">
        <h1 className="text-page-title font-semibold text-ink">OPD Queue</h1>
        <ul className="mt-[6px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
          <li className="inline-flex min-w-0 items-center gap-[6px] font-medium text-ink-2">
            <CalendarDays size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
            <span className="tnum">{fmtDate(day)}</span>
          </li>
          {facts.map((fact) => (
            <li key={fact} className="inline-flex min-w-0 items-center gap-[10px] tnum">
              {/* A separator between items on one line only: on a phone the
                  facts wrap, and a wrapped line never starts with one. */}
              <span aria-hidden className="hidden text-line-2 sm:inline">
                ·
              </span>
              <span className="min-w-0">{fact}</span>
            </li>
          ))}
        </ul>
      </div>
      <Link
        href="/doctor/inpatients"
        className={cn(
          buttonVariants({ variant: "secondary", size: "md" }),
          "w-full shrink-0 hover:border-line-2 hover:bg-surface-2 active:bg-surface-3 motion-safe:transition-colors sm:w-auto"
        )}
      >
        <BedDouble size={15} strokeWidth={2} aria-hidden />
        My Inpatients
      </Link>
    </header>
  );
}
