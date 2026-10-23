import Link from "next/link";
import { CalendarCheck2, CalendarClock, CalendarDays, ClipboardList, UserPlus } from "lucide-react";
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
import { fmtDate, fmtTime } from "@/lib/utils";
import { QuickViewButton } from "@/components/patient-quick-view";
import { CloseVisitControl } from "@/components/visit-closure";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { todaysOpdVisits } from "./_lib/queue";
import { TO_ARRIVE_HREF, appointmentsToArriveToday } from "./_lib/expected";

export const dynamic = "force-dynamic";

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
 * Appointment patients join the queue only when marked Arrived, so the line
 * above it says how many of today's appointments are still to arrive and
 * links to that list (UI-28); with nobody here yet, the empty state offers
 * checking them in first.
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

  // UI-28: today's appointments still to arrive, for a role that opens the appointment list.
  const seesAppointments = canAccess(user.role, "/appointments");
  const expected = seesAppointments ? await appointmentsToArriveToday(now) : 0;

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

      {expected > 0 && (
        <Card as="section" aria-label="Expected by appointment today" className="mb-[16px]">
          <div className="flex flex-wrap items-center gap-x-[12px] gap-y-[8px] px-gutter-sm py-[10px] sm:px-gutter">
            <span
              aria-hidden
              className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-control border border-info-border bg-info-soft text-info"
            >
              <CalendarClock size={16} strokeWidth={2} />
            </span>
            {/* A 240px basis: on a phone the link drops under the line instead
                of squeezing it into four short lines beside the icon. */}
            <p data-expected-today={expected} className="min-w-0 flex-1 basis-[240px] text-body text-ink-2">
              Expected by appointment today:{" "}
              <span className="font-semibold text-ink tnum">{expected.toLocaleString("en-IN")}</span> still to arrive
            </p>
            <CardLink href={TO_ARRIVE_HREF}>Check in appointments</CardLink>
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
        bodyClassName="p-0"
      >
        {ordered.length === 0 ? (
          <EmptyState
            icon={<ClipboardList strokeWidth={1.5} />}
            title="No one has arrived for OPD yet today"
            message="Nobody has been booked into out-patients yet. Register a walk-in, or open an existing patient's record and book their visit from there."
            action={
              <>
                {/* UI-28: with appointments still to arrive, checking them in comes first. */}
                {expected > 0 && (
                  <Link href={TO_ARRIVE_HREF} className={buttonVariants({ size: "md" })}>
                    <CalendarCheck2 size={14} strokeWidth={2} aria-hidden />
                    Check In Appointments ({expected.toLocaleString("en-IN")})
                  </Link>
                )}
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
          <Table aria-label="Today's out-patients">
            <THead>
              <tr>
                <TH className="w-[72px]" numeric>
                  Token
                </TH>
                <TH>Patient</TH>
                <TH className="w-[200px]">Consultant</TH>
                <TH className="w-[96px]">Booked</TH>
                <TH className="w-[168px]">Status</TH>
              </tr>
            </THead>
            <TBody>
              {ordered.map((r) => (
                <TR key={r.id} clickable className="relative">
                  <TD numeric className="text-card-title font-semibold text-ink">
                    {String(r.token).padStart(2, "0")}
                  </TD>
                  <TD className="py-[10px]">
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
                  <TD className="text-ink-2">{r.consultantName}</TD>
                  <TD className="text-label tnum text-ink-2">{fmtTime(r.startedAt)}</TD>
                  <TD className={closes ? "py-[8px]" : undefined}>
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
