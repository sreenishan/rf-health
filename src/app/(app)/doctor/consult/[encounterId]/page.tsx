import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BedDouble, CalendarCheck, CheckCircle2, Lock, PenLine, Printer } from "lucide-react";
import {
  db,
  clinicalNote,
  consultant,
  encounter,
  patient,
  prescription,
  vitals, first } from "@/lib/db";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { isClosedVisit } from "@/lib/visit-closure";
import { VOIDED_VISIT_NOTE, canAdviseAdmission, reopenedForBilling, visitEnded } from "@/lib/void-reopen";
import { voidCount } from "@/lib/billing";
import { VisitClosedPanel } from "@/components/visit-closure";
import { encounterNoteTemplate, noteSpecialtySection } from "@/lib/specialties";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { recorderNames, signedByText, signerOf, signersById } from "@/lib/signers";
import { fmtDate, fmtDateTime, fmtWhen } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { TemplateForm } from "@/components/template-form";
import { NoteDraftKeeper, NoteDraftSpent } from "@/components/note-draft-keeper";
import { TemplateView } from "@/components/template-view";
import { NoteAddenda } from "@/components/note-addenda";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { CardLink } from "@/components/ui/card";
import { adviseAdmission, changeVisitSpecialty, saveConsultationNote } from "@/app/actions/clinical";
import { aiOffered } from "@/lib/ai/server";
import { AiInteractionExplainer, AiTidyNote } from "@/components/ai-assist";
import { specialtiesOf } from "@/lib/consultant-specialties";
import { isEyeClinic, refractionsFor } from "@/lib/refraction-data";
import { notePrefill } from "@/lib/refraction";
import { RefractionFields, RefractionSummary } from "@/components/refraction";
import { CopyRefractionIntoNote } from "@/components/copy-refraction";
import { recordRefraction } from "@/app/actions/refraction";
import { recommendFollowUp } from "@/app/actions/follow-up";
import {
  DUE_PRESETS,
  RECORDABLE_STAGES,
  followUpFlags,
  followUpWindows,
  followUpsForPatient,
} from "@/lib/follow-up";
import { CancelFollowUpForm, FollowUpBadges, FollowUpOutcome } from "@/app/(app)/follow-ups/_lib/follow-up-ui";
import { isoDate } from "@/lib/scheduling";
import { canAct } from "@/lib/action-roles";
import { noteMode } from "../../_lib/notes";
import { VitalsInstrument, latestByEncounter, vitalsTakenAt } from "../../_lib/vitals";
import {
  NoteActionBar,
  NoteBands,
  NoteReadBands,
  PadEmpty,
  PadList,
  PadRow,
  RaiseBlock,
} from "../../_lib/clinical-ui";
import { encounterInvestigations } from "../../_lib/investigations";
import { InvestigationsPanel, PrescriptionPanel } from "../../_lib/order-pad";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

export default async function ConsultationPage({
  params,
  searchParams,
}: {
  params: Promise<{ encounterId: string }>;
  searchParams?: Promise<{ refraction?: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId } = await params;
  const id = parseId(encounterId);
  if (!id) notFound();

  const row = await db
      .select()
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, id)).then(first);
  if (!row) notFound();

  const enc = row.encounter;
  const pt = row.patient;
  const doc = row.consultant;

  const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, id))
      .orderBy(asc(clinicalNote.createdAt));

  // The specialty's template, or the one this visit's first note was written in.
  const template = await encounterNoteTemplate(enc, notes);
  // Each note reads in the definition it was signed in (0019); one signed
  // before that reads in version 1 of its template, which it was written in.
  // Its mode (consultation or round) is judged against that definition too.
  const stored = await storedTemplates(notes);
  const signedNote = notes.find(
    (n) => n.templateKey === template.key && noteMode(noteTemplateOf(n, stored, template), n.payload) === "consult"
  );
  const signedTemplate = signedNote ? noteTemplateOf(signedNote, stored, template) : template;
  // The specialty's own fields, asked for after the template's sections. A
  // signed note reads its fields from its own snapshot instead.
  const specialtySection = signedNote ? null : await noteSpecialtySection(enc.department);
  // The unsigned note's draft is the signed-in doctor's own (see NoteDraftKeeper).
  const draftKey = `consult-${user.id}-${enc.id}`;

  // Who signed it: the login on the note, never the consultant of record.
  const signer = signedNote ? signerOf(await signersById([signedNote.authoredBy]), signedNote.authoredBy) : null;

  const investigations = await encounterInvestigations(id);
  const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, id))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id));

  const latestVitals = latestByEncounter(
    (await db.select().from(vitals).where(eq(vitals.encounterId, id)))
  ).get(id);
  // Who recorded that set, by name.
  const vitalsRecorders = await recorderNames([latestVitals?.recordedBy]);
  // A visit closed as Entered in Error or Left Without Being Seen: its closure
  // stands in place of the note, and nothing more is recorded on it.
  const closed = isClosedVisit(enc.status);
  const closedByName = closed && enc.closedBy ? ((await recorderNames([enc.closedBy])).get(enc.closedBy) ?? null) : null;

  const here = `/doctor/consult/${id}`;
  const printHref = `/print/prescription/${id}`;
  // The note is the doctor's to write and sign; anyone else (the
  // administrator, D-09) reads the visit with no form on it.
  const writesNote = canAct(user.role, "saveConsultationNote");
  // AI assistants (drafts only; shown when switched on and the role may ask).
  const [aiTidy, aiExplain] = await Promise.all([aiOffered(user.role, "note_tidy"), aiOffered(user.role, "interactions")]);
  // Not on a visit that has ended: a voided bill reopens it for billing only
  // (D-06), and adviseAdmission refuses it too.
  const canAdvise = canAdviseAdmission(enc) && canAct(user.role, "adviseAdmission");
  // The unsigned note's "Sign & Advise Admission": as before, except never on
  // a visit that has ended.
  const adviseFromNote = !visitEnded(enc);
  const adviceReached =
    ENCOUNTER_STATUS_ORDER.indexOf(enc.status as EncounterStatus) >=
    ENCOUNTER_STATUS_ORDER.indexOf("admission_advised");
  // Follow-ups: this consultation's open one (recorded here, at most one), and
  // the rest of the patient's, so the consultant sees what was asked before.
  const now = new Date();
  const followUps = await followUpsForPatient(pt.id);
  const openFollowUp = followUps.find(
    (f) => f.encounterId === enc.id && followUpFlags(f, now).open
  );
  const earlierFollowUps = followUps.filter((f) => f !== openFollowUp);
  const visitOpen = enc.status !== "billed" && !enc.endedAt;
  // Ended but not billed now, and not closed: was its final bill voided?
  const voids = !visitOpen && !closed && enc.status !== "billed" ? await voidCount(id) : 0;
  const closedNote = closed
    ? `This visit was closed as ${ENCOUNTER_STATUS[enc.status as EncounterStatus]}, so nothing more can be added to it.`
    : reopenedForBilling(enc, voids)
      ? VOIDED_VISIT_NOTE
      : "This visit is closed: it has been billed or has ended, so nothing more can be added to it.";
  const followUpRecordable =
    visitOpen && enc.type === "opd" && (RECORDABLE_STAGES as string[]).includes(enc.status);
  const canRecordFollowUp = canAct(user.role, "recommendFollowUp");
  const canCancelFollowUp = canAct(user.role, "cancelFollowUp");
  const canOpenFollowUps = canAccess(user.role, "/follow-ups");
  const followUpClosedNote = !visitOpen
    ? "This visit is closed, so a follow-up can no longer be recorded on it."
    : enc.type !== "opd" || ENCOUNTER_STATUS_ORDER.indexOf(enc.status as EncounterStatus) > ENCOUNTER_STATUS_ORDER.indexOf("consulted")
      ? "Follow-ups are recorded on out-patient consultations. This visit has moved on to admission."
      : "A follow-up can be recorded once the consultation has started.";

  // Before the first note, a consultant who practises several specialties
  // (0020) may have the visit filed under another of them; the note template
  // follows. Refused once any note exists (changeVisitSpecialty).
  const doctorSpecialties = writesNote && notes.length === 0 && visitOpen && !closed ? await specialtiesOf(doc) : [];
  const canChangeSpecialty = doctorSpecialties.length > 1 && canAct(user.role, "changeVisitSpecialty");

  // An eye clinic visit (Specialty EMR Phase 3): the latest refraction, read
  // only at the top, with "Copy Refraction to Note" for the unsigned note, and
  // the doctor may record one here (recordRefraction) as the refractionist does
  // from the Refraction Queue.
  const eyeClinic = await isEyeClinic(enc.department);
  const refractions = eyeClinic ? await refractionsFor(id) : [];
  const latestRefraction = refractions[0];
  const refractionBy = latestRefraction ? await recorderNames([latestRefraction.recordedBy]) : new Map<number, string>();
  const recordsRefraction = eyeClinic && visitOpen && !closed && canAct(user.role, "recordRefraction");
  // The doctor's own refraction form opens from a link (?refraction=record), so
  // the note stays where it is and one click away.
  const refractionFormOpen = recordsRefraction && (await searchParams)?.refraction === "record";
  const NOTE_FORM_ID = "consultation-note-form";

  const printLink = (
    <Link href={printHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
      <Printer size={14} />
      Print Prescription
    </Link>
  );

  return (
    <>
      {/* No page breadcrumb (owner decision): the app header carries the one breadcrumb, role and section.
          The way back the old breadcrumb gave is the first header action. */}
      <PageHeader
        title="Consultation"
        // UI-08: the booked stamp is dated unless it was today ("Booked 13 Oct, 5:01 pm" on a carried visit).
        subtitle={`${enc.department} · Consultant ${doc.name} · Booked ${fmtWhen(enc.startedAt, now)}`}
        actions={
          <>
            <BackLink href="/doctor">Back to OPD Queue</BackLink>
            {printLink}
          </>
        }
      />

      <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />

      <ReadOnlyNotice show={!writesNote} />

      {/* ── The gauge cluster. Read before the note is opened. ───────────── */}
      <Panel
        title="Vitals"
        note={
          <span className="tnum">
            {latestVitals ? vitalsTakenAt(latestVitals, vitalsRecorders) : "Nursing has not recorded a set yet"}
          </span>
        }
        className="mb-[20px]"
        bodyClassName="p-0"
      >
        <VitalsInstrument v={latestVitals} />
      </Panel>

      {eyeClinic && (
        <div id="refraction" className="scroll-mt-[80px]">
        <Panel
          title="Refraction"
          note={
            <span className="tnum">
              {latestRefraction
                ? `${refractionBy.get(latestRefraction.recordedBy) ?? "Name not recorded"} · ${fmtDateTime(latestRefraction.recordedAt)}${refractions.length > 1 ? ` · latest of ${refractions.length}` : ""}`
                : "Not recorded yet on this visit"}
            </span>
          }
          actions={
            latestRefraction && writesNote && !signedNote && !closed ? (
              <CopyRefractionIntoNote values={notePrefill(latestRefraction)} formId={NOTE_FORM_ID} />
            ) : undefined
          }
          className="mb-[20px]"
          bodyClassName="p-0"
        >
          {latestRefraction ? (
            <RefractionSummary r={latestRefraction} />
          ) : (
            <PadEmpty>
              No refraction on this visit yet. The refractionist records it from the Refraction Queue
              {recordsRefraction ? ", or record it below." : "."}
            </PadEmpty>
          )}
          {recordsRefraction && !refractionFormOpen && (
            <div className="border-t border-line px-gutter py-[12px]">
              <Link
                href={`${here}?refraction=record#refraction`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                {latestRefraction ? "Record a Repeat Refraction" : "Record Refraction"}
              </Link>
            </div>
          )}
          {refractionFormOpen && (
            <div className="border-t border-line pt-[14px]">
              <form action={recordRefraction}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="encounterId" value={enc.id} />
                <input type="hidden" name="returnTo" value={here} />
                <div className="px-gutter-sm pb-[16px] sm:px-gutter">
                  <RefractionFields />
                </div>
                <NoteActionBar sticky={false} note="Saved as a new refraction on this visit; earlier ones are kept.">
                  <Link href={here} className={buttonVariants({ variant: "ghost", size: "md" })}>
                    Cancel
                  </Link>
                  <SubmitButton variant="secondary">Save Refraction</SubmitButton>
                </NoteActionBar>
              </form>
            </div>
          )}
        </Panel>
        </div>
      )}

      <div className="grid grid-cols-12 gap-stack">
        {/* ── Clinical note ─────────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-7">
          {canChangeSpecialty && (
            <Panel title="Visit Specialty" className="mb-[20px]" bodyClassName="px-gutter py-[14px]">
              <form action={changeVisitSpecialty} className="flex flex-col gap-[10px] md:flex-row md:items-end">
                <input type="hidden" name="encounterId" value={enc.id} />
                <FieldGrid className="min-w-0 flex-1">
                  <Field
                    label="Specialty"
                    span={12}
                    hint={`${doc.name} sees patients in ${doctorSpecialties.join(", ")}. Change it only before writing the note; the note's template follows the specialty.`}
                  >
                    <Select name="department" defaultValue={enc.department} required>
                      {doctorSpecialties.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </FieldGrid>
                <SubmitButton variant="secondary">Change Specialty</SubmitButton>
              </form>
            </Panel>
          )}
          {closed && !signedNote ? (
            <VisitClosedPanel c={{ ...enc, closedByName }} />
          ) : (
            <Panel
              title={signedTemplate.title}
              actions={
                signedNote ? (
                  <Badge tone="ok" dot>
                    Signed
                  </Badge>
                ) : writesNote ? (
                  <Badge tone="info" dot>
                    Unsigned draft
                  </Badge>
                ) : (
                  <Badge tone="neutral" dot>
                    Not signed yet
                  </Badge>
                )
              }
              bodyClassName="p-0"
            >
              {signedNote ? (
                <>
                  <NoteDraftSpent draftKey={draftKey} />
                  <NoteReadBands>
                    <TemplateView template={signedTemplate} payload={signedNote.payload} mode="consult" />
                  </NoteReadBands>
                  <NoteAddenda noteId={signedNote.id} returnTo={`/doctor/consult/${enc.id}`} />
                  <NoteActionBar
                    sticky={false}
                    note={
                      <>
                        <CheckCircle2 size={13} className="shrink-0 text-ok" />
                        {`${signedByText(signer)} · ${fmtDateTime(signedNote.createdAt)}`}
                      </>
                    }
                  >
                    {printLink}
                    {canAdvise ? (
                      <form action={adviseAdmission}>
                        <SubmissionToken />
                        <input type="hidden" name="encounterId" value={enc.id} />
                        <SubmitButton variant="secondary">
                          <BedDouble size={14} />
                          Advise Admission
                        </SubmitButton>
                      </form>
                    ) : closed || !adviceReached ? null : (
                      <Badge tone="warn" dot>
                        Admission advised. Front desk will allot a bed
                      </Badge>
                    )}
                  </NoteActionBar>
                </>
              ) : !writesNote ? (
                <PadEmpty>
                  No consultation note has been signed for this visit yet. The consultant writes and
                  signs it on this screen.
                </PadEmpty>
              ) : (
                /* One of three sibling forms on this screen — never nested, so
                   raising an order can never carry the unsaved note with it. */
                <form action={saveConsultationNote} id={NOTE_FORM_ID}>
                  {/* Enter never signs the note (owner decision, 20 Oct 2026):
                      without this, Enter in a one-line field would press Sign &
                      Advise Admission. Keep it first in the form. */}
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={enc.id} />
                  <input type="hidden" name="templateKey" value={template.key} />
                  {/* The specialty this form was drawn for: the sign refuses it if the visit's changed meanwhile. */}
                  <input type="hidden" name="department" value={enc.department} />
                  {/* Raising a lab order or prescription redirects back to this
                      screen, which would otherwise blank the uncontrolled note. */}
                  <NoteDraftKeeper draftKey={draftKey} />
                  <NoteBands>
                    <TemplateForm template={template} mode="consult" specialty={specialtySection} />
                  </NoteBands>
                  {/* Tidies one field of the unsigned note on a click; the doctor still signs it. */}
                  {aiTidy && <AiTidyNote encounterId={enc.id} namePrefix="f_" />}
                  {/* Both buttons sign the note (UI-07): advising admission
                      from an unsigned note signs it too, so it sits with the
                      final action, past the split, and says so. Print
                      Prescription stays in the page header. */}
                  <NoteActionBar
                    note={
                      <>
                        <Lock size={12} className="shrink-0" />
                        {adviseFromNote ? "Both buttons sign the note. " : ""}Signing is final: a note cannot be edited, withdrawn or unsigned.
                      </>
                    }
                  >
                    {/* Not on a visit that has ended (D-06): the action refuses it too. */}
                    {adviseFromNote && (
                      <SubmitButton name="intent" value="advise" variant="secondary">
                        <BedDouble size={14} />
                        Sign &amp; Advise Admission
                      </SubmitButton>
                    )}
                    <SubmitButton name="intent" value="sign" size="lg">
                      <PenLine size={14} />
                      Sign &amp; Save Note
                    </SubmitButton>
                  </NoteActionBar>
                </form>
              )}
            </Panel>
          )}
        </div>

        {/* ── Order pad ─────────────────────────────────────────────────── */}
        <div className="col-span-12 space-y-stack xl:col-span-5">
          <InvestigationsPanel
            encounterId={enc.id}
            returnTo={here}
            rows={investigations}
            canOrder={visitOpen && canAct(user.role, "addLabOrder")}
            closedNote={visitOpen ? undefined : closedNote}
            empty={
              canAct(user.role, "addLabOrder")
                ? "No investigations ordered for this visit yet. A laboratory test goes to the lab, an imaging study to the Radiology worklist, and both to the bill at once."
                : "No investigations ordered for this visit."
            }
          />

          <PrescriptionPanel
            title="Prescription"
            encounterId={enc.id}
            returnTo={here}
            rxs={rxs}
            canPrescribe={visitOpen && canAct(user.role, "addPrescription")}
            closedNote={visitOpen ? undefined : closedNote}
            empty={
              canAct(user.role, "addPrescription")
                ? "Nothing prescribed yet. Drugs added here print on the prescription the patient carries out."
                : "Nothing prescribed for this visit."
            }
          />

          {aiExplain && rxs.length > 0 && <AiInteractionExplainer encounterId={enc.id} />}

          <Panel
            title="Follow-up"
            actions={
              canOpenFollowUps ? <CardLink href="/follow-ups">All follow-ups</CardLink> : undefined
            }
            bodyClassName="p-0"
          >
            {openFollowUp ? (
              <PadList>
                <PadRow>
                  <div className="flex flex-wrap items-center justify-between gap-[8px]">
                    <span className="text-body-sm font-semibold text-ink tnum">
                      Due {fmtDate(openFollowUp.dueOn)}
                    </span>
                    <FollowUpBadges f={openFollowUp} now={now} />
                  </div>
                  <p className="mt-[4px] whitespace-pre-line text-label text-ink">
                    {openFollowUp.instructions}
                  </p>
                  <p className="mt-[4px] text-caption text-ink-3">
                    <FollowUpOutcome f={openFollowUp} />
                    {canOpenFollowUps && (
                      <>
                        {" · "}
                        <Link href={`/follow-ups/${openFollowUp.id}`} className="font-medium text-accent hover:underline">
                          Open follow-up
                        </Link>
                      </>
                    )}
                  </p>
                </PadRow>
              </PadList>
            ) : (
              <PadEmpty>
                {!followUpRecordable
                  ? followUpClosedNote
                  : canRecordFollowUp
                    ? "No follow-up recorded for this consultation yet. Once recorded, the front desk books it from the follow-up list."
                    : "No follow-up recorded for this consultation. The consultant records one here."}
              </PadEmpty>
            )}

            {earlierFollowUps.length > 0 && (
              <div className="border-t border-line">
                <p className="microlabel px-gutter pb-[4px] pt-[12px]">
                  {openFollowUp ? "Other follow-ups" : "Previous follow-ups"} of this patient
                </p>
                <PadList>
                  {earlierFollowUps.slice(0, 6).map((f) => (
                    <PadRow key={f.id}>
                      <div className="flex flex-wrap items-center justify-between gap-[8px]">
                        <span className="text-label font-medium text-ink tnum">
                          Due {fmtDate(f.dueOn)} · {f.consultantName}
                        </span>
                        <FollowUpBadges f={f} now={now} />
                      </div>
                      <p className="mt-[2px] line-clamp-2 text-caption text-ink-2">{f.instructions}</p>
                      <p className="mt-[2px] text-caption text-ink-3">
                        <FollowUpOutcome f={f} />
                      </p>
                    </PadRow>
                  ))}
                </PadList>
                {earlierFollowUps.length > 6 && (
                  <p className="px-gutter pb-[12px] text-caption text-ink-3">
                    {earlierFollowUps.length - 6} more on the{" "}
                    <Link href={`/patients/${pt.id}?tab=follow-ups`} className="font-medium text-accent hover:underline">
                      patient record
                    </Link>
                    .
                  </p>
                )}
              </div>
            )}

            {openFollowUp && canCancelFollowUp && (
              <RaiseBlock title="Cancel this follow-up">
                <CancelFollowUpForm
                  followUpId={openFollowUp.id}
                  returnTo={here}
                />
              </RaiseBlock>
            )}

            {/* Sibling form four: recording a follow-up posts on its own. */}
            {!openFollowUp && followUpRecordable && canRecordFollowUp && (
              <form action={recommendFollowUp}>
                <input type="hidden" name="encounterId" value={enc.id} />
                <RaiseBlock title="Recommend a follow-up">
                  <FieldGrid className="gap-y-[12px]">
                    {/* The whole row: in the side column at 1280 half a row cuts "On a date (below)". */}
                    <Field label="Due in" span={12} required>
                      <Select name="dueIn" defaultValue="" required>
                        <option value="" disabled>
                          Choose…
                        </option>
                        {DUE_PRESETS.map((n) => (
                          <option key={n} value={n}>
                            {n} days
                          </option>
                        ))}
                        <option value="custom">On a date (below)</option>
                      </Select>
                    </Field>
                    <Field label="Date" span={6} hint="Used when Due in is set to a date.">
                      <Input
                        type="date"
                        name="dueDate"
                        min={isoDate(followUpWindows(now).today)}
                        className="tnum"
                      />
                    </Field>
                    <Field label="Instructions" span={12} required>
                      <Textarea
                        name="instructions"
                        required
                        rows={3}
                        maxLength={500}
                        placeholder="What the review is for, and anything the patient should bring"
                      />
                    </Field>
                    <div className="col-span-12 flex justify-end">
                      <SubmitButton variant="secondary">
                        <CalendarCheck size={14} />
                        Record Follow-up
                      </SubmitButton>
                    </div>
                  </FieldGrid>
                </RaiseBlock>
              </form>
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
