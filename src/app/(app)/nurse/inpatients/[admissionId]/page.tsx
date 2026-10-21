import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ArrowLeft, NotebookPen } from "lucide-react";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  consultant,
  encounter,
  nursingNote,
  patient,
  vitals,
  ward, first } from "@/lib/db";
import { SHIFTS } from "@/lib/constants";
import { dayOfStay } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, Stat, StatStrip } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { PatientHeader } from "@/components/patient-header";
import { addNursingNote, addWardVitals } from "@/app/actions/nursing";
import { VitalsFields, VitalsTable } from "../../_components/vitals";
import { VitalsInstrument, vitalsTakenAt } from "../../../doctor/_lib/vitals";
import { Figure, FigureDivider, NoteActionBar } from "../../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { recorderNames } from "@/lib/signers";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { freeBedsByWard, stayMovements } from "@/lib/stay-movements";
import { StayMovementsList, TransferBedForm } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/** SHIFTS runs morning → evening → night; a nurse charts on the shift they are on. */
function currentShift(now: Date): string {
  const hour = now.getHours();
  if (hour >= 8 && hour < 14) return SHIFTS[0];
  if (hour >= 14 && hour < 20) return SHIFTS[1];
  return SHIFTS[2];
}

/**
 * §5.8 — the ward chart. Both of the things a nurse does on a round happen on
 * this one screen: chart an observation, and record a set of vitals. Everything
 * already on file sits underneath, newest first, because the previous shift's
 * entries are exactly the context the next entry is written against.
 */
export default async function WardChartPage({
  params,
}: {
  params: Promise<{ admissionId: string }>;
}) {
  const user = await requirePageAccess();
  const { admissionId } = await params;
  const id = parseId(admissionId);
  if (!id) notFound();

  const row = await db
      .select({ adm: admission, enc: encounter, pat: patient, doc: consultant })
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(admission.id, id)).then(first);

  if (!row) notFound();

  // Where the patient physically is right now — the open occupancy row.
  const place = await db
      .select({ bedId: bed.id, bedNumber: bed.bedNumber, wardName: ward.name, roomType: ward.roomType })
      .from(bedOccupancy)
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(and(eq(bedOccupancy.admissionId, id), isNull(bedOccupancy.toTs))).then(first);

  const notes = await db
      .select()
      .from(nursingNote)
      .where(eq(nursingNote.admissionId, id))
      .orderBy(desc(nursingNote.recordedAt));

  // Vitals key on the encounter, so the ward chart and the OPD triage reading
  // that started this visit are the same running chart.
  const readings = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, row.enc.id))
      .orderBy(desc(vitals.recordedAt));

  // Who recorded each note and reading, by name.
  const recorders = await recorderNames([...notes.map((n) => n.recordedBy), ...readings.map((v) => v.recordedBy)]);

  const day = dayOfStay(row.adm.admittedAt);
  const bedLabel = place ? `${place.bedNumber} · ${place.wardName}` : "Bed not allotted";
  // "General Ward · General" says the same thing twice.
  const bedHint = place
    ? place.wardName.toLowerCase().includes(place.roomType.toLowerCase())
      ? place.wardName
      : `${place.wardName} · ${place.roomType}`
    : "Not allotted";
  const lastNote = notes[0];
  const lastReading = readings[0];
  const shift = currentShift(new Date());

  // Bed moves and consultant changes during this stay (GAP-005). A move is
  // offered while the stay is open and the patient is in a bed.
  const movements = (await stayMovements([id])).get(id) ?? [];
  const stayOpen = !row.adm.dischargedAt && !row.enc.endedAt && row.enc.status === "admitted";
  const canMove = stayOpen && !!place && canAct(user.role, "transferBed");
  const freeWards = canMove ? await freeBedsByWard() : [];
  // Notes and vitals are the nurses' to chart; anyone else (the administrator,
  // D-09) reads the chart with no form on it.
  const charts = canAct(user.role, "addNursingNote");
  const takesVitals = canAct(user.role, "addWardVitals");

  return (
    <>
      <PageHeader
        title="Ward Chart"
        subtitle={`${bedLabel} · Day ${day} of stay · ${row.doc.name}`}
        breadcrumb={
          <Link
            href="/nurse/inpatients"
            className="inline-flex items-center gap-1 hover:text-accent"
          >
            <ArrowLeft size={12} />
            Ward Patients
          </Link>
        }
      />

      <PatientHeader patient={row.pat} right={<StatusBadge status={row.enc.status} />} />

      <ReadOnlyNotice show={!charts && !takesVitals} />

      <StatStrip>
        <Figure label="Day of stay" value={`Day ${day}`} hint={fmtDate(row.adm.admittedAt)} />
        <Figure label="Bed" value={place?.bedNumber ?? "–"} hint={bedHint} />
        <Figure
          label="Readings charted"
          value={readings.length}
          hint={lastReading ? `last ${fmtTime(lastReading.recordedAt)}` : "none yet"}
        />
        <Figure
          label="Notes charted"
          value={notes.length}
          hint={lastNote ? `last ${lastNote.shift.split(" ")[0]}` : "none yet"}
        />
        <FigureDivider />
        <Stat label="Consultant" value={`${row.doc.name} · ${row.enc.department}`} />
        <Stat label="Admitted" value={fmtDateTime(row.adm.admittedAt)} />
        <Stat label="Admission" value={row.adm.admissionType} />
        <Stat
          label="Attendant"
          value={
            row.adm.attendantName
              ? `${row.adm.attendantName}${row.adm.attendantPhone ? ` · ${row.adm.attendantPhone}` : ""}`
              : "–"
          }
        />
      </StatStrip>

      {/* Where the patient is now, before anything new is charted against it. */}
      <Panel
        title="Latest observations"
        actions={<span className="text-[11px] tnum text-ink-3">{vitalsTakenAt(lastReading, recorders)}</span>}
        className="mb-4"
        bodyClassName="p-0"
      >
        <VitalsInstrument
          v={lastReading}
          empty={
            takesVitals
              ? "Nothing recorded on this chart yet. The first set below starts it."
              : "Nothing recorded on this chart yet."
          }
        />
      </Panel>

      {(charts || takesVitals) && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {charts && (
            <div id="note-form" className="scroll-mt-[80px] lg:scroll-mt-[220px]">
              <Panel
                title="Chart an Observation"
                actions={
                  <span className="text-[11px] tnum text-ink-3">
                    {lastNote ? `Last charted ${fmtDateTime(lastNote.recordedAt)}` : "First entry"}
                  </span>
                }
                className="h-full"
                bodyClassName="p-0"
              >
                <form action={addNursingNote}>
                  <SubmissionToken />
                  <input type="hidden" name="admissionId" value={row.adm.id} />
                  <div className="px-3.5 py-4">
                    <FieldGrid>
                      <Field label="Shift" required span={6}>
                        <Select name="shift" defaultValue={shift} required>
                          {SHIFTS.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Observation" required span={12}>
                        <Textarea
                          name="note"
                          rows={4}
                          required
                          placeholder="What you observed and did this shift"
                          className={PROMPT_PLACEHOLDER}
                        />
                      </Field>
                    </FieldGrid>
                  </div>
                  <NoteActionBar
                    sticky={false}
                    note={
                      <>
                        <NotebookPen size={12} className="shrink-0" />
                        Filed against {shift.split(" ")[0].toLowerCase()} shift and read by the
                        consultant on the round.
                      </>
                    }
                  >
                    <SubmitButton>Save Note</SubmitButton>
                  </NoteActionBar>
                </form>
              </Panel>
            </div>
          )}

          {takesVitals && (
            <div id="vitals-form" className="scroll-mt-[80px] lg:scroll-mt-[220px]">
              <Panel
                title="Record Vitals"
                actions={
                  <span className="text-[11px] tnum text-ink-3">
                    {readings.length} on chart
                  </span>
                }
                className="h-full"
                bodyClassName="p-0"
              >
                <form action={addWardVitals}>
                  <SubmissionToken />
                  <input type="hidden" name="admissionId" value={row.adm.id} />
                  <div className="px-3.5 py-4">
                    <VitalsFields span={6} />
                  </div>
                  <NoteActionBar
                    sticky={false}
                    note={
                      <>
                        <Activity size={12} className="shrink-0" />
                        Added to the running chart. Earlier readings are never replaced. Leave a
                        box empty if it was not measured.
                      </>
                    }
                  >
                    <SubmitButton>Save Vitals</SubmitButton>
                  </NoteActionBar>
                </form>
              </Panel>
            </div>
          )}
        </div>
      )}

      <div className={canMove ? "mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2" : "mt-4"}>
        {canMove && place && (
          <Panel
            title="Move to Another Bed"
            actions={<span className="text-[11px] text-ink-3">Now in {place.wardName} · {place.bedNumber}</span>}
            className="h-full"
            bodyClassName="px-3.5 py-4"
          >
            <TransferBedForm
              admissionId={row.adm.id}
              fromBed={{ id: place.bedId, bedNumber: place.bedNumber, wardName: place.wardName }}
              freeWards={freeWards}
              returnTo={`/nurse/inpatients/${row.adm.id}`}
            />
          </Panel>
        )}
        <Panel
          title="Bed Moves and Consultant Changes"
          actions={
            <span className="text-[11px] tnum text-ink-3">
              {movements.length} this stay
            </span>
          }
          className="h-full"
          bodyClassName="p-0"
        >
          <StayMovementsList movements={movements} />
        </Panel>
      </div>

      <Panel
        title="Nursing Notes"
        actions={
          <span className="text-[11px] tnum text-ink-3">
            {notes.length} {notes.length === 1 ? "entry" : "entries"} this admission
          </span>
        }
        className="mt-4"
        bodyClassName="p-0"
      >
        {notes.length === 0 ? (
          <EmptyState
            icon={<NotebookPen size={28} strokeWidth={1.5} />}
            title="Nothing charted yet"
            message={`No shift has charted an observation for ${row.pat.name} since admission. The first entry usually goes in at handover.`}
            action={
              <a
                href="#note-form"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Write the first note
              </a>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[104px]">Date</TH>
                <TH className="w-[86px]">Time</TH>
                <TH className="w-[150px]">Shift</TH>
                <TH>Observation</TH>
                <TH className="w-[200px]">Recorded by</TH>
              </TR>
            </THead>
            <TBody>
              {notes.map((n) => (
                <TR key={n.id}>
                  <TD className="tnum whitespace-nowrap align-top text-ink-2">
                    {fmtDate(n.recordedAt)}
                  </TD>
                  <TD className="tnum whitespace-nowrap align-top text-ink-2">
                    <time dateTime={n.recordedAt.toISOString()}>{fmtTime(n.recordedAt)}</time>
                  </TD>
                  <TD className="whitespace-nowrap align-top">
                    <span className="microlabel">{n.shift}</span>
                  </TD>
                  <TD className="align-top leading-snug">{n.note}</TD>
                  <TD className="align-top text-[12px] text-ink-2">
                    {recordedByText(recorderName(recorders, n.recordedBy))}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>

      <Panel
        title="Vitals Chart"
        actions={
          <span className="text-[11px] tnum text-ink-3">
            {readings.length} {readings.length === 1 ? "reading" : "readings"} this visit
          </span>
        }
        className="mt-4"
        bodyClassName="p-0"
      >
        {readings.length === 0 ? (
          <EmptyState
            icon={<Activity size={28} strokeWidth={1.5} />}
            title="No vitals on this chart"
            message={`Nothing has been recorded for ${row.pat.name} on this visit, not at triage and not on the ward.`}
            action={
              <a
                href="#vitals-form"
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                Record the first reading
              </a>
            }
          />
        ) : (
          <VitalsTable rows={readings} recorders={recorders} />
        )}
      </Panel>
    </>
  );
}
