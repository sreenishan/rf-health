import * as React from "react";
import Link from "next/link";
import { StatStrip } from "@/components/ui/panel";
import { fmtTime } from "@/lib/utils";
import { Figure, Meter } from "../../reports/_lib/report-ui";

/**
 * Right now: the hospital's stock at this minute (beds, requests, the OPD
 * queue, the theatre list). It never follows the period chosen below, and
 * every figure is the one the screen it opens shows.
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

function FigureLink({ href, figure, children }: { href: string; figure: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      data-figure={figure}
      className="focus-inset -m-[6px] block min-w-0 rounded-[8px] p-[6px] hover:bg-surface-3"
    >
      {children}
    </Link>
  );
}

export function NowStrip({ now, data }: { now: Date; data: NowFigures }) {
  const { beds, opd, theatre, casualty } = data;
  const blocked = [
    beds.reserved > 0 && `${beds.reserved} reserved`,
    beds.cleaning > 0 && `${beds.cleaning} cleaning`,
    beds.maintenance > 0 && `${beds.maintenance} maintenance`,
  ].filter(Boolean) as string[];

  return (
    <section aria-labelledby="now-title" className="mb-[20px]">
      <div className="mb-[10px] flex flex-wrap items-baseline gap-x-[8px]">
        <h2 id="now-title" className="text-[14px] font-semibold tracking-[-0.01em] text-ink">
          Right now
        </h2>
        <span className="text-[12.5px] text-ink-3">as of {fmtTime(now)}</span>
      </div>
      <StatStrip
        className={
          casualty
            ? "mb-0 grid grid-cols-2 items-start gap-x-[16px] gap-y-[16px] px-[16px] max-sm:[&_.microlabel]:whitespace-normal sm:grid-cols-3 sm:gap-x-[24px] sm:px-[20px] xl:grid-cols-6"
            : "mb-0 grid grid-cols-2 items-start gap-x-[16px] gap-y-[16px] px-[16px] max-sm:[&_.microlabel]:whitespace-normal sm:grid-cols-3 sm:gap-x-[24px] sm:px-[20px] xl:grid-cols-5"
        }
      >
        <FigureLink href="/beds" figure="beds-occupied">
          <Figure
            label="Beds occupied"
            value={beds.occupied}
            tone={beds.percent >= 90 ? "critical" : "default"}
            note={`of ${beds.total} · ${beds.percent}%${beds.pending > 0 ? ` · ${beds.pending} discharge pending` : ""}`}
            after={
              <Meter
                className="hidden w-[64px] sm:flex"
                total={beds.total}
                segments={[
                  { value: beds.occupied - beds.pending, className: "bg-info", label: "occupied" },
                  { value: beds.pending, className: "bg-warn", label: "discharge pending" },
                ]}
              />
            }
          />
        </FigureLink>
        <FigureLink href="/beds" figure="beds-free">
          <Figure
            label="Beds free"
            value={beds.vacant}
            tone={beds.vacant === 0 ? "critical" : "ok"}
            note={blocked.length > 0 ? blocked.join(" · ") : "none blocked"}
          />
        </FigureLink>
        <FigureLink href="/admissions" figure="admission-requests">
          <Figure
            label="Admission requests"
            value={data.admissionRequests}
            tone={data.admissionRequests > 0 ? "warn" : "muted"}
            note="awaiting a bed"
          />
        </FigureLink>
        <FigureLink href="/opd" figure="opd-waiting">
          <Figure
            label="OPD waiting"
            value={opd.waiting}
            note={`${opd.vitalsDone} vitals done · ${opd.inConsultation} in consultation`}
          />
        </FigureLink>
        <FigureLink href={theatre.href} figure="theatre-today">
          <Figure
            label="Theatre today"
            value={theatre.scheduled}
            note={`scheduled · ${theatre.completed} completed`}
          />
        </FigureLink>
        {casualty && (
          <FigureLink href="/emergency" figure="casualty-waiting">
            <Figure
              label="Casualty waiting"
              value={casualty.waiting}
              tone={casualty.red > 0 ? "critical" : "default"}
              note={`${casualty.red} red`}
            />
          </FigureLink>
        )}
      </StatStrip>
    </section>
  );
}
