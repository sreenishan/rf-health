import Link from "next/link";
import { CalendarClock, CalendarDays, ClipboardList, UserPlus } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Card, CardLink } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ENCOUNTER_STATUS_ICON, StatusBadge } from "@/components/ui/badge";
import { TONE_TEXT } from "@/components/ui/tone";
import { buttonVariants } from "@/components/ui/button";
import { PatientCell } from "@/components/patient-cell";
import {
  ENCOUNTER_STATUS,
  ENCOUNTER_STATUS_ORDER,
  STATUS_TONE,
  type EncounterStatus,
} from "@/lib/constants";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { QuickViewButton } from "@/components/patient-quick-view";
import { CloseVisitControl } from "@/components/visit-closure";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { todaysOpdVisits } from "./_lib/queue";
import { doctorStatusesNow } from "@/lib/calendar-data";
import { DoctorStatusBadge } from "@/app/(app)/calendar/_components/calendar-ui";

export const dynamic = "force-dynamic";

/*
 * Phones and narrow windows (D22: phones stop scrolling sideways). Under 660px of card, each visit is one
 * stacked row instead of a table row that scrolls: the token beside the patient, the consultant and the booking
 * time as captioned facts beneath, then the status and Close visit. From 660px the same rows are the table.
 * One <tr> per visit at every width, with explicit roles so the table semantics survive the display change;
 * the panel measures itself (@container), so the switch follows the menu rail too. Class lists are written out
 * in full so Tailwind's source scan finds them.
 */
const STACK_TABLE = "@max-[660px]:block max-sm:[&_td]:whitespace-normal max-sm:[&_th]:whitespace-normal";
const STACK_HEAD = "@max-[660px]:hidden";
const STACK_BODY = "@max-[660px]:block";
const STACK_ROW = [
  "@max-[660px]:grid @max-[660px]:grid-cols-[auto_minmax(0,1fr)_auto] @max-[660px]:items-start",
  "@max-[660px]:gap-x-[12px] @max-[660px]:gap-y-[8px] @max-[660px]:px-gutter-sm @max-[660px]:py-[12px]",
].join(" ");
const STACK_CELL =
  "@max-[660px]:block @max-[660px]:h-auto @max-[660px]:min-w-0 @max-[660px]:p-0 @max-[660px]:first:pl-0 @max-[660px]:last:pr-0";
/** A small caption above a fact in the stacked row (from the cell's `data-label`); the column header says it in the table. */
const STACK_LABELLED = [
  "@max-[660px]:before:mb-[2px] @max-[660px]:before:block @max-[660px]:before:text-micro @max-[660px]:before:font-semibold",
  "@max-[660px]:before:uppercase @max-[660px]:before:tracking-[0.06em] @max-[660px]:before:text-ink-3",
  "@max-[660px]:before:content-[attr(data-label)]",
].join(" ");

/**
 * The front desk's working screen: everyone booked into OPD today, in the order
 * the desk cares about. Tokens are issued in booking order and never move, but
 * the list is sorted by lifecycle stage — whoever is still waiting sits on top.
 *
 * The summary above the queue is read across a counter at arm's length, so the
 * figures are set large in tabular numerals under their captions, one cell each
 * on the shared figure card (the OPD Queue's look, #22).
 *
 * Each row is one identity cell (PatientCell, UI-06): the name, then the UHID,
 * age/sex and department on a second line, so the consultant, the booking time
 * and the status stay in view at 1024px.
 *
 * Patients come in person and join the queue at the desk; nobody is booked
 * ahead and a patient who phoned ahead does not jump it (patient appointments
 * were retired on 17 Nov 2026, hospital feedback step 2). A doctor whose
 * calendar has them away now (a meeting, surgery, leave, rounds) shows it under
 * their name and in the line above the queue: informational only, it changes
 * nobody's place.
 *
 * A visit booked in error, or one whose patient left without being seen, is
 * closed from its row ("Close visit") and leaves the queue; its token is not
 * reissued.
 */
export default async function OpdQueuePage() {
  const user = await requirePageAccess();
  await ensureSeeded();

  const now = new Date();
  // The token is the serial the patient was handed at the counter, so it is
  // fixed by booking order — not by wherever the row ends up in the sort below.
  const queue = await todaysOpdVisits(now);

  // Each doctor's calendar status now, for the doctors an event covers (informational).
  const statuses = await doctorStatusesNow(now);
  const awayNow = [...new Map(queue.map((r) => [r.consultantId, r.consultantName])).entries()].filter(([id]) => statuses.has(id));
  const seesCalendar = canAccess(user.role, "/calendar");

  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  const recorded = closes ? await recordedOnVisits(queue.map((r) => r.id)) : new Map();
  const offeredFor = (r: (typeof queue)[number]) =>
    closes ? closuresOffered(user.role, { type: r.type, status: r.status, recorded: recorded.get(r.id) ?? [] }) : [];

  const stage = (s: string) => {
    const i = ENCOUNTER_STATUS_ORDER.indexOf(s as EncounterStatus);
    return i === -1 ? ENCOUNTER_STATUS_ORDER.length : i;
  };
  const ordered = [...queue].sort(
    (a, b) => stage(a.status) - stage(b.status) || a.startedAt.getTime() - b.startedAt.getTime()
  );

  const counts = new Map<string, number>();
  for (const r of queue) counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
  const present = ENCOUNTER_STATUS_ORDER.filter((s) => counts.has(s));
  const waiting = counts.get(ENCOUNTER_STATUS_ORDER[0]) ?? 0;

  const registerAction = (
    <Link href="/patients/new" className={buttonVariants({ size: "md" })}>
      <UserPlus size={14} strokeWidth={2} aria-hidden />
      Register Patient
    </Link>
  );

  /** One figure cell; every cell grows to fill its row, so a wrapped row never leaves a gap.
      The number sits at the foot of the cell, so a label that wraps to two lines
      ("Admission Advised" on a tablet) leaves the numbers on one line. */
  const cell = "min-w-0 flex-1 basis-[150px] justify-between";

  return (
    <>
      <PageHeader
        title="OPD Queue"
        subtitle={`Out-patient department · ${fmtDate(now)}`}
        actions={registerAction}
      />

      {/* Doctors with patients in today's queue whose calendar has them away now: said, never enforced. */}
      {awayNow.length > 0 && (
        <Card as="section" aria-label="Doctors away now" className="mb-[16px]">
          <div className="flex flex-wrap items-center gap-x-[12px] gap-y-[8px] px-gutter-sm py-[10px] sm:px-gutter">
            <span
              aria-hidden
              className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-info-border bg-info-soft text-info"
            >
              <CalendarClock size={16} strokeWidth={2} />
            </span>
            <ul data-doctors-away={awayNow.length} className="flex min-w-0 flex-1 basis-[240px] flex-wrap gap-x-[16px] gap-y-[6px] text-body text-ink-2">
              {awayNow.map(([id, name]) => (
                <li key={id} className="inline-flex flex-wrap items-center gap-[6px]">
                  <span className="font-medium text-ink">{name}</span>
                  <DoctorStatusBadge status={statuses.get(id)!} />
                </li>
              ))}
            </ul>
            {seesCalendar && <CardLink href="/calendar">Open calendar</CardLink>}
          </div>
        </Card>
      )}

      {queue.length > 0 && (
        <section aria-label="Queue summary" className="mb-[20px]">
          <Card as="div">
            {/* The separators are the card's hairline showing through a 1px gap,
                so they follow the cells however the row wraps. */}
            <ul className="flex flex-wrap gap-px bg-line">
              <StatCell label="Booked Today" icon={<CalendarDays strokeWidth={2} />} className={cell}>
                <FigureValue value={queue.length} className="mt-[6px]" />
              </StatCell>
              {present.map((s) => {
                const Icon = ENCOUNTER_STATUS_ICON[s];
                const tone = STATUS_TONE[s];
                return (
                  <StatCell
                    key={s}
                    label={ENCOUNTER_STATUS[s]}
                    icon={<Icon strokeWidth={2} />}
                    iconClassName={tone === "neutral" ? undefined : TONE_TEXT[tone]}
                    className={cell}
                  >
                    <FigureValue value={counts.get(s) ?? 0} className="mt-[6px]" />
                  </StatCell>
                );
              })}
            </ul>
          </Card>
        </section>
      )}

      <Panel
        title="Today's Out-Patients"
        note={
          ordered.length > 0 ? (
            <span className="tnum">{waiting} still waiting · sorted by stage, token is booking order</span>
          ) : undefined
        }
        bodyClassName="p-0 @container"
      >
        {ordered.length === 0 ? (
          <EmptyState
            icon={<ClipboardList strokeWidth={1.5} />}
            title="No one has arrived for OPD yet today"
            message="Nobody has been booked into out-patients yet. Register a walk-in, or open an existing patient's record and book their visit from there."
            action={
              <>
                <Link
                  href="/patients"
                  className={buttonVariants({ variant: "secondary", size: "md" })}
                >
                  Find Existing Patient
                </Link>
                {/* Secondary: the page header's Register Patient is the one
                    primary for that action (D-50, UI-49). */}
                <Link href="/patients/new" className={buttonVariants({ variant: "secondary", size: "md" })}>
                  <UserPlus size={14} strokeWidth={2} aria-hidden />
                  Register Patient
                </Link>
              </>
            }
          />
        ) : (
          <Table role="table" aria-label="Today's out-patients" className={STACK_TABLE}>
            <THead role="rowgroup" className={STACK_HEAD}>
              <tr role="row">
                <TH role="columnheader" className="w-[72px]" numeric>
                  Token
                </TH>
                <TH role="columnheader">Patient</TH>
                {/* 200px from a 900px card; narrower, the name may wrap, so the table still fits from 660px. */}
                <TH role="columnheader" className="@min-[900px]:w-[200px]">
                  Consultant
                </TH>
                <TH role="columnheader" className="w-[96px]">
                  Booked
                </TH>
                <TH role="columnheader" className="w-[168px]">
                  Status
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={STACK_BODY}>
              {ordered.map((r) => (
                <TR key={r.id} clickable className={cn("relative", STACK_ROW)} role="row">
                  <TD
                    role="cell"
                    numeric
                    className={cn("text-card-title font-semibold text-ink", STACK_CELL, "@max-[660px]:row-span-3")}
                  >
                    {String(r.token).padStart(2, "0")}
                  </TD>
                  <TD role="cell" className={cn("py-[10px]", STACK_CELL, "@max-[660px]:col-span-2")}>
                    {/* The name opens the record and covers the row; the quick
                        view and Close visit stay clickable above it. */}
                    <PatientCell
                      name={r.name}
                      href={`/patients/${r.patientId}`}
                      uhid={r.uhid}
                      age={r.age}
                      sex={r.sex}
                      department={r.department}
                      trailing={<QuickViewButton patientId={r.patientId} name={r.name} />}
                      stretch
                    />
                  </TD>
                  <TD role="cell" data-label="Consultant" className={cn("text-ink-2", STACK_CELL, STACK_LABELLED)}>
                    {r.consultantName}
                    {statuses.get(r.consultantId) && (
                      <DoctorStatusBadge status={statuses.get(r.consultantId)!} className="mt-[4px] flex" />
                    )}
                  </TD>
                  <TD
                    role="cell"
                    data-label="Booked"
                    className={cn("text-label tnum text-ink-2", STACK_CELL, STACK_LABELLED, "@max-[660px]:text-right")}
                  >
                    {fmtTime(r.startedAt)}
                  </TD>
                  <TD role="cell" className={cn(closes ? "py-[8px]" : undefined, STACK_CELL, "@max-[660px]:col-span-2")}>
                    <StatusBadge status={r.status} />
                    <CloseVisitControl
                      encounterId={r.id}
                      offered={offeredFor(r)}
                      returnTo="/opd"
                      className="mt-[4px]"
                    />
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
