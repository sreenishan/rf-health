import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { HourBars } from "@/components/ui/charts";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER, STATUS_TONE, type EncounterStatus } from "@/lib/constants";
import { ageSex, cn, fmtTime } from "@/lib/utils";
import { minutesSince, waitLabel } from "../../appointments/_lib/scheduling";
import type { OpdVisit } from "../../opd/_lib/queue";
import { Meter } from "../../reports/_lib/report-ui";
import { TONE_FILL } from "../../reports/_panels/opd";
import { hourLabel } from "../_lib/format";
import { PanelLink, QuietLine, SectionTitle, TextLink } from "./ui";

/**
 * OPD today: the queue as the front desk sees it on /opd (the same rows, read
 * by the same query), how the day's arrivals spread across the clock, who is
 * still in the queue, and who is still to arrive. Always today, whatever
 * period the Activity section shows.
 */

export type Upcoming = {
  id: number;
  slotAt: Date;
  department: string;
  reason: string | null;
  patientName: string;
  uhid: string;
  consultantName: string;
};

const WAITING: EncounterStatus[] = ["waiting", "vitals_done"];
const OPEN: EncounterStatus[] = ["waiting", "vitals_done", "in_consultation"];

function SubHead({ title, right }: { title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-[8px] border-y border-line bg-surface-3/60 px-[20px] py-[6px]">
      <h3 className="microlabel">{title}</h3>
      {right}
    </div>
  );
}

export function OpdToday({
  visits,
  upcoming,
  now,
  tomorrowStart,
}: {
  visits: OpdVisit[];
  upcoming: Upcoming[];
  now: Date;
  /** Local midnight at the end of today: slots from here on are tomorrow's. */
  tomorrowStart: Date;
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
    <Panel
      bodyClassName="p-0"
      title={<SectionTitle title="OPD today" note={`${booked} booked · ${waiting} still waiting`} />}
      actions={<PanelLink href="/opd">Open queue</PanelLink>}
    >
      {booked === 0 ? (
        <QuietLine action={<TextLink href="/patients/new">Register Patient</TextLink>}>
          Nobody has been booked into OPD today.
        </QuietLine>
      ) : (
        <>
          <div className="px-[20px] py-[14px]">
            <Meter
              className="w-full"
              height="h-2"
              total={booked}
              segments={statuses.map((s) => ({
                value: counts.get(s) ?? 0,
                className: TONE_FILL[STATUS_TONE[s]] ?? "bg-ink-3",
                label: ENCOUNTER_STATUS[s],
              }))}
            />
            <ul className="mt-[10px] flex flex-wrap gap-x-[16px] gap-y-[4px] text-[12.5px] text-ink-3">
              {statuses.map((s) => (
                <li key={s} className="flex items-center gap-[6px]">
                  <span aria-hidden className={cn("h-[8px] w-[8px] rounded-full", TONE_FILL[STATUS_TONE[s]] ?? "bg-ink-3")} />
                  {ENCOUNTER_STATUS[s]}
                  <span className="font-semibold text-ink tnum">{counts.get(s)}</span>
                </li>
              ))}
            </ul>
            {/* Not the "still waiting" of the note above (status waiting only, as /opd counts it):
                everyone not yet in consultation, so the line names both statuses it counts. */}
            {waitingSet.length > 0 && (
              <p className="mt-[8px] text-[12.5px] text-ink-2">
                Waiting or vitals done: {waitingSet.length} · longest{" "}
                {waitLabel(minutesSince(waitingSet[0].startedAt, now))} since booking · by consultant: {busiest}
              </p>
            )}
          </div>

          <div className="border-t border-line px-[20px] pb-[12px] pt-[30px]">
            {/* currentHour -1: HourBars paints the current hour in the accent, which is kept for
                things that can be clicked. The "as of" time in the header says where now is. */}
            <div aria-hidden>
              <HourBars hours={hours} currentHour={-1} />
            </div>
            <p className="mt-[6px] text-[12px] text-ink-3">
              Busiest hour: {hourLabel(peak)} to {hourLabel(peak + 1)}, {hours[peak]} {hours[peak] === 1 ? "arrival" : "arrivals"}
            </p>
            <p className="sr-only">OPD arrivals by hour today: {spoken}; none in other hours.</p>
          </div>

          <SubHead title="In the queue" />
          {open.length === 0 ? (
            <QuietLine>No one is waiting or in consultation right now.</QuietLine>
          ) : (
            <ul className="divide-y divide-line">
              {open.slice(0, 6).map((q) => (
                <li key={q.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-[12px] px-[20px] py-[10px]">
                  <div className="min-w-0">
                    <Link href={`/patients/${q.patientId}`} className="break-words text-[13.5px] font-semibold text-ink hover:text-accent">
                      {q.name}
                    </Link>
                    <span className="block font-mono text-[11.5px] text-ink-3">
                      {q.uhid} · {ageSex(q.age, q.sex)}
                    </span>
                    <span className="block text-[12px] text-ink-3">
                      {q.department} · {q.consultantName}
                    </span>
                  </div>
                  <div className="flex flex-col items-end gap-[4px] text-right">
                    <StatusBadge status={q.status} />
                    <span className="text-[12px] text-ink-3 tnum">{waitLabel(minutesSince(q.startedAt, now))} since booking</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {open.length > 6 && (
            <p className="border-t border-line px-[20px] py-[8px] text-[12.5px] text-ink-3">
              and {open.length - 6} more in the queue · <TextLink href="/opd">Open queue</TextLink>
            </p>
          )}
        </>
      )}

      <SubHead
        title="Still to arrive"
        right={
          <Link href="/appointments" className="text-[12.5px] font-medium text-accent hover:underline">
            Appointments
          </Link>
        }
      />
      {upcoming.length === 0 ? (
        <QuietLine>No booked appointment for the rest of today or tomorrow.</QuietLine>
      ) : (
        <ul className="divide-y divide-line">
          {upcoming.map((a) => {
            const tomorrow = a.slotAt.getTime() >= tomorrowStart.getTime();
            return (
              <li key={a.id}>
                <Link
                  href={`/appointments/${a.id}`}
                  className="focus-inset flex items-start gap-[16px] px-[20px] py-[10px] hover:bg-surface-3"
                >
                  <span className="w-[64px] shrink-0 text-[13px] font-semibold text-ink tnum">
                    {tomorrow && <span className="block text-[12px] font-medium text-ink-3">Tomorrow</span>}
                    {fmtTime(a.slotAt)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-[13.5px] font-medium text-ink">{a.patientName}</span>
                    <span className="block break-words text-[12px] text-ink-3">{a.reason ?? "Reason not recorded"}</span>
                    <span className="block break-words text-[12px] text-ink-3">
                      {a.consultantName} · {a.department}
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
