import Link from "next/link";
import {
  Activity,
  CalendarDays,
  CheckCircle2,
  Eye,
  HeartPulse,
  RotateCcw,
  Stethoscope,
  UserRoundCheck,
} from "lucide-react";
import { and, asc, eq, gte, inArray, isNotNull, lt, or } from "drizzle-orm";
import { db, consultant, encounter, patient, triage, vitals, type Vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { PageHeader } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FigureValue, StatCell, type FigureTone } from "@/components/ui/stat";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { PatientCell } from "@/components/patient-cell";
import { AcuityBadge } from "@/components/acuity-badge";
import { CELL, LABELLED, ROW, TABLE_MODE, TH } from "@/components/queue-table-classes";
import { acuityMeta } from "@/app/(app)/appointments/_lib/scheduling";
import {
  STILL_TO_BE_SEEN,
  acuityFirst,
  acuityLabel,
  cueTime,
  fromEarlierDay,
  onOpdQueue,
  onePerVisit,
} from "@/lib/casualty";
import { VitalsInline } from "../doctor/_lib/vitals";
import { requirePageAccess } from "@/lib/auth";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { canRecordOpdVitals } from "@/lib/void-reopen";
import { vitalsOverdue } from "@/lib/vitals-due";
import { canAct } from "@/lib/action-roles";
import { recordedOnVisits } from "@/lib/visit-records";
import { CloseVisitControl } from "@/components/visit-closure";

export const dynamic = "force-dynamic";

/** Typed status key — never a loose literal in a screen. */
const WAITING: EncounterStatus = "waiting";

/** Badges on a queue row share one height so the Patient and Status columns line up (the OPD Queue's, #22). */
const PILL = "h-[22px] px-[8px] py-0 leading-none";

/**
 * A row action: full width in its column, one line, a visible keyboard focus
 * ring and a pressed state that respects reduced motion (the OPD Queue's).
 */
const ACTION = cn(
  "w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold",
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
  "active:translate-y-px motion-reduce:active:translate-y-0"
);

/** The figure tone of a triage level for "Next to triage"; the pill under it says the level in words. */
const LEVEL_FIGURE_TONE: Record<string, FigureTone> = { red: "critical", amber: "warn" };

/**
 * §5.4 — the nurse's OPD queue. Everything booked for today, in the order it was
 * booked. A row is actionable exactly while it is `waiting`; once vitals are on
 * file the cell shows the reading instead of a button, so there is never a
 * control on this screen that does nothing.
 *
 * Casualty patients carry their triage acuity: red, then amber, cases still to
 * be seen head the queue and "Next to triage" (HMIS-004). Casualty arrivals
 * from an earlier day stay until the doctor has seen them (HMIS-005).
 *
 * A visit opened in error, or one whose patient left without being seen, is
 * closed from its row ("Close visit") and leaves the queue.
 *
 * The look is the OPD Queue's (#22): the day and its counts under the title,
 * the figures as one card of cells (StatCell, FigureValue), and the queue as
 * one table that becomes compact patient rows on narrow cards
 * (@/components/queue-table-classes). Presentation only: the rows, their
 * order, the counts and every action are read and decided as before.
 *
 * Test hooks to keep: one `table tbody tr` (role row) per visit holding the
 * UHID and status words; the triage `[data-acuity]` inside the row; each
 * figure's `.microlabel` (exactly its label) whose parent holds the value and
 * the note; the Record Vitals, Repeat Reading and View Vitals links to
 * /nurse/vitals/<id>; `[data-close-visit]` inside the row. The patient name
 * is the row's first link: Record Vitals for a waiting visit the nurse can
 * take (D-36), with the UHID linking to the record; the record otherwise.
 */
export default async function NurseQueuePage() {
  const user = await requirePageAccess();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const read = await db
      .select({
        encounterId: encounter.id,
        status: encounter.status,
        endedAt: encounter.endedAt,
        department: encounter.department,
        startedAt: encounter.startedAt,
        patientId: patient.id,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
        level: triage.level,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .leftJoin(triage, eq(triage.encounterId, encounter.id))
      .where(
        and(
          eq(encounter.type, "opd"),
          or(
            and(gte(encounter.startedAt, dayStart), lt(encounter.startedAt, dayEnd)),
            and(
              isNotNull(triage.id),
              lt(encounter.startedAt, dayStart),
              inArray(encounter.status, STILL_TO_BE_SEEN)
            )
          )
        )
      )
      .orderBy(asc(encounter.startedAt));
  // Red, then amber, casualty patients still to be seen; everyone else in the
  // order they were booked.
  const rows = onePerVisit(read, (r) => r.encounterId)
    .filter((r) => onOpdQueue(r, now))
    .sort(acuityFirst((a, b) => a.startedAt.getTime() - b.startedAt.getTime()));
  const carried = rows.filter((r) => fromEarlierDay(r.startedAt, now)).length;
  const bookedToday = rows.length - carried;

  // Latest reading per encounter, so a row that has moved past triage shows what
  // was recorded rather than an action the nurse has already completed.
  const ids = rows.map((r) => r.encounterId);
  const readings = ids.length
    ? (await db
              .select()
              .from(vitals)
              .where(inArray(vitals.encounterId, ids))
              .orderBy(asc(vitals.recordedAt)))
    : [];
  const latest = new Map<number, Vitals>();
  for (const v of readings) latest.set(v.encounterId, v);

  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  // Vitals are the nurses' to record (D-09: the administrator reads them in the row).
  const recordsVitals = canAct(user.role, "recordOpdVitals");
  const recordedOn = closes ? await recordedOnVisits(ids) : new Map();
  const offeredFor = (r: (typeof rows)[number]) =>
    closes
      ? closuresOffered(user.role, { type: "opd", status: r.status, recorded: recordedOn.get(r.encounterId) ?? [] })
      : [];

  const waiting = rows.filter((r) => r.status === WAITING).length;
  const recorded = rows.filter((r) => latest.has(r.encounterId)).length;
  const seen = rows.filter(
    (r) =>
      ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) >=
      ENCOUNTER_STATUS_ORDER.indexOf("consulted")
  ).length;
  const nextUp = rows.find((r) => r.status === WAITING);

  // The same words the heading always carried, one fact per item.
  const facts = [
    `${bookedToday} booked today`,
    ...(carried === 0
      ? []
      : [
          carried === 1
            ? "1 casualty arrival from an earlier day"
            : `${carried} casualty arrivals from earlier days`,
        ]),
  ];
  const nextTone: FigureTone = nextUp?.level ? (LEVEL_FIGURE_TONE[nextUp.level] ?? "default") : "default";
  const nextCritical = nextUp?.level === "red";

  return (
    <>
      <PageHeader
        title="OPD Queue"
        subtitle={
          // The date first, each fact after it on one muted line that wraps on a phone (the OPD Queue's heading).
          <ul className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
            <li className="inline-flex min-w-0 items-center gap-[6px] font-medium text-ink-2">
              <CalendarDays size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
              <span className="tnum">{fmtDate(dayStart)}</span>
            </li>
            {facts.map((fact) => (
              <li key={fact} className="inline-flex min-w-0 items-center gap-[10px] tnum">
                {/* A separator between items on one line only: a wrapped line never starts with one. */}
                <span aria-hidden className="hidden text-line-2 sm:inline">
                  ·
                </span>
                <span className="min-w-0">{fact}</span>
              </li>
            ))}
          </ul>
        }
      />

      {rows.length > 0 && (
        // The queue's figures as one card of cells with hairline separators (the
        // card's line showing through a 1px grid gap): two columns on a phone,
        // four counts in a row from 560px with Next to triage under them, one
        // row from 960px. Every number is counted above, as before.
        <section aria-label="Queue summary" className="@container mb-[20px]">
          <Card as="div">
            <ul
              className={cn(
                "grid grid-cols-2 gap-px bg-line @min-[560px]:grid-cols-4",
                nextUp && "@min-[960px]:grid-cols-[repeat(4,minmax(0,1fr))_minmax(0,1.6fr)]"
              )}
            >
              <StatCell
                label="Awaiting vitals"
                icon={<HeartPulse strokeWidth={2} />}
                iconClassName={waiting > 0 ? "text-warn" : "text-ok"}
              >
                <FigureValue value={waiting} tone={waiting > 0 ? "warn" : "ok"} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">{waiting > 0 ? "to be triaged" : "queue is clear"}</span>
              </StatCell>
              <StatCell label="Vitals recorded" icon={<Activity strokeWidth={2} />}>
                <FigureValue value={recorded} className="mt-[6px]" />
                <span className="mt-[2px] text-label text-ink-3">readings on file</span>
              </StatCell>
              <StatCell
                label="Seen by doctor"
                icon={<CheckCircle2 strokeWidth={2} />}
                iconClassName={seen > 0 ? "text-ok" : undefined}
              >
                <FigureValue value={seen} tone={seen > 0 ? "ok" : "default"} className="mt-[6px]" />
              </StatCell>
              <StatCell label="Booked today" icon={<CalendarDays strokeWidth={2} />}>
                <FigureValue value={bookedToday} className="mt-[6px]" />
              </StatCell>
              {nextUp && (
                <StatCell
                  label="Next to triage"
                  icon={<UserRoundCheck strokeWidth={2} />}
                  iconClassName={nextCritical ? "text-critical" : undefined}
                  className={cn(
                    "col-span-2 @min-[560px]:col-span-4 @min-[960px]:col-span-1",
                    // A restrained accent, only for a red case: a thin red rule on the
                    // cell's left edge and a faint tint. The pill says it in words.
                    nextCritical && "bg-critical-soft/60 shadow-[inset_3px_0_0_var(--color-critical)]"
                  )}
                >
                  <span className="mt-[6px] flex min-w-0 flex-wrap items-baseline gap-x-[10px] gap-y-[2px]">
                    <FigureValue value={cueTime(nextUp.startedAt, now)} size="md" tone={nextTone} />
                    <span className="min-w-0 truncate text-body font-semibold text-ink" title={nextUp.name}>
                      {nextUp.name}
                    </span>
                  </span>
                  <span className="mt-[4px] flex min-w-0 flex-wrap items-center gap-[6px] text-label text-ink-3">
                    {nextUp.level !== null ? (
                      <StatusPill tone={acuityMeta(nextUp.level).tone}>{acuityLabel(nextUp.level)}</StatusPill>
                    ) : (
                      <span className="min-w-0 truncate">{nextUp.department}</span>
                    )}
                  </span>
                </StatCell>
              )}
            </ul>
          </Card>
        </section>
      )}

      {rows.length === 0 ? (
        <Card>
          <EmptyState
            variant="compact"
            className="py-[24px]"
            icon={<Stethoscope strokeWidth={1.75} />}
            title="No OPD bookings today"
            message="Nothing has been booked at the front desk yet. Ward rounds carry on in the meantime. The inpatient list is where the admitted patients are."
            action={
              <Link href="/nurse/inpatients" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Go to Ward Patients
              </Link>
            }
          />
        </Card>
      ) : (
        // One table at every width (./queue-table-classes): a real table with a
        // header pinned under the app header once the card is wide enough for
        // the eight columns, the same rows as compact patient rows (name,
        // priority and status first, the action always in reach) when it is not.
        <Card className="@container">
          <table
            role="table"
            aria-label="OPD queue"
            className={cn("block w-full border-separate border-spacing-0 text-body", TABLE_MODE.table)}
          >
            <thead role="rowgroup" className={cn("hidden", TABLE_MODE.thead)}>
              <tr role="row">
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Booked
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Patient
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Age/Sex
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Department
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Consultant
                </th>
                <th role="columnheader" scope="col" className={TH}>
                  Vitals
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  Status
                </th>
                <th role="columnheader" scope="col" className={cn(TH, "w-[1%]")}>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody role="rowgroup" className={cn("block divide-y divide-line", TABLE_MODE.tbody)}>
              {rows.map((r) => {
                const reading = latest.get(r.encounterId);
                // A repeat set is worth taking right up until the doctor has
                // finished; after that the visit is closed and the cell is bare
                // rather than carrying a control that would do nothing useful.
                const stillInClinic =
                  ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) <
                  ENCOUNTER_STATUS_ORDER.indexOf("consulted");
                // Never on a visit that has ended (billed, or its bill voided:
                // reopened for billing only, D-06); recordOpdVitals refuses it too.
                // Nor to a role that records none (the administrator, D-09).
                const takesVitals = recordsVitals && canRecordOpdVitals(r);
                // D-44 (the existing 8-hour rule): the last reading of a visit
                // still in clinic is more than 8 hours old, so a repeat is due.
                const overdue =
                  reading !== undefined &&
                  stillInClinic &&
                  canRecordOpdVitals(r) &&
                  vitalsOverdue(reading.recordedAt, now);
                const offered = offeredFor(r);
                // D-36 (owner decision A, CD-2): the nurse who takes the vitals
                // opens a waiting patient's Record Vitals by the name, as the
                // row's own button does; the UHID then opens the record (UI-06).
                // Any other row, and a role that records none (D-09), keeps the
                // name on the record.
                const nameToVitals = takesVitals && r.status === WAITING;
                // Nothing to offer on this row (a seen visit, no closure): the
                // compact layouts drop the empty action cell; the table keeps it.
                const bare = recordsVitals && !(takesVitals && stillInClinic) && offered.length === 0;
                return (
                  <tr key={r.encounterId} role="row" className={ROW}>
                    {/* Booked: the time, and the date when the visit was carried from an earlier day. */}
                    <td role="cell" data-label="Booked" className={cn(CELL, LABELLED, "tnum whitespace-nowrap")}>
                      <span className="block font-medium text-ink">{fmtTime(r.startedAt)}</span>
                      {fromEarlierDay(r.startedAt, now) && (
                        <span className="mt-[2px] block text-[12px] font-medium leading-[16px] text-warn">
                          {fmtDate(r.startedAt)}
                        </span>
                      )}
                    </td>

                    {/* Patient: name, UHID (UI-06 PatientCell), then the casualty triage. */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "order-first col-span-2 pr-[136px]",
                        "@min-[640px]:col-span-3 @min-[640px]:row-start-1 @min-[640px]:pr-0"
                      )}
                    >
                      <PatientCell
                        name={r.name}
                        href={nameToVitals ? `/nurse/vitals/${r.encounterId}` : `/patients/${r.patientId}`}
                        uhid={r.uhid}
                        uhidHref={nameToVitals ? `/patients/${r.patientId}` : undefined}
                        className="text-[15px] leading-[20px] @min-[1080px]:min-w-[150px] @min-[1080px]:text-body"
                      >
                        {r.level !== null && <AcuityBadge level={r.level} className="mt-0" />}
                      </PatientCell>
                    </td>

                    <td role="cell" data-label="Age/Sex" className={cn(CELL, LABELLED, "tnum whitespace-nowrap text-ink-2")}>
                      {ageSex(r.age, r.sex)}
                    </td>

                    <td role="cell" data-label="Department" className={cn(CELL, LABELLED, "text-ink-2")}>
                      <span className="block break-words @min-[1080px]:min-w-[150px] @min-[1080px]:text-[13px] @min-[1090px]:min-w-[162px]">
                        {r.department}
                      </span>
                    </td>

                    <td role="cell" data-label="Consultant" className={cn(CELL, LABELLED, "text-ink-2")}>
                      <span className="block break-words @min-[1080px]:min-w-[144px] @min-[1080px]:text-[13px]">
                        {r.consultantName}
                      </span>
                    </td>

                    <td
                      role="cell"
                      data-label="Vitals"
                      className={cn(CELL, LABELLED, "col-span-2 @min-[640px]:col-span-4")}
                    >
                      {/* In the table a reading may wrap inside itself, so a long vitals line never widens the table past its card. */}
                      <div className="@min-[1080px]:max-w-[200px] @min-[1080px]:[&_.whitespace-nowrap]:whitespace-normal">
                        <VitalsInline v={reading} />
                        {overdue && (
                          <StatusPill tone="warn" className={cn(PILL, "mt-[6px]")}>
                            Vitals overdue
                          </StatusPill>
                        )}
                      </div>
                    </td>

                    {/* Status: top right of a compact row, its own column in the table. */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "absolute right-[16px] top-[14px] whitespace-nowrap",
                        "@min-[640px]:static @min-[640px]:col-start-4 @min-[640px]:row-start-1 @min-[640px]:justify-self-start @min-[640px]:self-start"
                      )}
                    >
                      <StatusBadge status={r.status} className={PILL} />
                    </td>

                    {/* Actions: full width on a phone, a fixed column beside the details otherwise. */}
                    <td
                      role="cell"
                      className={cn(
                        CELL,
                        "col-span-2",
                        "@min-[640px]:col-span-1 @min-[640px]:col-start-5 @min-[640px]:row-span-3 @min-[640px]:row-start-1 @min-[640px]:self-center",
                        bare && "hidden @min-[1080px]:table-cell"
                      )}
                    >
                      <div className="flex w-full min-w-0 flex-col items-stretch gap-[4px] @min-[1080px]:w-min">
                        {!recordsVitals ? (
                          // Read only (the administrator, D-09): the visit's readings.
                          <Link
                            href={`/nurse/vitals/${r.encounterId}`}
                            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), ACTION)}
                          >
                            <Eye size={14} strokeWidth={2} aria-hidden />
                            View Vitals
                          </Link>
                        ) : !takesVitals ? null : r.status === WAITING ? (
                          <Link
                            href={`/nurse/vitals/${r.encounterId}`}
                            className={cn(buttonVariants({ size: "sm" }), ACTION)}
                          >
                            <HeartPulse size={14} strokeWidth={2} aria-hidden />
                            Record Vitals
                          </Link>
                        ) : stillInClinic ? (
                          <Link
                            href={`/nurse/vitals/${r.encounterId}`}
                            className={cn(buttonVariants({ variant: "secondary", size: "sm" }), ACTION)}
                          >
                            <RotateCcw size={14} strokeWidth={2} aria-hidden />
                            Repeat Reading
                          </Link>
                        ) : null}
                        <CloseVisitControl
                          encounterId={r.encounterId}
                          offered={offered}
                          returnTo="/nurse"
                          className={cn(
                            "self-center",
                            // The trigger as a light secondary text action (the OPD Queue's):
                            // a quiet chip that tints on hover, shows a focus ring, one line.
                            "[&>summary]:h-[24px] [&>summary]:rounded-control [&>summary]:px-[8px] [&>summary]:text-[12px]",
                            "[&>summary]:transition-colors [&>summary]:motion-reduce:transition-none",
                            "[&>summary]:hover:bg-critical-soft [&>summary]:hover:text-critical",
                            "[&>summary]:focus-visible:outline-2 [&>summary]:focus-visible:outline-offset-2 [&>summary]:focus-visible:outline-accent",
                            "open:self-stretch open:[&>summary]:bg-surface-3 open:[&>summary]:text-ink-2"
                          )}
                        />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
