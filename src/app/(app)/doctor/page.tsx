import { and, eq, gte, inArray, isNotNull, lt, or } from "drizzle-orm";
import { BedDouble, ClipboardList } from "lucide-react";
import Link from "next/link";
import { db, consultant, encounter, patient, triage, vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { StatusBadge } from "@/components/ui/badge";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { openConsultation } from "@/app/actions/clinical";
import { AcuityBadge } from "@/components/acuity-badge";
import {
  STILL_TO_BE_SEEN,
  acuityFirst,
  acuityLabel,
  cueTime,
  fromEarlierDay,
  nextToCallIn,
  onOpdQueue,
  onePerVisit,
} from "@/lib/casualty";
import { VitalsInline, latestByEncounter } from "./_lib/vitals";
import { Figure } from "./_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { closuresFor, closuresOffered } from "@/lib/visit-closure";
import { recordedOnVisits } from "@/lib/visit-records";
import { CloseVisitControl } from "@/components/visit-closure";

export const dynamic = "force-dynamic";

/** Statuses that still need the doctor. Everything else has been seen today. */
const PENDING: EncounterStatus[] = ["waiting", "vitals_done", "in_consultation"];

/**
 * Today's OPD visits, plus casualty arrivals from an earlier day the doctor
 * has not yet seen (HMIS-005). A casualty patient carries the triage acuity:
 * red, then amber, cases still to be seen head the queue and "Next up"
 * (HMIS-004). Booked OPD visits keep their order below them.
 *
 * A patient who left before being called in is closed from the row as Left
 * Without Being Seen (the one closure a doctor records) and leaves the queue.
 */
export default async function DoctorQueuePage() {
  const user = await requirePageAccess();
  const now = new Date();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart);
  dayEnd.setDate(dayEnd.getDate() + 1);

  const read = await db
      .select({
        id: encounter.id,
        startedAt: encounter.startedAt,
        status: encounter.status,
        department: encounter.department,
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
      );
  const rows = onePerVisit(read, (r) => r.id).filter((r) => onOpdQueue(r, now));

  const ids = rows.map((r) => r.id);
  const latestVitals = latestByEncounter(
    ids.length ? (await db.select().from(vitals).where(inArray(vitals.encounterId, ids))) : []
  );

  // Opening a consultation is the doctor's (D-09): anyone else reads the visit.
  const consults = canAct(user.role, "openConsultation");
  // Close visit, per row: only the closures this role may record on that visit as it stands.
  const closes = closuresFor(user.role).length > 0;
  const recordedOn = closes ? await recordedOnVisits(ids) : new Map();
  const offeredFor = (r: (typeof rows)[number]) =>
    closes ? closuresOffered(user.role, { type: "opd", status: r.status, recorded: recordedOn.get(r.id) ?? [] }) : [];

  // Red, then amber, casualty patients still to be seen; then waiting first,
  // then by the time the visit was booked — the order a doctor actually works
  // a clinic in.
  const queue = [...rows].sort(
    acuityFirst((a, b) => {
      const sa = ENCOUNTER_STATUS_ORDER.indexOf(a.status as EncounterStatus);
      const sb = ENCOUNTER_STATUS_ORDER.indexOf(b.status as EncounterStatus);
      if (sa !== sb) return sa - sb;
      return a.startedAt.getTime() - b.startedAt.getTime();
    })
  );
  const carried = queue.filter((r) => fromEarlierDay(r.startedAt, now)).length;
  const bookedToday = queue.length - carried;

  const pending = queue.filter((r) => PENDING.includes(r.status as EncounterStatus)).length;
  const seen = queue.length - pending;
  const readyToSee = queue.filter((r) => r.status === "vitals_done").length;
  const awaitingVitals = queue.filter((r) => r.status === "waiting").length;
  // A patient not yet called in; one already in consultation only when nobody
  // else is waiting, so a red case being seen never hides the next one.
  const next = nextToCallIn(queue);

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
        actions={
          <Link
            href="/doctor/inpatients"
            className={buttonVariants({ variant: "secondary", size: "md" })}
          >
            <BedDouble size={14} />
            My Inpatients
          </Link>
        }
      />

      {queue.length > 0 && (
        <StatStrip>
          <Figure label="Booked today" value={bookedToday} />
          <Figure
            label="Ready to see"
            value={readyToSee}
            tone={readyToSee > 0 ? "info" : "default"}
            hint="vitals on file"
          />
          <Figure label="Awaiting vitals" value={awaitingVitals} hint="with nursing" />
          <Figure label="Seen" value={seen} tone={seen > 0 ? "ok" : "default"} hint="consulted" />
          {next && (
            <Figure
              label="Next up"
              value={cueTime(next.startedAt, now)}
              tone={next.level === "red" ? "critical" : next.level === "amber" ? "warn" : "default"}
              hint={`${next.name} · ${next.level !== null ? acuityLabel(next.level) : next.department}`}
            />
          )}
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {queue.length === 0 ? (
          <EmptyState
            icon={<ClipboardList size={30} strokeWidth={1.5} />}
            title="No OPD patients booked for today"
            message="Visits booked by the front desk land here the moment they are created, with the nurse's vitals alongside so you can read them before opening the note."
            action={
              <Link
                href="/doctor/inpatients"
                className={buttonVariants({ variant: "primary", size: "md" })}
              >
                Go to my inpatients
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[60px]">Time</TH>
                <TH className="w-[196px]">Patient</TH>
                <TH className="w-[56px]">Age/Sex</TH>
                <TH className="w-[146px]">Department</TH>
                <TH className="w-[134px]">Consultant</TH>
                <TH className="w-[264px]">Vitals</TH>
                <TH className="w-[114px]">Status</TH>
                <TH className="w-[128px]" />
              </TR>
            </THead>
            <TBody>
              {queue.map((r) => {
                const done =
                  ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) >=
                  ENCOUNTER_STATUS_ORDER.indexOf("consulted");
                return (
                  <TR key={r.id}>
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
                        href={`/doctor/consult/${r.id}`}
                        className="font-medium text-ink hover:text-accent hover:underline"
                      >
                        {r.name}
                      </Link>
                      <span className="ml-2 text-[11px] tnum text-ink-3">{r.uhid}</span>
                      <AcuityBadge level={r.level} />
                    </TD>
                    <TD className="tnum whitespace-nowrap text-ink-2">{ageSex(r.age, r.sex)}</TD>
                    <TD className="text-ink-2">{r.department}</TD>
                    <TD className="text-ink-2">{r.consultantName}</TD>
                    <TD className="py-1">
                      <VitalsInline v={latestVitals.get(r.id)} />
                    </TD>
                    <TD>
                      <StatusBadge status={r.status} />
                    </TD>
                    <TD>
                      {consults ? (
                        <form action={openConsultation}>
                          <input type="hidden" name="encounterId" value={r.id} />
                          <SubmitButton
                            size="sm"
                            variant={done ? "secondary" : "primary"}
                            className="w-full"
                          >
                            {done ? "View Note" : "Open Consultation"}
                          </SubmitButton>
                        </form>
                      ) : (
                        // Read only (the administrator, D-09): the visit opens
                        // without starting the consultation.
                        <Link
                          href={`/doctor/consult/${r.id}`}
                          className={buttonVariants({ variant: "secondary", size: "sm", className: "w-full" })}
                        >
                          {done ? "View Note" : "View Visit"}
                        </Link>
                      )}
                      <CloseVisitControl
                        encounterId={r.id}
                        offered={offeredFor(r)}
                        returnTo="/doctor"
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
