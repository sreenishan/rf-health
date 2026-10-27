import * as React from "react";
import { CalendarDays, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The facts under a page title, one per item on one muted line: the OPD
 * Queue's heading (#22, `doctor/_components/queue-heading.tsx`, released and
 * left as it is), shared by the worklists and forms that carry a facts line
 * (Wave 3: the casualty board and Casualty Arrival, the nurse's OPD queue and
 * Record Vitals, Ward Patients and the doctor's Inpatients). A separator shows
 * only between items on one line. On a phone (under 640px), where the
 * separators step aside, each fact takes its own line, so two facts never run
 * together ("25 Oct 2026  0 booked today") and no line starts with a separator.
 *
 * API
 *  <HeadingFacts facts={[dayFact(fmtDate(now)), "12 booked today"]} />
 *    a string        the words, as they are (tests may match a fact exactly)
 *    { text, icon }  the words after a small decorative icon (aria-hidden)
 *    strong          the darker ink, for the fact the line is about (the day,
 *                    the department of a visit)
 *
 * Words only: the caller says what each fact is. Server-compatible: no
 * "use client", no hooks. Goes in PageHeader's `subtitle`.
 */
export type HeadingFact = string | { text: string; icon?: LucideIcon; strong?: boolean };

/** The day as the first fact: the calendar icon, in the darker ink (the OPD Queue's heading). */
export function dayFact(date: string): HeadingFact {
  return { text: date, icon: CalendarDays, strong: true };
}

export function HeadingFacts({ facts, className }: { facts: HeadingFact[]; className?: string }) {
  return (
    <ul
      className={cn(
        "flex flex-col items-start gap-x-[10px] gap-y-[4px] text-label text-ink-3 sm:flex-row sm:flex-wrap sm:items-center",
        className
      )}
    >
      {facts.map((fact, i) => {
        const parts: Exclude<HeadingFact, string> = typeof fact === "string" ? { text: fact } : fact;
        const { text, icon: Icon, strong } = parts;
        return (
          <li key={`${i}-${text}`} className="inline-flex min-w-0 items-center gap-[10px] tnum">
            {i > 0 && (
              <span aria-hidden className="hidden text-line-2 sm:inline">
                ·
              </span>
            )}
            {typeof fact === "string" ? (
              <span className="min-w-0">{text}</span>
            ) : (
              <span className={cn("inline-flex min-w-0 items-center gap-[6px]", strong && "font-medium text-ink-2")}>
                {Icon && <Icon size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />}
                <span className="min-w-0">{text}</span>
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
