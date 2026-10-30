import Link from "next/link";
import { BedDouble, CalendarClock, CheckCircle2, Gauge, Hourglass, LayoutGrid, Timer } from "lucide-react";
import { eq, inArray } from "drizzle-orm";
import { clinicalNote, consultant, db, encounter, patient } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { inr } from "@/lib/money";
import { fmtElapsed } from "@/lib/utils";
import { DateTimeUnits } from "@/components/nowrap-units";
import { buttonVariants } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { PatientCell } from "@/components/patient-cell";
import { boardTotals, loadBedBoard } from "../beds/board-data";
import { countPending, OccupancyMeter, SummaryFigure } from "../beds/board-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ADVISED: EncounterStatus = "admission_advised";
const S = STACK_660;

/**
 * How long a request has been sitting in the queue, in the one duration format
 * (D12, UI-08: "45 min", "3 h 40 m", "2 d 4 h"; it was "3h 40m" / "2d 04h").
 */
function elapsed(from: Date, now: Date): string {
  return fmtElapsed((now.getTime() - from.getTime()) / 60_000);
}

/**
 * The front desk's admission worklist: every visit a consultant has advised
 * admission for, longest waiting first, with the beds that can take them.
 *
 * Laid out as the released worklists are (#20-#22, the OPD Queue): the figures
 * that decide whether the queue can be cleared now on the shared figure card,
 * then the queue itself with one identity cell per row (PatientCell, UI-06), so
 * the consultant, the wait, the status and Admit stay in view at 1024px, then
 * where there is room, ward by ward, on the same meter as the Bed Board.
 *
 * Test hooks: the subtitle's "N awaiting bed allocation" (dashboard.spec), one
 * table row per request with the status word and an "Admit" link to
 * /admissions/<id>/admit, and the ward meters' "N of M beds occupied".
 */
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
            <LayoutGrid size={14} strokeWidth={2} aria-hidden />
            Bed Board
          </Link>
        }
      />

      {/* ── Summary ─────────────────────────────────────────────────────────
          The four figures that decide whether this queue can be cleared right
          now: how many are waiting and for how long, and how much of the
          hospital is free. The shared figure card (the OPD Queue's look, #22):
          two cells a row on a phone, four from a 560px card up; the
          separators are the card's hairline showing through a 1px gap. */}
      <section aria-label="Admission summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[560px]:grid-cols-4">
            <SummaryFigure
              label="Awaiting Bed"
              icon={Hourglass}
              value={queue.length}
              tone={queue.length > 0 ? "warn" : "quiet"}
            />
            <SummaryFigure
              label="Longest Wait"
              icon={Timer}
              value={queue.length === 0 ? "–" : elapsed(queue[0].advisedAt, now)}
              tone="quiet"
            />
            <SummaryFigure label="Beds Vacant" icon={CheckCircle2} value={totals.vacant} />
            <SummaryFigure
              label="Occupancy"
              icon={Gauge}
              value={totals.percent}
              unit="%"
              tone={totals.percent >= 90 ? "critical" : "default"}
            >
              <OccupancyMeter
                occupied={totals.occupied}
                pending={pendingTotal}
                total={totals.total}
                className="mt-[10px] w-full max-w-[220px]"
              />
            </SummaryFigure>
          </ul>
        </Card>
      </section>

      <div className="space-y-stack">
        <Panel
          title="Awaiting Bed Allocation"
          note={queue.length > 0 ? "longest waiting first" : undefined}
          bodyClassName="p-0"
        >
          {queue.length === 0 ? (
            <EmptyState
              icon={<BedDouble strokeWidth={1.5} />}
              title="No admission requests"
              message="A patient appears here the moment a consultant advises admission from the consultation screen. Front desk then allocates a bed and collects the advance."
              action={
                <Link href="/opd" className={buttonVariants({ variant: "primary", size: "md" })}>
                  Open OPD Queue
                </Link>
              }
            />
          ) : (
            // A table from 660px of card (a tablet, and the 1024 window with the labelled rail kept open); below
            // that each request is a stacked record (STACK_660), so the wait, the
            // status and Admit never go behind a sideways scroll on a phone.
            <div className="@container">
              <Table aria-label="Admission requests" role="table" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader">Patient</TH>
                    <TH role="columnheader">Consultant</TH>
                    <TH role="columnheader">Advised</TH>
                    <TH role="columnheader" numeric>
                      Waiting
                    </TH>
                    <TH role="columnheader">Status</TH>
                    <TH role="columnheader" className="text-right">
                      Action
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {queue.map((r) => (
                    <TR key={r.encounterId} role="row" className={S.row}>
                      <td role="cell" className={stackCell(S, { full: true }, "@min-[660px]:py-[10px]")}>
                        {/* One identity cell (UI-06): the name opens the record; the
                            UHID, age / sex and the advising department under it. */}
                        <PatientCell
                          name={r.patientName}
                          href={`/patients/${r.patientId}`}
                          uhid={r.uhid}
                          age={r.age}
                          sex={r.sex}
                          department={r.department}
                        />
                      </td>
                      <td role="cell" data-label="Consultant" className={stackCell(S, { label: true }, "text-ink-2")}>
                        {r.consultantName}
                      </td>
                      <td
                        role="cell"
                        data-label="Advised"
                        className={stackCell(S, { label: true }, "text-label tnum text-ink-2")}
                      >
                        <DateTimeUnits at={r.advisedAt} />
                      </td>
                      <td
                        role="cell"
                        data-label="Waiting"
                        className={stackCell(S, { label: true }, "tnum font-semibold @min-[660px]:whitespace-nowrap @min-[660px]:text-right")}
                      >
                        {elapsed(r.advisedAt, now)}
                      </td>
                      <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                        <span className="flex flex-wrap items-center gap-[6px]">
                          <StatusBadge status={r.status} />
                          {heldBed.has(r.encounterId) && (
                            <Badge tone="done" icon={<CalendarClock strokeWidth={2.25} />}>
                              Bed {heldBed.get(r.encounterId)} reserved
                            </Badge>
                          )}
                        </span>
                      </td>
                      {/* Stacked, Admit is the record's last row (never a fact's column, where it read as part
                          of Advised), full width on a phone as on the queue lists. */}
                      <td role="cell" className={stackCell(S, { end: true }, "@min-[480px]:col-span-3")}>
                        <Link
                          href={`/admissions/${r.encounterId}/admit`}
                          className={buttonVariants({
                            variant: "primary",
                            size: "sm",
                            className: "w-full @min-[480px]:w-auto",
                          })}
                        >
                          Admit
                        </Link>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>

        {/* What the clerk needs before opening a request: where there is room,
            and what that room costs. Same board read, same meter as /beds. One
            ward a row on a phone, two from a 480px card (two by two for four
            wards on a tablet) and up to four from 680px, each growing to fill
            its row, so no ward is left alone beside a gap. */}
        <Panel
          title="Where There Is Room"
          note={
            <span className="tnum">
              {totals.vacant} of {totals.total} vacant
            </span>
          }
          bodyClassName="p-0"
        >
          <ul className="@container flex flex-wrap gap-px bg-line">
            {board.map((w) => (
              <li
                key={w.id}
                className="flex min-w-0 flex-1 basis-full flex-col bg-surface px-gutter-sm py-[14px] sm:px-[18px] @min-[480px]:basis-[40%] @min-[680px]:basis-[20%]"
              >
                {/* The rate drops under the name when the cell is narrow; neither is cut. The meter and the
                    count sit at the foot of the cell (mt-auto), so they line up across a row whether or not a
                    ward's rate wrapped under its name. */}
                <span className="mb-[10px] flex flex-wrap items-baseline justify-between gap-x-[10px] gap-y-[2px]">
                  <span className="min-w-0 break-words text-body font-semibold text-ink">{w.name}</span>
                  <span className="shrink-0 text-label tnum text-ink-3">{inr(w.dailyRate)}/day</span>
                </span>
                <OccupancyMeter
                  occupied={w.occupied}
                  pending={countPending(w.beds)}
                  total={w.total}
                  className="mt-auto w-full"
                />
                <span className="mt-[8px] flex items-baseline gap-[6px]">
                  {/* A full ward is the one thing on this list that changes
                      what the clerk can do next. */}
                  <FigureValue
                    value={`${w.vacant} of ${w.total}`}
                    size="xs"
                    tone={w.vacant === 0 ? "critical" : "default"}
                  />
                  <span className="microlabel">vacant</span>
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}
