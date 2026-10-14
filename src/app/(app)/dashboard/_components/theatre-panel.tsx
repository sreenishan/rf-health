import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { fmtTime } from "@/lib/utils";
import { durationLabel } from "@/lib/surgery";
import type { TodaysSurgery } from "../../surgeries/_lib/queries";
import { SurgeryBadge } from "../../surgeries/_lib/ui";
import { PanelLink, QuietLine, SectionTitle, TextLink } from "./ui";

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
    <Panel
      bodyClassName="p-0"
      title={<SectionTitle title="Theatre today" note={`${scheduled} scheduled · ${completed} completed`} />}
      actions={<PanelLink href={href}>Theatre list</PanelLink>}
    >
      {rows.length === 0 ? (
        <QuietLine
          action={
            upcoming7 > 0 ? (
              <TextLink href={nextWeekHref}>{upcoming7} scheduled in the next 7 days</TextLink>
            ) : (
              <span>Nothing scheduled in the next 7 days.</span>
            )
          }
        >
          No surgery on today&apos;s list.
        </QuietLine>
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((s) => (
            <li key={s.id}>
              <Link
                href={`/surgeries/${s.id}`}
                className="focus-inset grid grid-cols-[64px_minmax(0,1fr)] gap-[12px] px-[20px] py-[10px] hover:bg-surface-3 sm:grid-cols-[64px_minmax(0,1fr)_auto]"
              >
                <span>
                  <span className="block text-[13px] font-semibold text-ink tnum">{fmtTime(s.scheduledAt)}</span>
                  {s.durationMinutes ? (
                    <span className="block text-[12px] text-ink-3">{durationLabel(s.durationMinutes)}</span>
                  ) : null}
                </span>
                <span className="min-w-0">
                  <span className="block break-words text-[13.5px] font-medium text-ink">{s.procedureName}</span>
                  <span className="block break-words text-[12px] text-ink-3">
                    {s.patientName} · {s.uhid}
                  </span>
                  <span className="block break-words text-[12px] text-ink-3">
                    {s.surgeonName} · {s.specialty}
                  </span>
                </span>
                <span className="col-start-2 flex flex-wrap items-center gap-[8px] sm:col-start-auto sm:flex-col sm:items-end sm:gap-[4px]">
                  <span className="text-[12.5px] text-ink-2">{s.theatre ?? "Theatre not set"}</span>
                  <SurgeryBadge status={s.status} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="border-t border-line px-[20px] py-[10px] text-[12.5px]">
          <TextLink href={href}>and {more} more on today&apos;s list</TextLink>
        </p>
      )}
    </Panel>
  );
}
