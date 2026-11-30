import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, BedDouble, Hourglass, NotebookPen, PenLine, Pill, Printer } from "lucide-react";
import { and, desc, eq, isNull } from "drizzle-orm";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  nursingNote,
  patient,
  vitals,
  ward, first } from "@/lib/db";
import { SHIFTS } from "@/lib/constants";
import { dayOfStay } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtWhen } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, Stat } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { addNursingNote, addWardVitals } from "@/app/actions/nursing";
import { aiOffered } from "@/lib/ai/server";
import { AiTidyNote } from "@/components/ai-assist";
import { enterRoundNote } from "@/app/actions/clinical";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { TemplateForm } from "@/components/template-form";
import { NoteDraftKeeper } from "@/components/note-draft-keeper";
import { WardNotes, wardNotesFilter } from "@/components/ward-notes";
import { encounterNoteTemplate, noteSpecialtySection } from "@/lib/specialties";
import { NoteBands } from "../../../doctor/_lib/clinical-ui";
import { VitalsFields, VitalsTable } from "../../_components/vitals";
import { VitalsInstrument, vitalsTakenAt } from "../../../doctor/_lib/vitals";
import { NoteActionBar } from "../../../doctor/_lib/clinical-ui";
import { requirePageAccess } from "@/lib/auth";
import { recorderNames } from "@/lib/signers";
import { canAct } from "@/lib/action-roles";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { freeBedsByWard, handoverConsultants, stayMovements } from "@/lib/stay-movements";
import { StayMovementsList, TransferBedForm } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { vitalsOverdue } from "@/lib/vitals-due";
import { summaryOfAdmission } from "@/lib/discharge-data";
import { canAccess } from "@/lib/access";
import { MarChart } from "@/components/mar-chart";
import { marChart, marDay } from "@/lib/mar-data";
import { istDayKey } from "@/lib/mar";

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
 * Hospital feedback round 1 (1.4): a nurse also enters a ward round note on
 * a doctor's behalf ("Enter a Ward Round Note", `#round-form`: the round's
 * own fields and the doctor who dictated it), saved unsigned until a doctor
 * confirms it; and the stay's ward round notes and nursing notes are one
 * time-ordered list with an All / Ward round / Nursing filter (WardNotes,
 * shared with the doctor's chart), in place of the Nursing Notes table.
 *
 * Test hooks to keep: `#note-form`, `#vitals-form` and `#round-form`; the
 * panels titled "Latest observations" (its header says who recorded the
 * reading), "Ward Round and Nursing Notes" (`li[data-note-kind]`), "Vitals
 * Chart", "Move to Another Bed" ("Now in <ward> · <bed>") and "Bed Moves and
 * Consultant Changes"; one `tbody tr` per reading.
 */
export default async function WardChartPage({
  params,
  searchParams,
}: {
  params: Promise<{ admissionId: string }>;
  searchParams: Promise<{ notes?: string; day?: string }>;
}) {
  const user = await requirePageAccess();
  const { admissionId } = await params;
  const sp = await searchParams;
  const filter = wardNotesFilter(sp.notes);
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
      .orderBy(desc(nursingNote.recordedAt), desc(nursingNote.id));

  // Vitals key on the encounter, so the ward chart and the OPD triage reading
  // that started this visit are the same running chart.
  const readings = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, row.enc.id))
      .orderBy(desc(vitals.recordedAt), desc(vitals.id));

  // Who recorded each reading, by name.
  const recorders = await recorderNames(readings.map((v) => v.recordedBy));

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
  // AI tidy-up of the observation being typed (drafts only; replaced on a click, saved with Save Note).
  const aiTidy = charts && (await aiOffered(user.role, "note_tidy"));
  const takesVitals = canAct(user.role, "addWardVitals");
  // A ward round note on a doctor's behalf (1.4): the nurses', on an open stay.
  const entersRound = stayOpen && canAct(user.role, "enterRoundNote");
  const clinical = entersRound
    ? await db.select().from(clinicalNote).where(eq(clinicalNote.encounterId, row.enc.id))
    : [];
  const roundTemplate = await encounterNoteTemplate(row.enc, entersRound ? clinical : undefined);
  const specialtySection = entersRound ? await noteSpecialtySection(row.enc.department) : null;
  // The doctor who dictated it: the consultant of record by default, any consultant of an active specialty.
  const dictating = entersRound ? await handoverConsultants() : [];
  if (entersRound && !dictating.some((c) => c.id === row.doc.id))
    dictating.unshift({ id: row.doc.id, name: row.doc.name, department: row.doc.department });

  // The stay's summaries (hospital feedback step 3): the live inpatient summary, and the discharge summary once signed.
  const summary = await summaryOfAdmission(row.adm.id);
  const summarySigned = !!summary && summary.summary.status !== "draft";
  const ipdHref = `/print/ipd-summary/${row.adm.id}`;
  const dsHref = `/print/discharge-summary/${row.enc.id}`;

  // The medication chart (MAR, owner decisions 28 Nov 2026): the stay's medicines and the day's doses.
  const stay = { admittedAt: row.adm.admittedAt, dischargedAt: row.adm.dischargedAt };
  const mar = await marChart(row.adm, row.enc.id, now, marDay(sp.day, stay, now));

  return (
    <>
      {/* The way back the old page breadcrumb gave, as the header action. */}
      <PageHeader
        title="Ward Chart"
        subtitle={`${bedLabel} · Day ${day} of stay · ${row.doc.name}`}
        actions={
          <>
            <BackLink href="/nurse/inpatients">Back to Ward Patients</BackLink>
            {/* Medicine requests to Pharmacy and the ward's stock (hospital feedback step 4). */}
            {canAccess(user.role, `/medicine-requests/${row.enc.id}`) && (
              <Link href={`/medicine-requests/${row.enc.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Pill size={14} />
                Medicine Requests
              </Link>
            )}
            {/* Hospital feedback step 3: the ward keeps the summaries on the chart (no Summaries menu for nurses). */}
            {canAccess(user.role, ipdHref) && (
              <Link href={ipdHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Printer size={14} />
                Print Inpatient Summary
              </Link>
            )}
            {summarySigned && canAccess(user.role, dsHref) && (
              <Link href={dsHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Printer size={14} />
                Print Discharge Summary
              </Link>
            )}
          </>
        }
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
                  {aiTidy && <AiTidyNote encounterId={row.enc.id} names={["note"]} />}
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

      <MarChart
        chart={mar}
        admissionId={row.adm.id}
        chartPath={`/nurse/inpatients/${row.adm.id}`}
        now={now}
        stayOpen={stayOpen}
        firstDay={istDayKey(row.adm.admittedAt)}
        lastDay={istDayKey(row.adm.dischargedAt ?? now)}
        canRecord={canAct(user.role, "recordDose")}
        canStop={canAct(user.role, "stopMedication")}
      />

      {entersRound && (
        <div id="round-form" className="mt-stack scroll-mt-[80px] lg:scroll-mt-0">
          <Panel
            title="Enter a Ward Round Note"
            note="On a doctor's behalf; a doctor confirms it on the inpatient chart"
            bodyClassName="p-0"
          >
            <form action={enterRoundNote}>
              <NoImplicitSubmit />
              <SubmissionToken />
              <input type="hidden" name="admissionId" value={row.adm.id} />
              <input type="hidden" name="templateKey" value={roundTemplate.key} />
              <NoteDraftKeeper
                draftKey={`nurse-round-${user.id}-${row.adm.id}`}
                version={clinical.filter((n) => n.enteredBy === user.id).length}
              />
              <div className="border-b border-line px-gutter py-[14px]">
                <FieldGrid>
                  <Field label="On behalf of" required span={8}>
                    <Select name="onBehalfOf" defaultValue={String(row.doc.id)} required>
                      {dictating.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {c.department}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </FieldGrid>
              </div>
              <NoteBands>
                <TemplateForm template={roundTemplate} mode="round" specialty={specialtySection} />
              </NoteBands>
              <NoteActionBar
                sticky={false}
                note={
                  <>
                    <PenLine size={12} aria-hidden className="shrink-0" />
                    Saved unsigned, as entered on the doctor&rsquo;s behalf. Any doctor confirms and signs it.
                  </>
                }
              >
                <SubmitButton>Save Round Note</SubmitButton>
              </NoteActionBar>
            </form>
          </Panel>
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

      {/* Ward round notes and nursing notes, one list, newest first (1.4; shared with the doctor's chart). */}
      <div className="mt-stack">
        <WardNotes
          encounterId={row.enc.id}
          admissionId={row.adm.id}
          chartPath={`/nurse/inpatients/${row.adm.id}`}
          template={roundTemplate}
          filter={filter}
          canConfirm={false}
          emptyAction={
            charts ? (
              <a href="#note-form" className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Write the First Note
              </a>
            ) : undefined
          }
        />
      </div>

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
