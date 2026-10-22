import Link from "next/link";
import { BedDouble, CalendarClock, CheckCircle2, Gauge, Hourglass, LayoutGrid, Timer, type LucideIcon } from "lucide-react";
import { eq, inArray } from "drizzle-orm";
import { clinicalNote, consultant, db, encounter, patient } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { inr } from "@/lib/money";
import { fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { PatientCell } from "@/components/patient-cell";
import { boardTotals, loadBedBoard } from "../beds/board-data";
import { countPending, OccupancyMeter } from "../beds/board-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const ADVISED: EncounterStatus = "admission_advised";

/** "3h 40m" / "2d 04h": how long a request has been sitting in the queue. */
function elapsed(from: Date, now: Date): string {
  const mins = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ${String(mins % 60).padStart(2, "0")}m`;
  return `${Math.floor(h / 24)}d ${String(h % 24).padStart(2, "0")}h`;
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
            <SummaryCell
              label="Awaiting Bed"
              icon={Hourglass}
              value={queue.length}
              tone={queue.length > 0 ? "warn" : "quiet"}
            />
            <SummaryCell
              label="Longest Wait"
              icon={Timer}
              value={queue.length === 0 ? "–" : elapsed(queue[0].advisedAt, now)}
              tone="quiet"
            />
            <SummaryCell label="Beds Vacant" icon={CheckCircle2} value={totals.vacant} />
            <SummaryCell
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
            </SummaryCell>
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
            <Table aria-label="Admission requests">
              <THead>
                <tr>
                  <TH>Patient</TH>
                  <TH>Consultant</TH>
                  <TH>Advised</TH>
                  <TH numeric>Waiting</TH>
                  <TH>Status</TH>
                  <TH className="text-right">Action</TH>
                </tr>
              </THead>
              <TBody>
                {queue.map((r) => (
                  <TR key={r.encounterId}>
                    <TD className="py-[10px]">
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
                    </TD>
                    <TD className="text-ink-2">{r.consultantName}</TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDateTime(r.advisedAt)}</TD>
                    <TD numeric className="whitespace-nowrap font-semibold">
                      {elapsed(r.advisedAt, now)}
                    </TD>
                    <TD>
                      <span className="flex flex-wrap items-center gap-[6px]">
                        <StatusBadge status={r.status} />
                        {heldBed.has(r.encounterId) && (
                          <Badge tone="done" icon={<CalendarClock strokeWidth={2.25} />}>
                            Bed {heldBed.get(r.encounterId)} reserved
                          </Badge>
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
            and what that room costs. Same board read, same meter as /beds. Each
            ward grows to fill its row, so a wrapped row never leaves a gap. */}
        <Panel
          title="Where There Is Room"
          note={
            <span className="tnum">
              {totals.vacant} of {totals.total} vacant
            </span>
          }
          bodyClassName="p-0"
        >
          <ul className="flex flex-wrap gap-px bg-line">
            {board.map((w) => (
              <li
                key={w.id}
                className="flex min-w-0 flex-1 basis-[220px] flex-col bg-surface px-gutter-sm py-[14px] sm:px-[18px]"
              >
                <span className="flex items-baseline justify-between gap-[10px]">
                  <span className="min-w-0 truncate text-body font-semibold text-ink">{w.name}</span>
                  <span className="shrink-0 text-label tnum text-ink-3">{inr(w.dailyRate)}/day</span>
                </span>
                <OccupancyMeter
                  occupied={w.occupied}
                  pending={countPending(w.beds)}
                  total={w.total}
                  className="mt-[10px] w-full"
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

/**
 * One cell of the summary card: the micro-label, the number on the shared
 * figure scale (FigureValue, 28px) and anything under it (the meter). The icon
 * is decorative; it takes the figure's tone only where the figure has one.
 */
function SummaryCell({
  label,
  icon: Icon,
  value,
  unit,
  tone = "default",
  children,
}: {
  label: string;
  icon: LucideIcon;
  value: React.ReactNode;
  unit?: string;
  tone?: FigureTone;
  children?: React.ReactNode;
}) {
  const iconTone: Partial<Record<FigureTone, string>> = {
    ok: "text-ok",
    warn: "text-warn",
    critical: "text-critical",
  };
  return (
    <StatCell label={label} icon={<Icon strokeWidth={2} />} iconClassName={iconTone[tone]}>
      <FigureValue value={value} unit={unit} tone={tone} className="mt-[6px]" />
      {children}
    </StatCell>
  );
}
