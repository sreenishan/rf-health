import Link from "next/link";
import { CalendarX2 } from "lucide-react";
import { fmtTime } from "@/lib/utils";
import { durationLabel } from "@/lib/surgery";
import type { TodaysSurgery } from "../../surgeries/_lib/queries";
import { SurgeryBadge } from "../../surgeries/_lib/ui";
import { CardHeader, DashCard, DashEmpty, PanelLink, TextLink } from "./ui";

/**
 * Today's theatre list in start order, counted as the surgery list's
 * Scheduled and Completed tabs count today. Always today, whatever period the
 * Activity section shows.
 */
export function TheatrePanel({
  rows,
  scheduled,
  completed,
  upcoming7,
  href,
  nextWeekHref,
}: {
  rows: TodaysSurgery[];
  scheduled: number;
  completed: number;
  upcoming7: number;
  /** The surgery list's Scheduled tab for today. */
  href: string;
  /** The Scheduled tab for the seven days after today. */
  nextWeekHref: string;
}) {
  const more = scheduled + completed - rows.length;
  return (
    <DashCard aria-labelledby="theatre-panel-title">
      <CardHeader
        id="theatre-panel-title"
        title="Theatre today"
        note={`${scheduled} scheduled · ${completed} completed`}
        action={<PanelLink href={href}>Theatre list</PanelLink>}
      />
      {rows.length === 0 ? (
        <DashEmpty
          icon={<CalendarX2 />}
          title="No surgery on today's list."
          message={
            upcoming7 > 0 ? (
              <TextLink href={nextWeekHref}>{upcoming7} scheduled in the next 7 days</TextLink>
            ) : (
              "Nothing scheduled in the next 7 days."
            )
          }
        />
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((s) => (
            <li key={s.id}>
              <Link
                href={`/surgeries/${s.id}`}
                className="focus-inset grid grid-cols-[64px_minmax(0,1fr)] gap-x-[12px] gap-y-[6px] px-gutter-sm py-[12px] motion-safe:transition-colors duration-150 hover:bg-surface-3 active:bg-surface-2 sm:grid-cols-[64px_minmax(0,1fr)_auto] sm:px-gutter"
              >
                <span>
                  <span className="block whitespace-nowrap text-body font-semibold text-ink tnum">{fmtTime(s.scheduledAt)}</span>
                  {s.durationMinutes ? (
                    <span className="block text-micro text-ink-3 tnum">{durationLabel(s.durationMinutes)}</span>
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className="block break-words text-body font-medium text-ink">{s.procedureName}</span>
                  <span className="mt-[1px] block break-words text-label text-ink-3">
                    {s.patientName} · {s.uhid}
                  </span>
                  <span className="block break-words text-label text-ink-3">
                    {s.surgeonName} · {s.specialty}
                  </span>
                </span>
                <span className="col-start-2 flex flex-wrap items-center gap-[8px] sm:col-start-auto sm:flex-col sm:items-end sm:gap-[4px]">
                  <SurgeryBadge status={s.status} />
                  <span className="text-label text-ink-2">{s.theatre ?? "Theatre not set"}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="border-t border-line px-gutter-sm py-[10px] text-label sm:px-gutter">
          <TextLink href={href}>and {more} more on today&apos;s list</TextLink>
        </p>
      )}
    </DashCard>
  );
}
