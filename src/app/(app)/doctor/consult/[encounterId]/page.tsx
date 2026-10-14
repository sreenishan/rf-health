import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, BedDouble, CalendarCheck, CheckCircle2, Lock, PenLine, Printer } from "lucide-react";
import {
  db,
  clinicalNote,
  consultant,
  encounter,
  labOrder,
  patient,
  prescription,
  service,
  vitals, first } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { encounterNoteTemplate, noteSpecialtySection } from "@/lib/specialties";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { TemplateForm } from "@/components/template-form";
import { NoteDraftKeeper, NoteDraftSpent } from "@/components/note-draft-keeper";
import { TemplateView } from "@/components/template-view";
import { NoteAddenda } from "@/components/note-addenda";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import {
  addLabOrder,
  addPrescription,
  adviseAdmission,
  saveConsultationNote,
} from "@/app/actions/clinical";
import { recommendFollowUp } from "@/app/actions/follow-up";
import {
  DUE_PRESETS,
  OPEN_FOLLOW_UP,
  RECORDABLE_STAGES,
  followUpWindows,
  followUpsForPatient,
} from "@/lib/follow-up";
import { CancelFollowUpForm, FollowUpBadges, FollowUpOutcome } from "@/app/(app)/follow-ups/_lib/follow-up-ui";
import { isoDate } from "@/app/(app)/appointments/_lib/scheduling";
import { canAct } from "@/lib/action-roles";
import {
  DOSE_OPTIONS,
  DRUG_SUGGESTIONS,
  DURATION_OPTIONS,
  FREQUENCY_OPTIONS,
  noteMode,
} from "../../_lib/notes";
import { VitalsInstrument, latestByEncounter, vitalsTakenAt } from "../../_lib/vitals";
import {
  ActionSplit,
  NoteActionBar,
  NoteBands,
  NoteReadBands,
  PadEmpty,
  PadList,
  PadRow,
  RaiseBlock,
  SigToken,
} from "../../_lib/clinical-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ConsultationPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId } = await params;
  const id = Number(encounterId);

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
  const signedNote = notes.find(
    (n) => n.templateKey === template.key && noteMode(template, n.payload) === "consult"
  );
  // The specialty's own fields, asked for after the template's sections. A
  // signed note reads its fields from its own snapshot instead.
  const specialtySection = signedNote ? null : await noteSpecialtySection(enc.department);
  // The unsigned note's draft is the signed-in doctor's own (see NoteDraftKeeper).
  const draftKey = `consult-${user.id}-${enc.id}`;

  const labs = await db
      .select()
      .from(labOrder)
      .where(eq(labOrder.encounterId, id))
      .orderBy(asc(labOrder.orderedAt));
  const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, id))
      .orderBy(asc(prescription.orderedAt));

  const labServices = await db
      .select()
      .from(service)
      .where(eq(service.category, "Laboratory"))
      .orderBy(asc(service.name));
  const pharmacy = await db
      .select()
      .from(service)
      .where(eq(service.category, "Pharmacy"))
      .orderBy(asc(service.name));
  const drugOptions = pharmacy.length ? pharmacy.map((p) => p.name) : [...DRUG_SUGGESTIONS];

  const latestVitals = latestByEncounter(
    (await db.select().from(vitals).where(eq(vitals.encounterId, id)))
  ).get(id);

  const here = `/doctor/consult/${id}`;
  const printHref = `/print/prescription/${id}`;
  const canAdvise =
    ENCOUNTER_STATUS_ORDER.indexOf(enc.status as EncounterStatus) <
    ENCOUNTER_STATUS_ORDER.indexOf("admission_advised");
  const labTotal = labs.reduce((sum, l) => sum + l.rate, 0);

  // Follow-ups: this consultation's open one (recorded here, at most one), and
  // the rest of the patient's, so the consultant sees what was asked before.
  const now = new Date();
  const followUps = await followUpsForPatient(pt.id);
  const openFollowUp = followUps.find(
    (f) => f.encounterId === enc.id && (OPEN_FOLLOW_UP as string[]).includes(f.status)
  );
  const earlierFollowUps = followUps.filter((f) => f !== openFollowUp);
  const visitOpen = enc.status !== "billed" && !enc.endedAt;
  const followUpRecordable =
    visitOpen && enc.type === "opd" && (RECORDABLE_STAGES as string[]).includes(enc.status);
  const canRecordFollowUp = canAct(user.role, "recommendFollowUp");
  const canCancelFollowUp = canAct(user.role, "cancelFollowUp");
  const canOpenAppointments = canAccess(user.role, "/appointments/0");
  const canOpenFollowUps = canAccess(user.role, "/follow-ups");
  const followUpClosedNote = !visitOpen
    ? "This visit is closed, so a follow-up can no longer be recorded on it."
    : enc.type !== "opd" || ENCOUNTER_STATUS_ORDER.indexOf(enc.status as EncounterStatus) > ENCOUNTER_STATUS_ORDER.indexOf("consulted")
      ? "Follow-ups are recorded on out-patient consultations. This visit has moved on to admission."
      : "A follow-up can be recorded once the consultation has started.";

  const printLink = (
    <Link href={printHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
      <Printer size={14} />
      Print Prescription
    </Link>
  );

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/doctor" className="inline-flex items-center gap-1 hover:text-accent">
            <ArrowLeft size={12} />
            OPD Queue
          </Link>
        }
        title="Consultation"
        subtitle={`${enc.department} · ${doc.name} · Booked ${fmtTime(enc.startedAt)}`}
        actions={printLink}
      />

      <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />

      {/* ── The gauge cluster. Read before the note is opened. ───────────── */}
      <Panel
        title="Vitals"
        actions={
          <span className="tnum text-[11px] text-ink-3">
            {latestVitals ? vitalsTakenAt(latestVitals) : "Nursing has not recorded a set yet"}
          </span>
        }
        className="mb-4"
        bodyClassName="p-0"
      >
        <VitalsInstrument v={latestVitals} />
      </Panel>

      <div className="grid grid-cols-12 gap-4">
        {/* ── Clinical note ─────────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-7">
          <Panel
            title={template.title}
            actions={
              signedNote ? (
                <Badge tone="ok" dot>
                  Signed
                </Badge>
              ) : (
                <Badge tone="info" dot>
                  Unsigned draft
                </Badge>
              )
            }
            bodyClassName="p-0"
          >
            {signedNote ? (
              <>
                <NoteDraftSpent draftKey={draftKey} />
                <NoteReadBands>
                  <TemplateView template={template} payload={signedNote.payload} mode="consult" />
                </NoteReadBands>
                <NoteAddenda noteId={signedNote.id} returnTo={`/doctor/consult/${enc.id}`} />
                <NoteActionBar
                  sticky={false}
                  note={
                    <>
                      <CheckCircle2 size={13} className="shrink-0 text-ok" />
                      Signed by {doc.name} · {fmtDateTime(signedNote.createdAt)}
                    </>
                  }
                >
                  {printLink}
                  {canAdvise ? (
                    <form action={adviseAdmission}>
                      <input type="hidden" name="encounterId" value={enc.id} />
                      <Button type="submit" variant="secondary">
                        <BedDouble size={14} />
                        Advise Admission
                      </Button>
                    </form>
                  ) : (
                    <Badge tone="warn" dot>
                      Admission advised. Front desk will allot a bed
                    </Badge>
                  )}
                </NoteActionBar>
              </>
            ) : (
              /* One of three sibling forms on this screen — never nested, so
                 raising an order can never carry the unsaved note with it. */
              <form action={saveConsultationNote}>
                <input type="hidden" name="encounterId" value={enc.id} />
                <input type="hidden" name="templateKey" value={template.key} />
                {/* Raising a lab order or prescription redirects back to this
                    screen, which would otherwise blank the uncontrolled note. */}
                <NoteDraftKeeper draftKey={draftKey} />
                <NoteBands>
                  <TemplateForm template={template} mode="consult" specialty={specialtySection} />
                </NoteBands>
                <NoteActionBar
                  note={
                    <>
                      <Lock size={12} className="shrink-0" />
                      Signing is final. A note cannot be edited, withdrawn or unsigned.
                    </>
                  }
                >
                  {printLink}
                  <Button type="submit" name="intent" value="advise" variant="secondary">
                    <BedDouble size={14} />
                    Advise Admission
                  </Button>
                  <ActionSplit />
                  <Button type="submit" name="intent" value="sign" size="lg">
                    <PenLine size={14} />
                    Sign &amp; Save Note
                  </Button>
                </NoteActionBar>
              </form>
            )}
          </Panel>
        </div>

        {/* ── Order pad ─────────────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-5 space-y-4">
          <Panel
            title="Lab Orders"
            actions={
              labs.length > 0 && (
                <span className="tnum text-[11px] text-ink-3">
                  {labs.length} raised · {inr(labTotal)}
                </span>
              )
            }
            bodyClassName="p-0"
          >
            {labs.length > 0 ? (
              <PadList>
                {labs.map((l, i) => (
                  <PadRow key={l.id} index={i + 1}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium leading-snug text-ink">
                        {l.testName}
                      </span>
                      <span className="tnum shrink-0 text-[12.5px] text-ink">{inr(l.rate)}</span>
                    </div>
                    <p className="mt-0.5 text-[11px] tnum text-ink-3">
                      Raised {fmtTime(l.orderedAt)}
                    </p>
                  </PadRow>
                ))}
              </PadList>
            ) : (
              <PadEmpty>
                No investigations raised for this visit yet. Anything added here reaches the lab and
                the bill at once.
              </PadEmpty>
            )}

            {/* Sibling form two: raising a lab order posts on its own. */}
            <form key={`lab-${labs.length}`} action={addLabOrder}>
              <input type="hidden" name="encounterId" value={enc.id} />
              <input type="hidden" name="returnTo" value={here} />
              <RaiseBlock title="Raise an investigation">
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Select name="serviceId" defaultValue="" required aria-label="Investigation">
                      <option value="" disabled>
                        Select a test…
                      </option>
                      {labServices.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} · {inr(s.rate)}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <Button type="submit" variant="secondary">
                    Add
                  </Button>
                </div>
              </RaiseBlock>
            </form>
          </Panel>

          <Panel
            title="Prescription"
            actions={
              rxs.length > 0 && (
                <span className="tnum text-[11px] text-ink-3">
                  {rxs.length} drug{rxs.length === 1 ? "" : "s"}
                </span>
              )
            }
            bodyClassName="p-0"
          >
            {rxs.length > 0 ? (
              <PadList>
                {rxs.map((r, i) => (
                  <PadRow key={r.id} index={i + 1}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-[12.5px] font-medium leading-snug text-ink">
                        {r.drugName}
                      </span>
                      <span className="microlabel shrink-0 tnum">Qty {r.quantity}</span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px] text-ink-2">
                      <span className="tnum">{r.dose}</span>
                      <SigToken>{r.frequency}</SigToken>
                      <span className="text-ink-3">for {r.duration}</span>
                    </div>
                  </PadRow>
                ))}
              </PadList>
            ) : (
              <PadEmpty>
                Nothing prescribed yet. Drugs added here print on the prescription the patient
                carries out.
              </PadEmpty>
            )}

            {/* Sibling form three. */}
            <form key={`rx-${rxs.length}`} action={addPrescription}>
              <input type="hidden" name="encounterId" value={enc.id} />
              <input type="hidden" name="returnTo" value={here} />
              <RaiseBlock title="Prescribe a drug">
                <FieldGrid className="gap-y-3">
                  <Field label="Drug" span={12} required>
                    <Input
                      name="drugName"
                      list="drug-options"
                      required
                      autoComplete="off"
                      placeholder="e.g. Tab. Paracetamol 650mg"
                    />
                    <datalist id="drug-options">
                      {drugOptions.map((d) => (
                        <option key={d} value={d} />
                      ))}
                    </datalist>
                  </Field>
                  <Field label="Dose" span={4} required>
                    <Select name="dose" defaultValue="1 tab" required>
                      {DOSE_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Frequency" span={8} required>
                    <Select name="frequency" defaultValue="1-0-1" required>
                      {FREQUENCY_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Duration" span={4} required>
                    <Select name="duration" defaultValue="5 days" required>
                      {DURATION_OPTIONS.map((d) => (
                        <option key={d} value={d}>
                          {d}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Quantity" span={4} required>
                    <Input name="quantity" type="number" min={1} defaultValue={10} required />
                  </Field>
                  <div className="col-span-12 md:col-span-4 flex items-end justify-end">
                    <Button type="submit" variant="secondary" className="w-full">
                      Add to pad
                    </Button>
                  </div>
                </FieldGrid>
              </RaiseBlock>
            </form>
          </Panel>

          <Panel
            title="Follow-up"
            actions={
              canOpenFollowUps ? (
                <Link href="/follow-ups" className="text-[11px] font-medium text-accent hover:underline">
                  All follow-ups
                </Link>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            {openFollowUp ? (
              <PadList>
                <PadRow>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-ink tnum">
                      Due {fmtDate(openFollowUp.dueOn)}
                    </span>
                    <FollowUpBadges f={openFollowUp} now={now} />
                  </div>
                  <p className="mt-1 whitespace-pre-line text-[12.5px] leading-snug text-ink">
                    {openFollowUp.instructions}
                  </p>
                  <p className="mt-1 text-[11.5px] text-ink-3">
                    <FollowUpOutcome f={openFollowUp} canOpenAppointments={canOpenAppointments} />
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
                <p className="microlabel px-3 pb-1 pt-2.5">
                  {openFollowUp ? "Other follow-ups" : "Previous follow-ups"} of this patient
                </p>
                <PadList>
                  {earlierFollowUps.slice(0, 6).map((f) => (
                    <PadRow key={f.id}>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[12px] font-medium text-ink tnum">
                          Due {fmtDate(f.dueOn)} · {f.consultantName}
                        </span>
                        <FollowUpBadges f={f} now={now} />
                      </div>
                      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-ink-2">{f.instructions}</p>
                      <p className="mt-0.5 text-[11px] text-ink-3">
                        <FollowUpOutcome f={f} canOpenAppointments={canOpenAppointments} />
                      </p>
                    </PadRow>
                  ))}
                </PadList>
                {earlierFollowUps.length > 6 && (
                  <p className="px-3 pb-2.5 text-[11.5px] text-ink-3">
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
                  booked={openFollowUp.status === "booked"}
                />
              </RaiseBlock>
            )}

            {/* Sibling form four: recording a follow-up posts on its own. */}
            {!openFollowUp && followUpRecordable && canRecordFollowUp && (
              <form action={recommendFollowUp}>
                <input type="hidden" name="encounterId" value={enc.id} />
                <RaiseBlock title="Recommend a follow-up">
                  <FieldGrid className="gap-y-3">
                    <Field label="Due in" span={6} required>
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
                      <Button type="submit" variant="secondary">
                        <CalendarCheck size={14} />
                        Record Follow-up
                      </Button>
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
