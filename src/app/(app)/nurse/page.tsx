import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { and, asc, eq, gte, inArray, isNotNull, lt, or } from "drizzle-orm";
import { db, consultant, encounter, patient, triage, vitals, type Vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { AcuityBadge } from "@/components/acuity-badge";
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
import { Figure } from "../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { canRecordOpdVitals } from "@/lib/void-reopen";
import { canAct } from "@/lib/action-roles";
import { recordedOnVisits } from "@/lib/visit-records";
import { CloseVisitControl } from "@/components/visit-closure";

export const dynamic = "force-dynamic";

/** Typed status key — never a loose literal in a screen. */
const WAITING: EncounterStatus = "waiting";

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

  return (
    <>
      <PageHeader
        title="OPD Queue"
        subtitle={`${fmtDate(dayStart)} · ${bookedToday} booked today${
          carried === 0
            ? ""
            : carried === 1
              ? " · 1 casualty arrival from an earlier day"
              : ` · ${carried} casualty arrivals from earlier days`
        }`}
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure
            label="Awaiting vitals"
            value={waiting}
            tone={waiting > 0 ? "warn" : "ok"}
            hint={waiting > 0 ? "to be triaged" : "queue is clear"}
          />
          <Figure label="Vitals recorded" value={recorded} hint="readings on file" />
          <Figure label="Seen by doctor" value={seen} tone={seen > 0 ? "ok" : "default"} />
          <Figure label="Booked today" value={bookedToday} />
          {nextUp && (
            <Figure
              label="Next to triage"
              value={cueTime(nextUp.startedAt, now)}
              tone={nextUp.level === "red" ? "critical" : nextUp.level === "amber" ? "warn" : "default"}
              hint={`${nextUp.name} · ${nextUp.level !== null ? acuityLabel(nextUp.level) : nextUp.department}`}
            />
          )}
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Stethoscope size={28} strokeWidth={1.5} />}
            title="No OPD bookings today"
            message="Nothing has been booked at the front desk yet. Ward rounds carry on in the meantime. The inpatient list is where the admitted patients are."
            action={
              <Link
                href="/nurse/inpatients"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Go to Ward Patients
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[62px]">Booked</TH>
                <TH className="w-[210px]">Patient</TH>
                <TH className="w-[60px]">Age/Sex</TH>
                <TH className="w-[152px]">Department</TH>
                <TH className="w-[140px]">Consultant</TH>
                <TH className="w-[118px]">Status</TH>
                <TH>Vitals</TH>
                <TH className="w-[124px]" />
              </TR>
            </THead>
            <TBody>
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
                return (
                  <TR key={r.encounterId}>
                    <TD className="tnum whitespace-nowrap text-ink-2">
                      {fmtTime(r.startedAt)}
                      {fromEarlierDay(r.startedAt, now) && (
                        <span className="block text-[11px] font-medium text-warn">
                          {fmtDate(r.startedAt)}
                        </span>
                      )}
                    </TD>
                    <TD>
                      <Link
                        href={`/patients/${r.patientId}`}
                        className="font-medium hover:text-accent hover:underline"
                      >
                        {r.name}
                      </Link>
                      <span className="ml-1.5 text-[11px] tnum text-ink-3">{r.uhid}</span>
                      <AcuityBadge level={r.level} />
                    </TD>
                    <TD className="tnum whitespace-nowrap">{ageSex(r.age, r.sex)}</TD>
                    <TD className="text-ink-2">{r.department}</TD>
                    <TD className="text-ink-2">{r.consultantName}</TD>
                    <TD>
                      <StatusBadge status={r.status} />
                    </TD>
                    <TD className="py-1">
                      <VitalsInline v={reading} />
                    </TD>
                    <TD>
                      {!recordsVitals ? (
                        // Read only (the administrator, D-09): the visit's readings.
                        <Link
                          href={`/nurse/vitals/${r.encounterId}`}
                          className={buttonVariants({ variant: "secondary", size: "sm", className: "w-full" })}
                        >
                          View Vitals
                        </Link>
                      ) : !takesVitals ? null : r.status === WAITING ? (
                        <Link
                          href={`/nurse/vitals/${r.encounterId}`}
                          className={buttonVariants({ size: "sm", className: "w-full" })}
                        >
                          Record Vitals
                        </Link>
                      ) : stillInClinic ? (
                        <Link
                          href={`/nurse/vitals/${r.encounterId}`}
                          className={buttonVariants({
                            variant: "secondary",
                            size: "sm",
                            className: "w-full",
                          })}
                        >
                          Repeat Reading
                        </Link>
                      ) : null}
                      <CloseVisitControl
                        encounterId={r.encounterId}
                        offered={offeredFor(r)}
                        returnTo="/nurse"
                        className="mt-[6px]"
                      />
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
