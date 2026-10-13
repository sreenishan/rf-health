import Link from "next/link";
import { BedDouble } from "lucide-react";
import { eq, inArray } from "drizzle-orm";
import { clinicalNote, consultant, db, encounter, patient } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { inr } from "@/lib/money";
import { ageSex, cn, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { boardTotals, loadBedBoard } from "../beds/board-data";
import { countPending, Figure, FigureRule, OccupancyMeter } from "../beds/board-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ADVISED: EncounterStatus = "admission_advised";

/** "3h 40m" / "2d 04h" — how long a request has been sitting in the queue. */
function elapsed(from: Date, now: Date): string {
  const mins = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ${String(mins % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${String(h % 24).padStart(2, "0")}h`;
}

export default async function AdmissionsPage() {
  await requirePageAccess();
  const rows = await db
      .select({
        encounterId: encounter.id,
        status: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        endedAt: encounter.endedAt,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.status, ADVISED));

  // Admission is advised at the moment the consultant signs the note, so the
  // latest note on the encounter is the truthful "advised at" time. Encounters
  // that somehow carry no note fall back to their own timestamps.
  const advisedAt = new Map<number, Date>();
  if (rows.length > 0) {
    const notes = await db
          .select({ encounterId: clinicalNote.encounterId, createdAt: clinicalNote.createdAt })
          .from(clinicalNote)
          .where(
            inArray(
              clinicalNote.encounterId,
              rows.map((r) => r.encounterId)
            )
          );
    for (const n of notes) {
      const seen = advisedAt.get(n.encounterId);
      if (!seen || n.createdAt > seen) advisedAt.set(n.encounterId, n.createdAt);
    }
  }

  // Longest-waiting request sits at the top of the queue.
  const queue = rows
    .map((r) => ({ ...r, advisedAt: advisedAt.get(r.encounterId) ?? r.endedAt ?? r.startedAt }))
    .sort((a, b) => a.advisedAt.getTime() - b.advisedAt.getTime());

  const board = await loadBedBoard();
  const totals = boardTotals(board);
  // Beds already held for a request, so the desk sees which are ready to admit.
  const heldBed = new Map<number, string>();
  for (const w of board) for (const b of w.beds) if (b.reservedFor) heldBed.set(b.reservedFor.encounterId, b.bedNumber);
  const pendingTotal = board.reduce((n, w) => n + countPending(w.beds), 0);
  const now = new Date();

  return (
    <>
      <PageHeader
        title="Admission Requests"
        subtitle={
          queue.length === 0
            ? `No requests pending · ${totals.vacant} of ${totals.total} beds vacant`
            : `${queue.length} awaiting bed allocation · ${totals.vacant} of ${totals.total} beds vacant`
        }
        actions={
          <Link href="/beds" className={buttonVariants({ variant: "secondary", size: "md" })}>
            Bed Board
          </Link>
        }
      />

      {/* The two figures that decide whether this queue can be cleared right
          now: how many are waiting, and how much of the hospital is free. */}
      <StatStrip className="gap-x-6 py-2.5">
        <Figure
          label="Awaiting Bed"
          value={queue.length}
          tone={queue.length > 0 ? "warn" : "muted"}
        />
        <FigureRule />
        <Figure
          label="Longest Wait"
          value={queue.length === 0 ? "–" : elapsed(queue[0].advisedAt, now)}
          tone="muted"
        />
        <FigureRule />
        <Figure label="Beds Vacant" value={totals.vacant} />
        <FigureRule />
        <Figure
          label="Occupancy"
          value={totals.percent}
          unit="%"
          tone={totals.percent >= 90 ? "critical" : "default"}
          after={
            <OccupancyMeter
              occupied={totals.occupied}
              pending={pendingTotal}
              total={totals.total}
              className="w-[132px]"
            />
          }
        />
      </StatStrip>

      <div className="space-y-4">
        <Panel bodyClassName="p-0">
          {queue.length === 0 ? (
            <EmptyState
              icon={<BedDouble size={28} strokeWidth={1.5} />}
              title="No admission requests"
              message="A patient appears here the moment a consultant advises admission from the consultation screen. Front desk then allocates a bed and collects the advance."
              action={
                <Link href="/opd" className={buttonVariants({ variant: "primary", size: "md" })}>
                  Open OPD Queue
                </Link>
              }
            />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Patient</TH>
                  <TH>Age / Sex</TH>
                  <TH>Department</TH>
                  <TH>Consultant</TH>
                  <TH>Advised</TH>
                  <TH numeric>Waiting</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Action</TH>
                </TR>
              </THead>
              <TBody>
                {queue.map((r) => (
                  <TR key={r.encounterId}>
                    <TD>
                      <Link
                        href={`/patients/${r.patientId}`}
                        className="font-medium text-ink hover:text-accent hover:underline"
                      >
                        {r.patientName}
                      </Link>
                      <span className="block font-mono text-[11.5px] tnum text-ink-3">{r.uhid}</span>
                    </TD>
                    <TD className="tnum whitespace-nowrap">{ageSex(r.age, r.sex)}</TD>
                    <TD>{r.department}</TD>
                    <TD>{r.consultantName}</TD>
                    <TD className="tnum whitespace-nowrap text-ink-2">
                      {fmtDateTime(r.advisedAt)}
                    </TD>
                    <TD numeric className="whitespace-nowrap font-medium">
                      {elapsed(r.advisedAt, now)}
                    </TD>
                    <TD>
                      <span className="flex flex-wrap items-center gap-[6px]">
                        <StatusBadge status={r.status} />
                        {heldBed.has(r.encounterId) && (
                          <Badge tone="done">Bed {heldBed.get(r.encounterId)} reserved</Badge>
                        )}
                      </span>
                    </TD>
                    <TD className="text-right">
                      <Link
                        href={`/admissions/${r.encounterId}/admit`}
                        className={buttonVariants({ variant: "primary", size: "sm" })}
                      >
                        Admit
                      </Link>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Panel>

        {/* What the clerk needs before opening a request: where there is room,
            and what that room costs. Same board read, same meter as /beds. */}
        <Panel
          title="Where There Is Room"
          actions={
            <span className="microlabel">
              {totals.vacant} of {totals.total} vacant
            </span>
          }
          bodyClassName="p-0"
        >
          <ul className="grid grid-cols-2 lg:grid-cols-4">
            {board.map((w) => (
              <li
                key={w.id}
                className="flex items-center gap-3 border-b border-line px-[20px] py-2.5 lg:border-b-0 lg:border-r lg:last:border-r-0"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium leading-tight text-ink">
                    {w.name}
                  </span>
                  <span className="tnum mt-0.5 block text-[11px] leading-tight text-ink-3">
                    {inr(w.dailyRate)}/day
                  </span>
                </span>
                <OccupancyMeter
                  occupied={w.occupied}
                  pending={countPending(w.beds)}
                  total={w.total}
                  className="w-[56px]"
                />
                <span className="w-[62px] shrink-0 text-right">
                  <span
                    className={cn(
                      "tnum block text-[13px] font-semibold leading-tight",
                      // A full ward is the one thing on this list that changes
                      // what the clerk can do next.
                      w.vacant === 0 ? "text-critical" : "text-ink"
                    )}
                  >
                    {w.vacant} of {w.total}
                  </span>
                  <span className="microlabel block leading-tight">vacant</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
