import Link from "next/link";
import { Users } from "lucide-react";
import { StatusBadge } from "@/components/ui/badge";
import { HourBars } from "@/components/ui/charts";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER, STATUS_TONE, type EncounterStatus } from "@/lib/constants";
import { ageSex } from "@/lib/utils";
import { minutesSince } from "@/lib/scheduling";
import type { OpdVisit } from "../../opd/_lib/queue";
import { duration, hourLabel } from "../_lib/format";
import { CardHeader, DashCard, DashEmpty, PanelLink, Progress, TextLink, TONE_FILL, type DashTone } from "./ui";

/**
 * OPD today: the queue as the front desk sees it on /opd (the same rows, read
 * by the same query), how the day's arrivals spread across the clock, who is
 * still in the queue. (Nobody is booked ahead: patient appointments were
 * retired on 17 Nov 2026, so there is no "still to arrive".) Always today, whatever
 * period the Activity section shows.
 */

const WAITING: EncounterStatus[] = ["waiting", "vitals_done"];
const OPEN: EncounterStatus[] = ["waiting", "vitals_done", "in_consultation"];

/** STATUS_TONE's tones are all dashboard tones; anything else reads as neutral. */
const toneOf = (s: EncounterStatus): DashTone => (STATUS_TONE[s] as DashTone | undefined) ?? "neutral";

/** A sub-section rule inside the card: caption, a count, and an optional link on the right. */
function SubHead({ title, count, right }: { title: string; count?: number; right?: React.ReactNode }) {
  return (
    <div className="flex min-h-[36px] items-center justify-between gap-[8px] border-y border-line bg-surface-2 px-gutter-sm py-[4px] sm:px-gutter">
      <h3 className="flex items-center gap-[8px]">
        <span className="microlabel">{title}</span>
        {count !== undefined && (
          <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-chip border border-line bg-surface px-[5px] text-micro font-semibold text-ink-2 tnum">
            {count}
          </span>
        )}
      </h3>
      {right}
    </div>
  );
}

export function OpdToday({
  visits,
  now,
}: {
  visits: OpdVisit[];
  now: Date;
}) {
  const booked = visits.length;
  const counts = new Map<string, number>();
  for (const v of visits) counts.set(v.status, (counts.get(v.status) ?? 0) + 1);
  const statuses = ENCOUNTER_STATUS_ORDER.filter((s) => counts.has(s));
  const waiting = counts.get("waiting") ?? 0;

  // Booking order, as the queue screen's tokens run.
  const waitingSet = visits.filter((v) => WAITING.includes(v.status as EncounterStatus));
  const open = visits.filter((v) => OPEN.includes(v.status as EncounterStatus));

  const byConsultant = new Map<string, number>();
  for (const v of waitingSet) byConsultant.set(v.consultantName, (byConsultant.get(v.consultantName) ?? 0) + 1);
  const busiest = [...byConsultant.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([name, n]) => `${name} ${n}`)
    .join(" · ");

  const hours = Array.from({ length: 24 }, () => 0);
  for (const v of visits) hours[v.startedAt.getHours()]++;
  const peak = hours.reduce((best, n, h) => (n > hours[best] ? h : best), 0);
  const spoken = hours
    .map((n, h) => (n > 0 ? `${hourLabel(h)} ${n}` : null))
    .filter(Boolean)
    .join(", ");

  return (
    <DashCard aria-labelledby="opd-today-title">
      <CardHeader
        id="opd-today-title"
        title="OPD today"
        note={`${booked} booked · ${waiting} still waiting`}
        action={<PanelLink href="/opd">Open queue</PanelLink>}
      />

      {booked === 0 ? (
        <DashEmpty
          icon={<Users />}
          title="Nobody has been booked into OPD today."
          action={<TextLink href="/patients/new">Register Patient</TextLink>}
        />
      ) : (
        <>
          {/* Where today's visits stand: one bar split by status, then each status as a word,
              a dot and a count, so the split never rests on colour alone. */}
          <div className="px-gutter-sm py-[14px] sm:px-gutter">
            <Progress
              total={booked}
              segments={statuses.map((s) => ({
                value: counts.get(s) ?? 0,
                tone: toneOf(s),
                label: ENCOUNTER_STATUS[s],
              }))}
            />
            <ul className="mt-[10px] flex flex-wrap gap-x-[16px] gap-y-[6px] text-label text-ink-3">
              {statuses.map((s) => (
                <li key={s} className="flex items-center gap-[6px]">
                  <span aria-hidden className={`h-[8px] w-[8px] rounded-full ${TONE_FILL[toneOf(s)]}`} />
                  {ENCOUNTER_STATUS[s]}
                  <span className="font-semibold text-ink tnum">{counts.get(s)}</span>
                </li>
              ))}
            </ul>
            {/* Not the "still waiting" of the note above (status waiting only, as /opd counts it):
                everyone not yet in consultation, so the line names both statuses it counts. */}
            {waitingSet.length > 0 && (
              <p className="mt-[10px] rounded-control border border-line bg-surface-2 px-[10px] py-[6px] text-label text-ink-2">
                Waiting or vitals done: <span className="font-semibold text-ink tnum">{waitingSet.length}</span> · longest{" "}
                <span className="font-medium text-ink tnum">{duration(minutesSince(waitingSet[0].startedAt, now))}</span> since
                booking · by consultant: {busiest}
              </p>
            )}
          </div>

          <div className="border-t border-line px-gutter-sm pb-[12px] pt-[28px] sm:px-gutter">
            {/* currentHour -1: HourBars paints the current hour in the accent, which is kept for
                things that can be clicked. The "as of" time in the header says where now is. */}
            <div aria-hidden>
              <HourBars hours={hours} currentHour={-1} />
            </div>
            <p className="mt-[8px] text-[12px] leading-[17px] text-ink-3">
              Busiest hour: {hourLabel(peak)} to {hourLabel(peak + 1)}, {hours[peak]} {hours[peak] === 1 ? "arrival" : "arrivals"}
            </p>
            <p className="sr-only">OPD arrivals by hour today: {spoken}; none in other hours.</p>
          </div>

          <SubHead title="In the queue" count={open.length} />
          {open.length === 0 ? (
            <DashEmpty icon={<Users />} title="No one is waiting or in consultation right now." />
          ) : (
            <ul className="divide-y divide-line">
              {open.slice(0, 6).map((q) => (
                <li
                  key={q.id}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-[12px] px-gutter-sm py-[10px] hover:bg-surface-3 sm:px-gutter"
                >
                  <div className="min-w-0">
                    <Link
                      href={`/patients/${q.patientId}`}
                      className="break-words text-body font-semibold text-ink underline-offset-2 hover:text-accent hover:underline"
                    >
                      {q.name}
                    </Link>
                    <span className="block font-mono text-[11.5px] leading-[16px] text-ink-3">
                      {q.uhid} · {ageSex(q.age, q.sex)}
                    </span>
                    <span className="block break-words text-[12px] leading-[17px] text-ink-3">
                      {q.department} · {q.consultantName}
                    </span>
                  </div>
                  <div className="flex flex-col items-end gap-[4px] text-right">
                    <StatusBadge status={q.status} />
                    <span className="whitespace-nowrap text-[12px] leading-[17px] text-ink-3 tnum">
                      {duration(minutesSince(q.startedAt, now))} since booking
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {open.length > 6 && (
            <p className="border-t border-line px-gutter-sm py-[8px] text-label text-ink-3 sm:px-gutter">
              and {open.length - 6} more in the queue · <TextLink href="/opd">Open queue</TextLink>
            </p>
          )}
        </>
      )}

    </DashCard>
  );
}
