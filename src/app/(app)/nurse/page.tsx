import Link from "next/link";
import { Stethoscope } from "lucide-react";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { db, consultant, encounter, patient, vitals, type Vitals } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { ageSex, fmtDate, fmtTime } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { VitalsInline } from "../doctor/_lib/vitals";
import { Figure } from "../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Typed status key — never a loose literal in a screen. */
const WAITING: EncounterStatus = "waiting";

/**
 * §5.4 — the nurse's OPD queue. Everything booked for today, in the order it was
 * booked. A row is actionable exactly while it is `waiting`; once vitals are on
 * file the cell shows the reading instead of a button, so there is never a
 * control on this screen that does nothing.
 */
export default async function NurseQueuePage() {
  await requirePageAccess();
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const rows = await db
      .select({
        encounterId: encounter.id,
        status: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        patientId: patient.id,
        name: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(
        and(
          eq(encounter.type, "opd"),
          gte(encounter.startedAt, dayStart),
          lt(encounter.startedAt, dayEnd)
        )
      )
      .orderBy(asc(encounter.startedAt));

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
        subtitle={`${fmtDate(dayStart)} · ${rows.length} booked today`}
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
          <Figure label="Booked today" value={rows.length} />
          {nextUp && (
            <Figure
              label="Next to triage"
              value={fmtTime(nextUp.startedAt)}
              hint={`${nextUp.name} · ${nextUp.department}`}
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
                return (
                  <TR key={r.encounterId}>
                    <TD className="tnum whitespace-nowrap text-ink-2">{fmtTime(r.startedAt)}</TD>
                    <TD>
                      <Link
                        href={`/patients/${r.patientId}`}
                        className="font-medium hover:text-accent hover:underline"
                      >
                        {r.name}
                      </Link>
                      <span className="ml-1.5 text-[11px] tnum text-ink-3">{r.uhid}</span>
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
                      {r.status === WAITING ? (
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
