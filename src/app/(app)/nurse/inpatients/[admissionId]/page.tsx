import { notFound } from "next/navigation";
import { Activity, BedDouble, Hourglass, NotebookPen } from "lucide-react";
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
import { fmtDate, fmtDateTime, fmtTime, fmtWhen } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, Stat } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_640, stackCell } from "@/components/ui/stacked-table";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { addNursingNote, addWardVitals } from "@/app/actions/nursing";
import { VitalsFields, VitalsTable } from "../../_components/vitals";
import { VitalsInstrument, vitalsTakenAt } from "../../../doctor/_lib/vitals";
import { NoteActionBar } from "../../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { recorderNames } from "@/lib/signers";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { freeBedsByWard, stayMovements } from "@/lib/stay-movements";
import { StayMovementsList, TransferBedForm } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { vitalsOverdue } from "@/lib/vitals-due";

export const dynamic = "force-dynamic";

/** The Nursing Notes table: a table from 640px of card, stacked entries below. */
const NOTES = STACK_640;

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
 *
 * The look is the redesigned queues' (#22): the stay's figures as one card of
 * cells (StatCell, FigureValue) with its facts under them (Stat), every panel
 * titled with its basis beside the title (Panel `note`), and every "last"
 * stamp dated unless it was today (fmtWhen, UI-08). The page breadcrumb is
 * gone (the header's breadcrumb names Ward Patients); "Back to Ward Patients"
 * is the header action that leads back. Presentation
 * only: what is read, the forms, their fields, order and actions are as
 * before.
 *
 * Test hooks to keep: `#note-form` and `#vitals-form`; the panels titled
 * "Latest observations" (its header says who recorded the reading), "Nursing
 * Notes", "Vitals Chart", "Move to Another Bed" ("Now in <ward> · <bed>") and
 * "Bed Moves and Consultant Changes"; one `tbody tr` per note and reading.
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
  // One clock for the page: the shift, and every "last" stamp read against it.
  const now = new Date();
  const shift = currentShift(now);
  // D-44 (owner decision A, UI-08: the existing 8-hour rule, one number): the
  // patient is in a bed and the last reading on the chart (or, with none yet,
  // the admission) is more than 8 hours old. The same facts and comparison as
  // the dashboard's and the header bell's "Vitals overdue" alert for this
  // patient, said here in the alert's own words.
  const vitalsDue =
    !!place && !row.adm.dischargedAt && vitalsOverdue(lastReading?.recordedAt ?? row.adm.admittedAt, now);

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
      {/* The way back the old page breadcrumb gave, as the header action. */}
      <PageHeader
        title="Ward Chart"
        subtitle={`${bedLabel} · Day ${day} of stay · ${row.doc.name}`}
        actions={<BackLink href="/nurse/inpatients">Back to Ward Patients</BackLink>}
      />

      <PatientHeader patient={row.pat} right={<StatusBadge status={row.enc.status} />} />

      <ReadOnlyNotice show={!charts && !takesVitals} />

      {/* The stay at a glance: four figures as one card of cells (two a row on a
          phone, one row from 720px), the stay's facts under them. */}
      <section aria-label="Stay summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[720px]:grid-cols-4">
            <StatCell label="Day of stay" icon={<Hourglass strokeWidth={2} />}>
              <FigureValue value={`Day ${day}`} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label tnum text-ink-3">{fmtDate(row.adm.admittedAt)}</span>
            </StatCell>
            <StatCell label="Bed" icon={<BedDouble strokeWidth={2} />}>
              <FigureValue value={place?.bedNumber ?? "–"} size="md" className="mt-[6px]" />
              <span className="mt-[2px] break-words text-label text-ink-3">{bedHint}</span>
            </StatCell>
            <StatCell
              label="Readings charted"
              icon={<Activity strokeWidth={2} />}
              iconClassName={vitalsDue ? "text-warn" : undefined}
            >
              <FigureValue value={readings.length} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label tnum text-ink-3">
                {lastReading ? `last ${fmtWhen(lastReading.recordedAt, now)}` : "none yet"}
              </span>
            </StatCell>
            <StatCell label="Notes charted" icon={<NotebookPen strokeWidth={2} />}>
              <FigureValue value={notes.length} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label tnum text-ink-3">
                {lastNote ? `last ${fmtWhen(lastNote.recordedAt, now)}` : "none yet"}
              </span>
            </StatCell>
          </ul>
          <div className="grid grid-cols-1 gap-x-[24px] gap-y-[12px] border-t border-line px-[16px] py-[14px] sm:px-[18px] @min-[560px]:grid-cols-2 @min-[960px]:grid-cols-4">
            <Stat label="Consultant" value={`${row.doc.name} · ${row.enc.department}`} />
            <Stat label="Admitted" value={fmtDateTime(row.adm.admittedAt)} />
            {/* The doctor's chart's label for the same fact. */}
            <Stat label="Admission type" value={row.adm.admissionType} />
            <Stat
              label="Attendant"
              value={
                row.adm.attendantName
                  ? `${row.adm.attendantName}${row.adm.attendantPhone ? ` · ${row.adm.attendantPhone}` : ""}`
                  : "–"
              }
            />
          </div>
        </Card>
      </section>

      {/* Where the patient is now, before anything new is charted against it. */}
      <Panel
        title="Latest observations"
        note={<span className="tnum">{vitalsTakenAt(lastReading, recorders)}</span>}
        actions={vitalsDue ? <StatusPill tone="warn">Vitals overdue</StatusPill> : undefined}
        className="mb-stack"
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
        <div className="grid grid-cols-1 gap-stack xl:grid-cols-2">
          {charts && (
            <div id="note-form" className="scroll-mt-[80px] lg:scroll-mt-0">
              <Panel
                title="Chart an Observation"
                note={
                  <span className="tnum">
                    {lastNote ? `Last charted ${fmtWhen(lastNote.recordedAt, now)}` : "First entry"}
                  </span>
                }
                className="h-full"
                bodyClassName="p-0"
              >
                <form action={addNursingNote}>
                  <SubmissionToken />
                  <input type="hidden" name="admissionId" value={row.adm.id} />
                  <div className="px-gutter py-[16px]">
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
                        <NotebookPen size={12} aria-hidden className="shrink-0" />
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
            <div id="vitals-form" className="scroll-mt-[80px] lg:scroll-mt-0">
              <Panel
                title="Record Vitals"
                note={<span className="tnum">{readings.length} on chart</span>}
                className="h-full"
                bodyClassName="p-0"
              >
                <form action={addWardVitals}>
                  <SubmissionToken />
                  <input type="hidden" name="admissionId" value={row.adm.id} />
                  <div className="px-gutter py-[16px]">
                    <VitalsFields span={6} />
                  </div>
                  <NoteActionBar
                    sticky={false}
                    note={
                      <>
                        <Activity size={12} aria-hidden className="shrink-0" />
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

      <div className={canMove ? "mt-stack grid grid-cols-1 gap-stack xl:grid-cols-2" : "mt-stack"}>
        {canMove && place && (
          <Panel
            title="Move to Another Bed"
            note={
              <>
                Now in {place.wardName} · {place.bedNumber}
              </>
            }
            className="h-full"
            bodyClassName="px-gutter py-[16px]"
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
          note={<span className="tnum">{movements.length} this stay</span>}
          className="h-full"
          bodyClassName="p-0"
        >
          <StayMovementsList movements={movements} />
        </Panel>
      </div>

      <Panel
        title="Nursing Notes"
        note={
          <span className="tnum">
            {notes.length} {notes.length === 1 ? "entry" : "entries"} this admission
          </span>
        }
        className="mt-stack"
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
                Write the First Note
              </a>
            }
          />
        ) : (
          // A table from 640px of card; on a phone each entry is a stacked record
          // (STACK_640): when and which shift, the observation in full, who wrote it.
          <div className="@container">
            <Table role="table" className={NOTES.table}>
              <THead role="rowgroup" className={NOTES.head}>
                <TR role="row">
                  <TH role="columnheader" className="w-[104px]">Date</TH>
                  <TH role="columnheader" className="w-[86px]">Time</TH>
                  <TH role="columnheader" className="w-[150px]">Shift</TH>
                  <TH role="columnheader">Observation</TH>
                  <TH role="columnheader" className="w-[200px]">Recorded by</TH>
                </TR>
              </THead>
              <TBody role="rowgroup" className={NOTES.body}>
                {notes.map((n) => (
                  <TR key={n.id} role="row" className={NOTES.row}>
                    <td
                      role="cell"
                      data-label="Date"
                      className={stackCell(NOTES, { label: true }, "tnum text-ink-2 @min-[640px]:whitespace-nowrap @min-[640px]:align-top")}
                    >
                      {fmtDate(n.recordedAt)}
                    </td>
                    <td
                      role="cell"
                      data-label="Time"
                      className={stackCell(NOTES, { label: true }, "tnum text-ink-2 @min-[640px]:whitespace-nowrap @min-[640px]:align-top")}
                    >
                      <time dateTime={n.recordedAt.toISOString()}>{fmtTime(n.recordedAt)}</time>
                    </td>
                    <td
                      role="cell"
                      data-label="Shift"
                      className={stackCell(NOTES, { label: true }, "@min-[640px]:whitespace-nowrap @min-[640px]:align-top")}
                    >
                      <span className="microlabel">{n.shift}</span>
                    </td>
                    <td
                      role="cell"
                      className={stackCell(NOTES, { full: true }, "leading-snug @min-[640px]:align-top")}
                    >
                      {n.note}
                    </td>
                    {/* No caption when stacked: the value already says "Recorded by …" (or "Recorder not recorded"). */}
                    <td role="cell" className={stackCell(NOTES, {}, "text-caption text-ink-2 @min-[640px]:align-top")}>
                      {recordedByText(recorderName(recorders, n.recordedBy))}
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>

      <Panel
        title="Vitals Chart"
        note={
          <span className="tnum">
            {readings.length} {readings.length === 1 ? "reading" : "readings"} this visit
          </span>
        }
        className="mt-stack"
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
                Record the First Reading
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
