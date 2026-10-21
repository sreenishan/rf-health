import * as React from "react";
import Link from "next/link";
import { AlertOctagon, Ambulance, BedDouble, BedSingle, ClipboardList, Scissors, Users } from "lucide-react";
import { cn, fmtTime } from "@/lib/utils";
import { Progress, SectionHeader, StatValue, StatusPill } from "./ui";

/**
 * Right now: the hospital's stock at this minute (beds, requests, the OPD
 * queue, the theatre list). It never follows the period chosen below, and
 * every figure is the one the screen it opens shows.
 *
 * Each figure is its own card and its own link. A number takes a status
 * colour only where the old strip gave it one (beds at 90% or more, no bed
 * free, requests waiting, a red case in Casualty), and a word says the same.
 */

export type NowFigures = {
  beds: {
    total: number;
    occupied: number;
    vacant: number;
    reserved: number;
    cleaning: number;
    maintenance: number;
    percent: number;
    /** Occupied beds whose patient is discharged but not yet out. */
    pending: number;
  };
  admissionRequests: number;
  opd: { waiting: number; vitalsDone: number; inConsultation: number };
  theatre: { scheduled: number; completed: number; href: string };
  /** Casualty, when the board is read (arrivals still waiting, earlier days included). */
  casualty?: { waiting: number; red: number };
};

/**
 * One figure card that is one link. The list item is the card surface and
 * the link fills it: the global focus rule squares off whatever it outlines,
 * so the ring is drawn inside (`focus-inset`) and the card keeps its corners.
 * A label may wrap to two lines on a narrow card ("Admission requests"), so
 * every label keeps two lines' height and the numbers in a row line up.
 */
function FigureCard({ href, figure, children }: { href: string; figure: string; children: React.ReactNode }) {
  return (
    <li className="min-w-0 overflow-clip rounded-card border border-line bg-surface shadow-card motion-safe:transition-[box-shadow,border-color] duration-150 hover:border-line-2 hover:shadow-card-hover">
      <Link
        href={href}
        data-figure={figure}
        className="focus-inset flex h-full min-w-0 flex-col gap-[10px] p-gutter-sm motion-safe:transition-colors duration-150 active:bg-surface-3 [&_.microlabel]:min-h-[2lh] [&_.microlabel]:whitespace-normal"
      >
        {children}
      </Link>
    </li>
  );
}

/**
 * "1 reserved · 1 cleaning · 1 maintenance", where a line may break only
 * between items, never inside "1 maintenance".
 */
function NoBreakList({ parts }: { parts: string[] }) {
  return (
    <>
      {parts.map((p, i) => (
        <React.Fragment key={p}>
          {i > 0 && " · "}
          <span className="whitespace-nowrap">{p}</span>
        </React.Fragment>
      ))}
    </>
  );
}

export function NowStrip({ now, data }: { now: Date; data: NowFigures }) {
  const { beds, opd, theatre, casualty } = data;
  const blocked = [
    beds.reserved > 0 && `${beds.reserved} reserved`,
    beds.cleaning > 0 && `${beds.cleaning} cleaning`,
    beds.maintenance > 0 && `${beds.maintenance} maintenance`,
  ].filter(Boolean) as string[];
  const bedsHigh = beds.percent >= 90;
  const theatreTotal = theatre.scheduled + theatre.completed;

  return (
    <section aria-labelledby="now-title">
      <SectionHeader id="now-title" title="Right now" note={`as of ${fmtTime(now)}`} />
      <ul
        className={cn(
          "grid grid-cols-2 gap-[12px] @dash-md/dash:grid-cols-3 @dash-md/dash:gap-stack",
          casualty ? "@dash-lg/dash:grid-cols-6" : "@dash-lg/dash:grid-cols-5"
        )}
      >
        <FigureCard href="/beds" figure="beds-occupied">
          <StatValue
            label="Beds occupied"
            icon={<BedDouble />}
            value={beds.occupied}
            tone={bedsHigh ? "critical" : "default"}
            note={
              <>
                <span className="tnum">
                  of {beds.total} · {beds.percent}%
                </span>
                {beds.pending > 0 && <span className="block tnum">{beds.pending} discharge pending</span>}
              </>
            }
          />
          <div className="mt-auto flex flex-col gap-[6px]">
            {bedsHigh && (
              <StatusPill tone="critical" className="w-fit">
                High occupancy
              </StatusPill>
            )}
            <Progress
              total={beds.total}
              segments={[
                { value: beds.occupied - beds.pending, tone: "info", label: "occupied" },
                { value: beds.pending, tone: "warn", label: "discharge pending" },
              ]}
            />
          </div>
        </FigureCard>

        <FigureCard href="/beds" figure="beds-free">
          <StatValue
            label="Beds free"
            icon={<BedSingle />}
            value={beds.vacant}
            tone={beds.vacant === 0 ? "critical" : "ok"}
            note={blocked.length > 0 ? <NoBreakList parts={blocked} /> : "none blocked"}
          />
          {beds.vacant === 0 && (
            <StatusPill tone="critical" className="mt-auto w-fit">
              No bed free
            </StatusPill>
          )}
        </FigureCard>

        <FigureCard href="/admissions" figure="admission-requests">
          <StatValue
            label="Admission requests"
            icon={<ClipboardList />}
            value={data.admissionRequests}
            tone={data.admissionRequests > 0 ? "warn" : "muted"}
            note="awaiting a bed"
          />
        </FigureCard>

        <FigureCard href="/opd" figure="opd-waiting">
          <StatValue
            label="OPD waiting"
            icon={<Users />}
            value={opd.waiting}
            note={
              <>
                <span className="block tnum">{opd.vitalsDone} vitals done</span>
                <span className="block tnum">{opd.inConsultation} in consultation</span>
              </>
            }
          />
        </FigureCard>

        <FigureCard href={theatre.href} figure="theatre-today">
          <StatValue
            label="Theatre today"
            icon={<Scissors />}
            value={theatre.scheduled}
            note={
              <>
                <span>scheduled</span>
                <span className="block tnum">{theatre.completed} completed</span>
              </>
            }
          />
          {theatreTotal > 0 && (
            <Progress
              className="mt-auto"
              total={theatreTotal}
              label={`${theatre.completed} of ${theatreTotal} on today's list completed`}
              segments={[{ value: theatre.completed, tone: "ok", label: "completed" }]}
            />
          )}
        </FigureCard>

        {casualty && (
          <FigureCard href="/emergency" figure="casualty-waiting">
            <StatValue
              label="Casualty waiting"
              icon={<Ambulance />}
              value={casualty.waiting}
              tone={casualty.red > 0 ? "critical" : "default"}
              note={casualty.red > 0 ? undefined : `${casualty.red} red`}
            />
            {casualty.red > 0 && (
              <StatusPill tone="critical" icon={<AlertOctagon />} className="mt-auto w-fit">
                {casualty.red} red
              </StatusPill>
            )}
          </FigureCard>
        )}
      </ul>
    </section>
  );
}
