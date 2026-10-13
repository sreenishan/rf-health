import Link from "next/link";
import { Siren, TriangleAlert } from "lucide-react";
import { and, eq, gte, lt } from "drizzle-orm";
import { consultant, db, encounter, patient, triage } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import {
  ENCOUNTER_STATUS_ORDER,
  TRIAGE_LEVELS,
  type EncounterStatus,
} from "@/lib/constants";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  acuityMeta,
  acuityRank,
  dayBounds,
  minutesSince,
  waitLabel,
} from "../appointments/_lib/scheduling";
import { Figure, FigureRule } from "../appointments/_lib/scheduling-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The casualty board (§5.3). Today's arrivals, ordered by acuity before arrival
 * time — red before amber before green, whoever walked in first. That ordering
 * is the entire point of the board: the queue a triage nurse works is not the
 * queue the door produced.
 *
 * A red case that is still waiting is the one thing on this screen that must
 * never be missed, so it is marked four ways at once — the banner above the
 * board, the row's own ground, a solid rail down its left edge, and the waiting
 * time set in the critical tone. No motion is used to say it; a board that
 * blinks is a board people learn to ignore.
 */

/** Anything before the consulting room has called the patient in. */
const IN_CONSULTATION: EncounterStatus = "in_consultation";
const CONSULTING_STAGE = ENCOUNTER_STATUS_ORDER.indexOf(IN_CONSULTATION);

function isWaiting(status: string): boolean {
  const i = ENCOUNTER_STATUS_ORDER.indexOf(status as EncounterStatus);
  return i !== -1 && i < CONSULTING_STAGE;
}

const RAIL_TONE: Record<string, string> = {
  critical: "bg-critical",
  warn: "bg-warn",
  ok: "bg-ok",
};

export default async function CasualtyPage({
  searchParams,
}: {
  searchParams: Promise<{ arrived?: string }>;
}) {
  await requirePageAccess();
  await ensureSeeded();
  const { arrived } = await searchParams;
  const justArrivedId = Number(arrived);

  const now = new Date();
  const { start, end } = dayBounds(now);

  const rows = await db
      .select({
        id: triage.id,
        level: triage.level,
        complaint: triage.complaint,
        arrivalMode: triage.arrivalMode,
        arrivedAt: triage.arrivedAt,
        encounterId: triage.encounterId,
        encounterStatus: encounter.status,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(triage)
      .innerJoin(encounter, eq(triage.encounterId, encounter.id))
      .innerJoin(patient, eq(encounter.patientId, patient.id))
      .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
      .where(and(gte(triage.arrivedAt, start), lt(triage.arrivedAt, end)));

  // Acuity first, arrival time second. The whole board hangs off this line.
  const board = rows
    .map((r) => ({
      ...r,
      waiting: isWaiting(r.encounterStatus),
      minutes: minutesSince(r.arrivedAt, now),
    }))
    .sort(
      (a, b) =>
        acuityRank(a.level) - acuityRank(b.level) ||
        a.arrivedAt.getTime() - b.arrivedAt.getTime()
    );

  const counts = new Map<string, number>();
  for (const r of board) counts.set(r.level, (counts.get(r.level) ?? 0) + 1);

  const waiting = board.filter((r) => r.waiting);
  const redWaiting = waiting.filter((r) => r.level === "red");
  const longestRed = redWaiting.reduce((m, r) => Math.max(m, r.minutes), 0);

  const registerAction = (
    <Link href="/emergency/new" className={buttonVariants({ size: "md" })}>
      <Siren size={14} strokeWidth={2} />
      Register Arrival
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Casualty"
        subtitle={`Emergency department · ${fmtDate(now)} · ${board.length} arrivals today`}
        actions={registerAction}
      />

      {redWaiting.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-md border-2 border-critical bg-critical-soft px-3 py-2.5">
          <span className="flex items-center gap-2 text-[13px] font-semibold text-critical">
            <TriangleAlert size={16} strokeWidth={2.5} className="shrink-0" />
            {redWaiting.length === 1
              ? "1 red case waiting"
              : `${redWaiting.length} red cases waiting`}{" "}
            · longest {waitLabel(longestRed)} since arrival
          </span>
          <span className="text-[11.5px] text-critical">
            Immediate acuity: take through to resuscitation before any amber or green case.
          </span>
        </div>
      )}

      <StatStrip className="gap-x-6 py-2.5">
        <Figure label="Arrivals Today" value={board.length} />
        <FigureRule />
        {TRIAGE_LEVELS.map((l) => (
          <Figure
            key={l.value}
            label={l.label}
            value={counts.get(l.value) ?? 0}
            tone={(counts.get(l.value) ?? 0) > 0 ? l.tone : "muted"}
          />
        ))}
        <FigureRule />
        <Figure
          label="Awaiting Doctor"
          value={waiting.length}
          tone={waiting.length > 0 ? "warn" : "muted"}
        />
        <span className="ml-auto text-right text-[10.5px] leading-tight text-ink-3">
          Sorted by acuity,
          <br />
          then time of arrival
        </span>
      </StatStrip>

      <Panel
        bodyClassName="p-0"
        title="Today's Arrivals"
        actions={
          board.length > 0 ? (
            <span className="tnum text-[11px] text-ink-3">
              {waiting.length} still to be seen · {board.length - waiting.length} with a doctor
            </span>
          ) : undefined
        }
      >
        {board.length === 0 ? (
          <EmptyState
            icon={<Siren size={26} strokeWidth={1.5} />}
            title="No casualty arrivals today"
            message="Nobody has come through the emergency door since midnight. Register a walk-in or an ambulance arrival and it opens an OPD encounter the same moment it is triaged."
            action={registerAction}
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH className="w-[124px]">Acuity</TH>
                <TH className="w-[120px] whitespace-nowrap">Since Arrival</TH>
                <TH className="w-[212px]">Patient</TH>
                <TH className="w-[74px] whitespace-nowrap">Age / Sex</TH>
                <TH>Presenting Complaint</TH>
                <TH className="w-[104px]">Arrival</TH>
                <TH className="w-[150px]">Consultant</TH>
                <TH className="w-[134px]">Stage</TH>
              </tr>
            </THead>
            <TBody>
              {board.map((r) => {
                const meta = acuityMeta(r.level);
                const critical = r.level === "red" && r.waiting;
                return (
                  <TR
                    key={r.id}
                    clickable
                    className={cn(
                      "relative",
                      critical && "bg-critical-soft hover:bg-critical-soft",
                      r.id === justArrivedId && "outline outline-2 -outline-offset-2 outline-accent"
                    )}
                  >
                    <TD className="relative">
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-0 left-0 w-[3px]",
                          RAIL_TONE[meta.tone] ?? "bg-ink-3"
                        )}
                      />
                      <Badge tone={meta.tone} dot>
                        {meta.label.split(": ")[0]}
                        {critical && " · now"}
                      </Badge>
                    </TD>
                    <TD
                      className={cn(
                        "tnum font-semibold",
                        critical ? "text-[14px] text-critical" : "text-[13px]",
                        !critical && (r.waiting ? "text-ink" : "text-ink-3")
                      )}
                    >
                      {waitLabel(r.minutes)}
                    </TD>
                    <TD className="whitespace-nowrap">
                      <Link
                        href={`/patients/${r.patientId}`}
                        className={cn(
                          "block font-semibold leading-tight tracking-[-0.005em] after:absolute after:inset-0 hover:text-accent",
                          critical ? "text-critical" : "text-ink"
                        )}
                      >
                        {r.patientName}
                      </Link>
                      <span className="tnum block text-[11px] leading-tight text-ink-3">
                        {r.uhid}
                      </span>
                    </TD>
                    <TD className="tnum text-ink-2">{ageSex(r.age, r.sex)}</TD>
                    <TD className="max-w-0 truncate text-ink-2" title={r.complaint}>
                      {r.complaint}
                    </TD>
                    <TD className="text-[12px] text-ink-2">
                      <span className="block leading-tight">{r.arrivalMode ?? "Walk-in"}</span>
                      <span className="tnum block text-[11px] leading-tight text-ink-3">
                        {fmtTime(r.arrivedAt)}
                      </span>
                    </TD>
                    <TD className="truncate text-ink-2">{r.consultantName}</TD>
                    <TD>
                      <StatusBadge status={r.encounterStatus} />
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
