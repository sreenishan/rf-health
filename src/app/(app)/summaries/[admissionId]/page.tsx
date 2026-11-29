import Link from "next/link";
import { notFound } from "next/navigation";
import { asc, desc, eq } from "drizzle-orm";
import { ClipboardList, FileText, Printer } from "lucide-react";
import { db, admission, bed, bedOccupancy, clinicalNote, consultant, drug, encounter, patient, prescription, ward, first } from "@/lib/db";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { canAccess } from "@/lib/access";
import { parseId } from "@/lib/ids";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { drugLabel } from "@/lib/drug-identity";
import { DISCHARGE_TEMPLATE } from "@/lib/templates";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { documentSignedByText, signedByText, signerOf, signersById } from "@/lib/signers";
import { encounterNoteTemplate } from "@/lib/specialties";
import { dischargeTypeLabel, summaryNo, type SummaryFilter } from "@/lib/discharge";
import { legacySummaryNote, summaryOfAdmission } from "@/lib/discharge-data";
import { PageHeader, Panel, Stat } from "@/components/ui/panel";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { TemplateView } from "@/components/template-view";
import { NoteAddenda } from "@/components/note-addenda";
import { NoteDraftSpent } from "@/components/note-draft-keeper";
import { NoteReadBands } from "@/app/(app)/doctor/_lib/clinical-ui";
import { findNoteDiagnosis, noteMode, rxLine } from "@/app/(app)/doctor/_lib/notes";
import { ChartCarryOver, type CarryGroup } from "@/app/(app)/doctor/_lib/chart-carry-over";
import { aiOffered } from "@/lib/ai/server";
import { AiDischargeDraft, AiIcdForDiagnosis } from "@/components/ai-assist";
import {
  SummaryAddendumForm,
  SummaryAddenda,
  SummaryDraftForm,
  SummarySignForm,
  SummaryStatusBadge,
  SummaryView,
} from "../_lib/summary-ui";

export const dynamic = "force-dynamic";

/**
 * One stay's discharge summary (hospital feedback step 3, 17 Nov 2026). A
 * doctor drafts it here at any time during the stay (Save Draft never
 * discharges), signs it (locked from then on), and corrects a signed one by
 * an addendum; the discharge itself is completed on the inpatient chart once
 * it is signed. Medical records and the administrator read and print it only
 * (the forms are offered by canAct, and every action checks its own roles).
 * A stay discharged before 0023 shows its summary as it was written then (a
 * signed clinical note), unchanged.
 */
export default async function DischargeSummaryPage({ params }: { params: Promise<{ admissionId: string }> }) {
  const user = await requirePageAccess();
  const id = parseId((await params).admissionId);
  if (!id) notFound();

  const row = await db
    .select()
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(eq(admission.id, id))
    .then(first);
  if (!row) notFound();
  const adm = row.admission;
  const enc = row.encounter;

  const place = await db
    .select({ bedNumber: bed.bedNumber, wardName: ward.name })
    .from(bedOccupancy)
    .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .innerJoin(ward, eq(ward.id, bed.wardId))
    .where(eq(bedOccupancy.admissionId, id))
    .orderBy(desc(bedOccupancy.fromTs), desc(bedOccupancy.id))
    .then(first);

  const record = await summaryOfAdmission(id);
  const legacy = record ? undefined : await legacySummaryNote(enc.id);
  const status: SummaryFilter = record?.summary.status ?? (legacy ? "signed" : "not_started");
  const discharged = adm.dischargedAt !== null;

  const writes = canAct(user.role, "saveDischargeSummaryDraft");
  const signs = canAct(user.role, "signDischargeSummary");
  const addsAddendum = canAct(user.role, "addDischargeSummaryAddendum");
  const editable = writes && !discharged && (!record || record.summary.status === "draft");
  const draftKey = `summary-${user.id}-${id}`;

  const printable = !!legacy || (!!record && record.summary.status !== "draft");
  const printHref = `/print/discharge-summary/${enc.id}`;
  const ipdHref = `/print/ipd-summary/${id}`;
  const chartHref = `/doctor/inpatients/${id}`;

  // The draft form's choices: consultants for the follow-up, the drug master's names for the medicines.
  const [consultants, drugs] = editable
    ? await Promise.all([
        db
          .select({ id: consultant.id, name: consultant.name, department: consultant.department })
          .from(consultant)
          .where(eq(consultant.active, true))
          .orderBy(asc(consultant.name)),
        db.select().from(drug).orderBy(asc(drug.name)),
      ])
    : [[], []];

  // What the chart already holds, offered beside the draft (as the discharge
  // form offered it before): the consultation's diagnosis and every drug
  // prescribed on the stay. Nothing is pre-filled (owner decision); the doctor
  // adds each line they mean.
  const carry: CarryGroup[] = [];
  if (editable) {
    const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, enc.id))
      .orderBy(asc(clinicalNote.createdAt));
    const template = await encounterNoteTemplate(enc, notes);
    const stored = await storedTemplates(notes);
    const consultNote = notes.find(
      (n) => n.templateKey === template.key && noteMode(noteTemplateOf(n, stored, template), n.payload) === "consult"
    );
    const dx = consultNote
      ? findNoteDiagnosis(noteTemplateOf(consultNote, stored, template), consultNote.payload, "consult")
      : null;
    if (dx && consultNote) {
      const signers = await signersById([consultNote.authoredBy]);
      carry.push({
        title: `${dx.label} on the consultation note`,
        field: "finalDiagnosis",
        fieldLabel: "Final Diagnosis",
        lines: [
          {
            key: `dx-${consultNote.id}`,
            text: dx.value,
            caption: `${signedByText(signerOf(signers, consultNote.authoredBy))} · ${fmtDateTime(consultNote.createdAt)}`,
          },
        ],
      });
    }
    const rxs = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, enc.id))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id));
    if (rxs.length) {
      carry.push({
        title: "Prescribed on this encounter",
        field: "treatmentGiven",
        fieldLabel: "Treatment Given",
        lines: rxs.map((r) => ({
          key: `rx-${r.id}`,
          text: rxLine(r),
          caption: `Prescribed ${fmtDateTime(r.orderedAt)}${r.orderedAt >= adm.admittedAt ? " · during the stay" : " · before admission"} · Qty ${r.quantity}`,
        })),
      });
    }
  }

  // AI assistants (drafts only; shown when switched on and the role may ask): inside the draft form,
  // so Insert and Add put text into its fields; the doctor saves with Save Draft as always.
  const [aiDraft, aiCodes] = editable
    ? await Promise.all([aiOffered(user.role, "discharge_summary"), aiOffered(user.role, "icd_coding")])
    : [false, false];
  const aiPanels =
    aiDraft || aiCodes ? (
      <>
        {aiDraft && <AiDischargeDraft admissionId={id} />}
        {aiCodes && <AiIcdForDiagnosis encounterId={enc.id} />}
      </>
    ) : null;

  const legacyView = legacy
    ? {
        template: noteTemplateOf(legacy, await storedTemplates([legacy]), DISCHARGE_TEMPLATE),
        signedBy: documentSignedByText(
          "Discharge summary",
          signerOf(await signersById([legacy.authoredBy]), legacy.authoredBy),
          legacy.createdAt
        ),
      }
    : null;

  return (
    <>
      <PageHeader
        title="Discharge Summary"
        subtitle={`${summaryNo(adm.id, adm.admittedAt)} · ${place ? `${place.wardName} · Bed ${place.bedNumber}` : "Bed not allotted"} · ${row.consultant.name}`}
        actions={
          <>
            <BackLink href="/summaries">Back to Summaries</BackLink>
            {!discharged && canAccess(user.role, chartHref) && (
              <Link href={chartHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <ClipboardList size={14} />
                Inpatient Chart
              </Link>
            )}
            {canAccess(user.role, ipdHref) && (
              <Link href={ipdHref} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <FileText size={14} />
                Print Inpatient Summary
              </Link>
            )}
            {printable && canAccess(user.role, printHref) && (
              <Link href={printHref} className={buttonVariants({ variant: "primary", size: "md" })}>
                <Printer size={14} />
                Print Discharge Summary
              </Link>
            )}
          </>
        }
      />

      <PatientHeader patient={row.patient} right={<SummaryStatusBadge status={status} />} />

      <ReadOnlyNotice show={!writes}>
        Read only. Discharge summaries are written and signed by doctors; you can read and print them here.
      </ReadOnlyNotice>

      <Panel bodyClassName="grid grid-cols-1 gap-x-[24px] gap-y-[12px] px-gutter py-[14px] sm:grid-cols-2 xl:grid-cols-4" className="mb-[20px]">
        <Stat label="Admitted" value={fmtDateTime(adm.admittedAt)} />
        <Stat label="Department" value={enc.department} />
        <Stat
          label="Discharged"
          value={adm.dischargedAt ? `${fmtDateTime(adm.dischargedAt)} · ${dischargeTypeLabel(adm.dischargeType) ?? "–"}` : "Still admitted"}
        />
        <Stat
          label="Summary"
          value={
            record?.summary.signedAt
              ? `Signed by ${record.signerName ?? "–"}, ${fmtDateTime(record.summary.signedAt)}`
              : record
                ? `Draft, last saved by ${record.updaterName ?? "–"}, ${fmtDateTime(record.summary.updatedAt)}`
                : legacy
                  ? "Signed with the discharge (earlier format)"
                  : "Not started"
          }
        />
        {record?.summary.firstPrintedAt && (
          <Stat label="First printed" value={`${fmtDateTime(record.summary.firstPrintedAt)} · ${record.printerName ?? "–"}`} />
        )}
      </Panel>

      {editable ? (
        <div className="space-y-stack">
          <Panel title={record ? "Draft" : "Start the Discharge Summary"} actions={<SummaryStatusBadge status={status} />} bodyClassName="p-0">
            <SummaryDraftForm
              admissionId={id}
              record={record}
              consultants={consultants}
              drugs={drugs.map((d) => ({ id: d.id, label: drugLabel(d) }))}
              draftKey={draftKey}
              carry={
                carry.length > 0 || aiPanels ? (
                  <>
                    {carry.length > 0 && <ChartCarryOver heading="On the chart" groups={carry} />}
                    {aiPanels}
                  </>
                ) : undefined
              }
            />
          </Panel>
          {record && signs && (
            <Panel title="Sign" bodyClassName="p-0">
              <SummarySignForm admissionId={id} record={record} />
            </Panel>
          )}
        </div>
      ) : record ? (
        <Panel title="Discharge Summary" actions={<SummaryStatusBadge status={status} />} bodyClassName="p-0">
          {record.summary.status !== "draft" && <NoteDraftSpent draftKey={draftKey} />}
          <SummaryView record={record} />
          {record.summary.status !== "draft" && (
            <>
              <SummaryAddenda record={record} />
              {addsAddendum && <SummaryAddendumForm summaryId={record.summary.id} />}
            </>
          )}
          {record.summary.status === "draft" && (
            <p className="border-t border-line px-gutter py-[12px] text-label text-ink-3">
              {discharged
                ? "This draft was never signed. The stay was discharged before discharge needed a signed summary."
                : "A draft: it prints once a doctor signs it."}
            </p>
          )}
        </Panel>
      ) : legacy && legacyView ? (
        <Panel title="Discharge Summary" note={legacyView.signedBy ?? fmtDate(legacy.createdAt)} bodyClassName="p-0">
          <NoteReadBands>
            <TemplateView template={legacyView.template} payload={legacy.payload} mode="consult" dense />
          </NoteReadBands>
          <NoteAddenda noteId={legacy.id} returnTo={`/summaries/${id}`} />
        </Panel>
      ) : (
        <Panel bodyClassName="p-0">
          <EmptyState
            title="No discharge summary started"
            message={
              discharged
                ? "This stay was discharged without a discharge summary on record."
                : "A doctor starts the discharge summary from here or from the inpatient chart."
            }
            action={
              <Link href="/summaries" className={buttonVariants({ variant: "secondary" })}>
                Back to Summaries
              </Link>
            }
          />
        </Panel>
      )}
    </>
  );
}
