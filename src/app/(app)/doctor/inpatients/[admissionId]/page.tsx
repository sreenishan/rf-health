import { asc, desc, eq } from "drizzle-orm";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BedDouble, CheckCircle2, FileSignature, FlaskConical, Hourglass, Lock, Pill, Printer } from "lucide-react";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  consultant,
  encounter,
  patient,
  prescription,
  vitals,
  ward, first } from "@/lib/db";
import { encounterNoteTemplate, noteSpecialtySection } from "@/lib/specialties";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { recorderNames, signedByText, signerOf, signersById } from "@/lib/signers";
import { recordedByText, recorderName } from "@/lib/recorded-by";
import { WardNotes, wardNotesFilter } from "@/components/ward-notes";
import { canAct } from "@/lib/action-roles";
import { dayOfStay, inr } from "@/lib/money";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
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
import { PageHeader, Panel, Stat } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell, StatValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_500, stackCell } from "@/components/ui/stacked-table";
import { dischargePatient, saveRoundNote } from "@/app/actions/clinical";
import { DISCHARGE_TEMPLATE, DISCHARGE_TEMPLATE_KEY, noteMode } from "../../_lib/notes";
import { DISCHARGE_TYPE_LABEL, dischargeTypeLabel, type SummaryFilter } from "@/lib/discharge";
import { summaryOfAdmission } from "@/lib/discharge-data";
import { SummaryStatusBadge } from "@/app/(app)/summaries/_lib/summary-ui";
import { StartDischarge } from "../../_lib/start-discharge";
import {
  HistoryReading,
  VitalsInstrument,
  latestByEncounter,
  spo2Flag,
  tempFlag,
  vitalsTakenAt,
} from "../../_lib/vitals";
import { NoteActionBar, NoteBands, NoteReadBands, PadEmpty } from "../../_lib/clinical-ui";
import { encounterInvestigations } from "../../_lib/investigations";
import { InvestigationsPanel, PrescriptionPanel, investigationsTotal } from "../../_lib/order-pad";
import { requirePageAccess } from "@/lib/auth";
import { voidCount } from "@/lib/billing";
import { currentDietOrder, dietOrderHistory } from "@/lib/dietary-data";
import { orderDiet, discontinueDiet } from "@/app/actions/dietary";
import { DIET_TYPE_LABEL, DIET_TYPES, type DietType } from "@/lib/db/dietary-schema";
import { VOIDED_VISIT_NOTE, reopenedForBilling } from "@/lib/void-reopen";
import { handoverConsultants, stayMovements } from "@/lib/stay-movements";
import { ChangeConsultantForm, StayMovementsList } from "@/components/stay-transfers";
import { parseId } from "@/lib/ids";
import { MarChart } from "@/components/mar-chart";
import { marChart, marDay } from "@/lib/mar-data";
import { istDayKey } from "@/lib/mar";

export const dynamic = "force-dynamic";

/** The side column's vitals history: a compact table from 420px of card, stacked readings below. */
const VITALS = STACK_500;

/**
 * Hospital feedback round 1 (1.4): the stay's ward round notes and nursing
 * notes are one time-ordered list with an All / Ward round / Nursing filter
 * (WardNotes, shared with the nurse's ward chart, `?notes=`), in place of the
 * round notes under Clinical Notes and the Nursing Notes panel. A round note a
 * nurse entered on a doctor's behalf says so, and any doctor confirms it there
 * (Confirm Note). Clinical Notes keeps the consultation note and the discharge
 * summary.
 */
export default async function InpatientChartPage({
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
      .select()
      .from(admission)
      .innerJoin(encounter, eq(encounter.id, admission.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(admission.id, id)).then(first);
  if (!row) notFound();

  const adm = row.admission;
  const enc = row.encounter;
  const pt = row.patient;
  const doc = row.consultant;

  // Most recent occupancy — the bed they are in now, or the one they were
  // discharged from once it has been released back to the ward.
  const place = await db
      .select({ bedNumber: bed.bedNumber, wardName: ward.name, dailyRate: ward.dailyRate })
      .from(bedOccupancy)
      .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .where(eq(bedOccupancy.admissionId, id))
      .orderBy(desc(bedOccupancy.fromTs), desc(bedOccupancy.id)).then(first);

  const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, enc.id))
      .orderBy(asc(clinicalNote.createdAt), asc(clinicalNote.id));

  // The template this stay's notes are written in: the one its first note used,
  // else the specialty's current one. New round notes follow it.
  const template = await encounterNoteTemplate(enc, notes);
  // Each signed note's own definition (0019); notes from before read in the current template.
  const stored = await storedTemplates(notes);
  // Who signed each note: the login on the note, never the consultant of record.
  const signers = await signersById(notes.map((n) => n.authoredBy));
  // The specialty's own fields, asked for after the round sections.
  const specialtySection = adm.dischargedAt ? null : await noteSpecialtySection(enc.department);

  const vitalRows = await db
      .select()
      .from(vitals)
      .where(eq(vitals.encounterId, enc.id))
      .orderBy(desc(vitals.recordedAt), desc(vitals.id));
  const latestVitals = latestByEncounter(vitalRows).get(enc.id);

  // Who recorded each vitals set, by name (the nursing notes name theirs in WardNotes).
  const recorders = await recorderNames(vitalRows.map((v) => v.recordedBy));

  const investigations = await encounterInvestigations(enc.id);

  const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, enc.id))
      // A stay's prescribing over many days: the latest prescribing first (owner, 30 Nov 2026). Lines saved
      // together share one orderedAt and keep the order they were written in.
      .orderBy(desc(prescription.orderedAt), asc(prescription.id));

  const here = `/doctor/inpatients/${id}`;
  const discharged = adm.dischargedAt !== null;
  // The medication chart (MAR, owner decisions 28 Nov 2026): doctors record doses and stop medicines too.
  const marNow = new Date();
  const marStay = { admittedAt: adm.admittedAt, dischargedAt: adm.dischargedAt };
  const mar = await marChart(adm, enc.id, marNow, marDay(sp.day, marStay, marNow));
  // Orders and prescriptions are taken until the stay ends; the server refuses
  // them on a billed or ended encounter in any case.
  const chartOpen = !discharged && enc.status !== "billed" && !enc.endedAt;
  // A stay whose final bill was voided is reopened for billing only (D-06).
  const voids = !chartOpen && enc.status !== "billed" ? await voidCount(enc.id) : 0;
  const closedNote = reopenedForBilling(enc, voids)
    ? VOIDED_VISIT_NOTE
    : "This stay has ended, so nothing more can be added to it.";
  const stay = dayOfStay(adm.admittedAt, adm.dischargedAt ?? new Date());
  const labTotal = investigationsTotal(investigations);
  // Round notes and the discharge are the doctor's; anyone else (the
  // administrator, D-09) reads the chart with no form on it.
  const writesRound = canAct(user.role, "saveRoundNote");
  const discharges = canAct(user.role, "dischargePatient");
  const writesSummary = canAct(user.role, "saveDischargeSummaryDraft");

  // Bed moves and consultant changes during this stay (GAP-005). The treating
  // consultant may be handed over while the stay is open.
  const movements = (await stayMovements([adm.id])).get(adm.id) ?? [];
  const canHandOver = chartOpen && enc.status === "admitted" && canAct(user.role, "changeConsultant");
  const offered = canHandOver ? await handoverConsultants() : [];
  // The specialty the patient was admitted under stays the visit's; a consultant
  // of another specialty who took over says so.
  const consultantLine =
    doc.department === enc.department
      ? `${doc.name} · ${enc.department}`
      : `${doc.name} · ${doc.department} (admitted under ${enc.department})`;

  // Dietary Management (0041): current diet order and history for the panel.
  const activeDiet = await currentDietOrder(adm.id);
  const dietHistory = await dietOrderHistory(adm.id);
  const canOrderDiet = chartOpen && canAct(user.role, "orderDiet");

  // The stay's discharge summary (hospital feedback step 3): drafted and
  // signed on its own page (/summaries/<admission>); the discharge is offered
  // here once it is signed, and dischargePatient refuses it before.
  const summaryRecord = await summaryOfAdmission(adm.id);
  const summaryStatus: SummaryFilter = summaryRecord?.summary.status ?? "not_started";
  const summarySigned = !!summaryRecord && summaryRecord.summary.status !== "draft";
  const summaryHref = `/summaries/${adm.id}`;
  const summaryType = summaryRecord?.summary.dischargeType ? DISCHARGE_TYPE_LABEL[summaryRecord.summary.dischargeType] : null;
  const summaryLine = !summaryRecord
    ? "Not started. Draft the summary any time during the stay; the discharge needs it signed."
    : summaryRecord.summary.status === "draft"
      ? `Draft, last saved by ${summaryRecord.updaterName ?? "a doctor"} on ${fmtDateTime(summaryRecord.summary.updatedAt)}. Sign it to discharge.`
      : `Signed by ${summaryRecord.signerName ?? "a doctor"} on ${fmtDateTime(summaryRecord.summary.signedAt)}${summaryType ? ` · ${summaryType}` : ""}.`;
  // The round notes are in the ward notes list (1.4); Clinical Notes keeps the others.
  const isRound = (n: (typeof notes)[number]) =>
    n.templateKey !== DISCHARGE_TEMPLATE_KEY && noteMode(noteTemplateOf(n, stored, template), n.payload) === "round";
  // Shown newest first (owner, 30 Nov 2026); `notes` stays oldest first for the template lookup above.
  const chartNotes = notes.filter((n) => !isRound(n)).reverse();
  const signedCount = notes.filter((n) => n.signed).length;
  const awaitingCount = notes.length - signedCount;
  // Drafts are per user (see NoteDraftKeeper).
  const roundDraftKey = `round-${user.id}-${adm.id}`;

  return (
    <>
      {/* No page breadcrumb (owner decision): the app header carries the one breadcrumb, role and section.
          The way back the old breadcrumb gave is the first header action. */}
      <PageHeader
        title="Inpatient Chart"
        subtitle={`${place?.wardName ?? "Bed not allotted"}${place ? ` · Bed ${place.bedNumber}` : ""} · Day ${stay} of stay · ${doc.name}`}
        actions={
          <>
            <BackLink href="/doctor/inpatients">Back to Inpatients</BackLink>
            {/* The live inpatient summary (hospital feedback step 3): assembled from this chart when printed. */}
            <Link href={`/print/ipd-summary/${adm.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
              <Printer size={14} />
              Print Inpatient Summary
            </Link>
            {/* Medicine requests to Pharmacy (hospital feedback step 4): this stay's, and the request form. */}
            <Link href={`/medicine-requests/${enc.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
              <Pill size={14} />
              Medicine Requests
            </Link>
            {discharged && (
              <Link
                href={`/print/discharge-summary/${enc.id}`}
                className={buttonVariants({ variant: "secondary", size: "md" })}
              >
                <Printer size={14} />
                Print Discharge Summary
              </Link>
            )}
          </>
        }
      />

      <PatientHeader patient={pt} right={<StatusBadge status={enc.status} />} />

      <ReadOnlyNotice show={!writesRound} />

      {/* ── Stay context. Figures first (one card of cells with hairline
          separators, as on the OPD Queue), the facts that carry them after.
          No money on the clinical chart (D-55): the advance stays on the bed
          detail and billing screens. ── */}
      <section aria-label="Stay summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[720px]:grid-cols-4">
            <StatCell label="Day of stay" icon={<Hourglass />}>
              <FigureValue value={`Day ${stay}`} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label tnum text-ink-3">{fmtDate(adm.admittedAt)}</span>
            </StatCell>
            <StatCell label="Bed" icon={<BedDouble />}>
              <FigureValue value={place?.bedNumber ?? "–"} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label text-ink-3">{place?.wardName ?? "Not allotted"}</span>
            </StatCell>
            <StatCell label="Notes signed" icon={<FileSignature />}>
              <FigureValue value={signedCount} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label text-ink-3">
                {awaitingCount > 0 ? `${awaitingCount} awaiting confirmation` : "on this encounter"}
              </span>
            </StatCell>
            <StatCell label="Investigations" icon={<FlaskConical />}>
              <FigureValue value={investigations.length} size="md" className="mt-[6px]" />
              <span className="mt-[2px] text-label tnum text-ink-3">
                {investigations.length ? inr(labTotal) : "none ordered"}
              </span>
            </StatCell>
          </ul>
          {/* The facts on the cells' own 16/18px inset (StatCell), as on the ward chart. */}
          <div className="grid grid-cols-1 gap-x-[24px] gap-y-[12px] border-t border-line px-[16px] py-[14px] sm:px-[18px] @min-[560px]:grid-cols-2 @min-[960px]:grid-cols-4">
            <Stat label="Admitted" value={fmtDateTime(adm.admittedAt)} />
            <Stat label="Admission type" value={adm.admissionType} />
            <Stat label="Consultant" value={consultantLine} />
            <Stat
              label="Attendant"
              value={
                adm.attendantName
                  ? `${adm.attendantName}${adm.attendantPhone ? ` · ${adm.attendantPhone}` : ""}`
                  : "–"
              }
            />
            {adm.dischargedAt && (
              <Stat
                label="Discharged"
                value={
                  <>
                    <time dateTime={adm.dischargedAt.toISOString()}>{fmtDateTime(adm.dischargedAt)}</time>
                    {` · ${dischargeTypeLabel(adm.dischargeType) ?? ""}`}
                  </>
                }
              />
            )}
          </div>
        </Card>
      </section>

      <div className="grid grid-cols-12 gap-stack">
        {/* ── Chart ─────────────────────────────────────────────────────── */}
        <div className="col-span-12 space-y-stack xl:col-span-7">
          <Panel
            title="Clinical Notes"
            note={<span className="tnum">{chartNotes.filter((n) => n.signed).length} signed on this encounter</span>}
            bodyClassName="p-0"
          >
            {chartNotes.length === 0 ? (
              <PadEmpty>
                No consultation note or discharge summary on this encounter yet. Ward round notes are listed with
                the nursing notes.
              </PadEmpty>
            ) : (
              chartNotes.map((n) => {
                const isDischarge = n.templateKey === DISCHARGE_TEMPLATE_KEY;
                // Every saved note reads in the template it was written with.
                const t = noteTemplateOf(n, stored, isDischarge ? DISCHARGE_TEMPLATE : template);
                const mode = isDischarge ? "consult" : noteMode(t, n.payload);
                const heading = isDischarge
                  ? "Discharge Summary"
                  : mode === "round"
                    ? "Ward Round Note"
                    : t.title;
                return (
                  <article key={n.id} className="border-t border-line first:border-t-0">
                    <header className="flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[6px] px-gutter py-[12px]">
                      <div className="min-w-0">
                        <h3 className="text-card-title font-semibold text-ink">{heading}</h3>
                        {n.signed && (
                          <p className="mt-[2px] text-caption text-ink-2">
                            {signedByText(signerOf(signers, n.authoredBy))}
                          </p>
                        )}
                      </div>
                      <span className="flex items-center gap-[8px] text-caption tnum text-ink-3">
                        {fmtDateTime(n.createdAt)}
                        {n.signed && (
                          <Badge tone="ok" dot>
                            Signed
                          </Badge>
                        )}
                      </span>
                    </header>
                    <NoteReadBands>
                      <TemplateView template={t} payload={n.payload} mode={mode} dense />
                    </NoteReadBands>
                    {n.signed && <NoteAddenda noteId={n.id} returnTo={`/doctor/inpatients/${adm.id}`} />}
                  </article>
                );
              })
            )}
          </Panel>

          {!discharged && writesRound && (
            <Panel
              title="Ward Round Note"
              note={
                <span className="tnum">
                  Day {stay} · {fmtDate(new Date())}
                </span>
              }
              bodyClassName="p-0"
            >
              <form action={saveRoundNote}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="admissionId" value={adm.id} />
                <input type="hidden" name="templateKey" value={template.key} />
                {/* Keeps the round note through an order raised meanwhile or a
                    refused save; the count of this doctor's own notes retires it once they sign. */}
                <NoteDraftKeeper
                  draftKey={roundDraftKey}
                  version={notes.filter((n) => n.authoredBy === user.id && n.enteredBy == null).length}
                />
                <NoteBands>
                  <TemplateForm template={template} mode="round" specialty={specialtySection} />
                </NoteBands>
                <NoteActionBar
                  note={
                    <>
                      <Lock size={12} className="shrink-0" />
                      Saved as a fresh signed entry. Earlier notes are never overwritten.
                    </>
                  }
                >
                  <SubmitButton>Save Round Note</SubmitButton>
                </NoteActionBar>
              </form>
            </Panel>
          )}

          {!discharged && (
            <Panel
              title="Discharge Summary"
              actions={<SummaryStatusBadge status={summaryStatus} />}
              bodyClassName="p-0"
            >
              <div className="flex flex-wrap items-center justify-between gap-[12px] px-gutter py-[14px]">
                <p className="max-w-[60ch] text-label text-ink-2">{summaryLine}</p>
                <Link
                  href={summaryHref}
                  className={buttonVariants({ variant: summarySigned || !writesSummary ? "secondary" : "primary", size: "md" })}
                >
                  <FileSignature size={14} />
                  {summaryRecord || !writesSummary ? "Open Discharge Summary" : "Write Discharge Summary"}
                </Link>
              </div>
              {discharges && summarySigned && (
                // D-43: behind "Start discharge", so a ward round never works past the final button.
                <StartDischarge>
                  <form action={dischargePatient}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="admissionId" value={adm.id} />
                    <NoteActionBar
                      sticky={false}
                      note={
                        <>
                          <Lock size={12} className="shrink-0" />
                          Completing discharge releases {place ? `bed ${place.bedNumber}` : "the bed"}
                          {" "}and closes the encounter for billing{summaryType ? ` (${summaryType})` : ""}.
                        </>
                      }
                    >
                      <SubmitButton size="lg">
                        <Printer size={14} />
                        Complete Discharge &amp; Print Summary
                      </SubmitButton>
                    </NoteActionBar>
                  </form>
                </StartDischarge>
              )}
            </Panel>
          )}

          {discharged && (
            <Panel title="Discharged" bodyClassName="p-0">
              <NoteDraftSpent draftKey={roundDraftKey} />
              <div className="flex flex-wrap items-start gap-x-[32px] gap-y-[16px] px-gutter py-[16px]">
                <StatValue
                  label="Length of stay"
                  value={`${stay} day${stay === 1 ? "" : "s"}`}
                  size="sm"
                  note={`${fmtDate(adm.admittedAt)} to ${fmtDate(adm.dischargedAt)}`}
                />
                <StatValue
                  label="Notes on chart"
                  value={notes.length}
                  size="sm"
                  note={awaitingCount > 0 ? `${awaitingCount} awaiting confirmation` : "all signed"}
                />
                <StatValue
                  label="Investigations"
                  value={investigations.length}
                  size="sm"
                  note={investigations.length ? inr(labTotal) : "none ordered"}
                />
                <Stat label="Discharge type" value={dischargeTypeLabel(adm.dischargeType) ?? "–"} />
              </div>
              <NoteActionBar
                sticky={false}
                note={
                  <>
                    <CheckCircle2 size={13} className="shrink-0 text-ok" />
                    Discharged {fmtDateTime(adm.dischargedAt)} · the bed is back on the board and
                    the encounter is with billing.
                  </>
                }
              >
                <Link
                  href={`/print/discharge-summary/${enc.id}`}
                  className={buttonVariants({ variant: "primary", size: "md" })}
                >
                  <Printer size={14} />
                  Print Discharge Summary
                </Link>
              </NoteActionBar>
            </Panel>
          )}
          {/* After the round form and the discharge, so the form's panel is the chart's first "Ward Round Note". */}
          <WardNotes
            encounterId={enc.id}
            admissionId={adm.id}
            chartPath={here}
            template={template}
            filter={filter}
            // Only while admitted (owner, 13 Nov 2026): confirmRoundNote refuses a stay that has ended (lockOpenStay).
            canConfirm={canAct(user.role, "confirmRoundNote") && chartOpen}
          />
        </div>

        {/* ── Ward observations and orders ──────────────────────────────── */}
        <div className="col-span-12 space-y-stack xl:col-span-5">
          <Panel
            title="Vitals"
            note={<span className="tnum">{vitalsTakenAt(latestVitals, recorders)}</span>}
            bodyClassName="p-0"
          >
            <VitalsInstrument
              v={latestVitals}
              compact
              empty="Nothing recorded on this admission yet. Nursing charts vitals from the ward."
            />
            {vitalRows.length > 1 && (
              // A compact table from 500px of card, that is where the chart takes the
              // page's width (1024 and the tablet). In the side column (about 380px at
              // 1280, 445px at 1440) and on a phone each reading is a stacked record
              // with its four figures on one line (STACK_500): with a Fever or Low SpO₂
              // pill the table needs about 480px, so SpO₂ and its flag never go behind
              // a sideways scroll. The recorder's name may wrap under the time. When
              // and who take the card's spare width; the figure columns are set, Temp
              // and SpO₂ wide enough for a reading and its pill on one line.
              <div className="@container border-t border-line">
                <Table density="compact" role="table" className={VITALS.table}>
                  <THead role="rowgroup" className={VITALS.head}>
                    <TR role="row">
                      <TH role="columnheader">Recorded</TH>
                      <TH role="columnheader" className="w-[88px]">BP</TH>
                      <TH role="columnheader" className="w-[60px]">Pulse</TH>
                      <TH role="columnheader" className="w-[128px]">Temp</TH>
                      <TH role="columnheader" className="w-[128px]">SpO₂</TH>
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={VITALS.body}>
                    {vitalRows.slice(0, 8).map((v) => (
                      <TR key={v.id} role="row" className={VITALS.row}>
                        <td role="cell" className={stackCell(VITALS, { full: true }, "tnum text-ink-2 @min-[500px]:py-[8px]")}>
                          <span className="@min-[500px]:whitespace-nowrap">
                            {fmtDate(v.recordedAt)}, {fmtTime(v.recordedAt)}
                          </span>
                          <span className="block text-caption text-ink-3">
                            {recordedByText(recorderName(recorders, v.recordedBy))}
                          </span>
                        </td>
                        <td role="cell" data-label="BP" className={stackCell(VITALS, { label: true }, "tnum")}>
                          {v.bp ?? "–"}
                        </td>
                        <td role="cell" data-label="Pulse" className={stackCell(VITALS, { label: true }, "tnum")}>
                          {v.pulse ?? "–"}
                        </td>
                        {/* D-45: Fever and Low SpO₂ as words, as the gauge flags them. */}
                        <td role="cell" data-label="Temp" className={stackCell(VITALS, { label: true })}>
                          <HistoryReading value={v.temp} flag={tempFlag(v.temp)} />
                        </td>
                        <td role="cell" data-label="SpO₂" className={stackCell(VITALS, { label: true })}>
                          <HistoryReading value={v.spo2} flag={spo2Flag(v.spo2)} />
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <InvestigationsPanel
            encounterId={enc.id}
            returnTo={here}
            rows={investigations}
            canOrder={chartOpen && canAct(user.role, "addLabOrder")}
            closedNote={chartOpen ? undefined : closedNote}
            empty="No investigations ordered on this admission yet."
            raised="datetime"
          />

          <PrescriptionPanel
            title="Prescriptions"
            encounterId={enc.id}
            returnTo={here}
            rxs={rxs}
            canPrescribe={chartOpen && canAct(user.role, "addPrescription")}
            closedNote={chartOpen ? undefined : closedNote}
            empty="Nothing prescribed on this encounter yet."
          />

          {/* ── Dietary ─────────────────────────────────────────────────────── */}
          <Panel
            title="Diet Order"
            note={
              activeDiet
                ? <Badge tone={activeDiet.dietType === "npo" ? "critical" : "neutral"}>
                    {DIET_TYPE_LABEL[activeDiet.dietType as DietType]}
                  </Badge>
                : <span className="text-caption text-ink-3">No diet ordered</span>
            }
            bodyClassName="px-gutter py-[16px] space-y-[16px]"
          >
            {activeDiet && (
              <div className="text-label text-ink-2 space-y-[4px]">
                <p>
                  Ordered by{" "}
                  <span className="font-medium text-ink">{activeDiet.orderedByName ?? "unknown"}</span>
                  {" "}on {fmtDateTime(activeDiet.orderedAt)}
                </p>
                {activeDiet.notes && <p className="italic">{activeDiet.notes}</p>}
              </div>
            )}

            {canOrderDiet && (
              <form action={orderDiet} className="space-y-[12px]">
                <SubmissionToken />
                <input type="hidden" name="admissionId" value={adm.id} />
                <div className="grid grid-cols-2 gap-[8px] sm:grid-cols-3">
                  {DIET_TYPES.map((dt) => (
                    <label key={dt} className="flex items-center gap-[8px] cursor-pointer">
                      <input
                        type="radio"
                        name="dietType"
                        value={dt}
                        defaultChecked={activeDiet?.dietType === dt}
                        className="accent-accent"
                      />
                      <span className="text-label text-ink">{DIET_TYPE_LABEL[dt as DietType]}</span>
                    </label>
                  ))}
                </div>
                <NoImplicitSubmit />
                <input
                  name="notes"
                  placeholder="Notes (optional)"
                  defaultValue={activeDiet?.notes ?? ""}
                  className="w-full rounded border border-line bg-surface px-[10px] py-[7px] text-label text-ink placeholder:text-ink-3 focus:outline-none focus:ring-2 focus:ring-accent/40"
                />
                <SubmitButton size="sm">
                  {activeDiet ? "Change Diet Order" : "Place Diet Order"}
                </SubmitButton>
              </form>
            )}

            {activeDiet && canOrderDiet && (
              <form action={discontinueDiet}>
                <SubmissionToken />
                <input type="hidden" name="orderId" value={activeDiet.id} />
                <SubmitButton size="sm" variant="ghost">
                  Discontinue Diet Order
                </SubmitButton>
              </form>
            )}

            {dietHistory.length > 1 && (
              <details className="text-caption text-ink-3">
                <summary className="cursor-pointer hover:text-ink-2">
                  {dietHistory.length - 1} earlier order{dietHistory.length > 2 ? "s" : ""}
                </summary>
                <ul className="mt-[8px] space-y-[4px] pl-[12px] border-l border-line">
                  {dietHistory.slice(1).map((h) => (
                    <li key={h.id}>
                      <span className="font-medium text-ink-2">{DIET_TYPE_LABEL[h.dietType as DietType]}</span>
                      {" · "}
                      {fmtDateTime(h.orderedAt)}
                      {h.discontinuedAt && (
                        <span> → discontinued {fmtDateTime(h.discontinuedAt)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </Panel>

          <Panel
            title="Treating Consultant"
            note={consultantLine}
            bodyClassName={canHandOver ? "px-gutter py-[16px]" : "px-gutter py-[14px]"}
          >
            {canHandOver ? (
              <ChangeConsultantForm
                admissionId={adm.id}
                current={{ id: doc.id, name: doc.name }}
                offered={offered}
                returnTo={here}
              />
            ) : (
              <p className="text-label text-ink-3">
                {chartOpen
                  ? "A doctor hands the stay to another consultant from this chart."
                  : "This stay has ended, so its consultant no longer changes."}
              </p>
            )}
          </Panel>

          <Panel
            title="Bed Moves and Consultant Changes"
            note={<span className="tnum">{movements.length} this stay</span>}
            bodyClassName="p-0"
          >
            <StayMovementsList movements={movements} />
          </Panel>
        </div>
      </div>

      <MarChart
        chart={mar}
        admissionId={adm.id}
        chartPath={here}
        now={marNow}
        stayOpen={!discharged}
        firstDay={istDayKey(adm.admittedAt)}
        lastDay={istDayKey(adm.dischargedAt ?? marNow)}
        canRecord={canAct(user.role, "recordDose")}
        canStop={canAct(user.role, "stopMedication")}
      />
    </>
  );
}
