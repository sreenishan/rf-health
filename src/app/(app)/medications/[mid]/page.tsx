import { notFound } from "next/navigation";
import { Ban, BadgeCheck, CircleStop, Save } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import {
  discontinueMedication,
  markMedicationEnteredInError,
  updateMedicationHistory,
  verifyMedication,
} from "@/app/actions/patient-history";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import { HISTORY_REASON_MAX, SOURCE_LABEL } from "@/lib/allergy-list";
import {
  MEDICATION_STATUS_LABEL,
  ROUTE_LABEL,
  medicationLine,
  medicationNo,
  medicationVerificationLabel,
} from "@/lib/medication-history";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { SubmissionToken } from "@/components/submission-token";
import { VerificationChip } from "@/components/allergy-status";
import { Field, FieldGrid, Input, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { medicationById } from "../../consents/_lib/history";
import { dayOf } from "../../consents/_lib/history-ui";
import { MedicationFields, VerifiedNowTile } from "../../consents/_lib/history-forms";

export const dynamic = "force-dynamic";

/**
 * One medicine on the medication history (consents plan, Phase 5; OD-16): its
 * facts and verification, Verify (a doctor), Update Medicine (the reason
 * required; a change to the name, dose, frequency or route makes a verified
 * medicine not verified again), Discontinue (the reason required), Entered in
 * Error, and its history (the audit log). Opened by MEDICATION_VIEW_ROLES
 * (NARROWER in @/lib/access); pharmacy, medical records and the administrator
 * read it only.
 */
export default async function MedicationPage({ params }: { params: Promise<{ mid: string }> }) {
  const me = await requirePageAccess();
  const id = parseId((await params).mid);
  if (!id) notFound();
  const m = await medicationById(id);
  if (!m) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, m.patientId)).then(first);
  if (!p) notFound();
  const history = await auditEntries({ entity: "medication_history", entityId: m.id });

  const editable = m.status !== "entered_in_error";
  const canEdit = editable && canAct(me.role, "updateMedicationHistory");
  const canVerify = editable && m.verification !== "verified" && canAct(me.role, "verifyMedication");
  const canStop = m.status === "current" && canAct(me.role, "discontinueMedication");
  const canMarkError = editable && canAct(me.role, "markMedicationEnteredInError");
  const stamp = (m.updatedAt ?? m.createdAt).toISOString();
  const ids = (
    <>
      <input type="hidden" name="medicationId" value={m.id} />
      <input type="hidden" name="patientId" value={p.id} />
      <input type="hidden" name="stamp" value={stamp} />
    </>
  );

  return (
    <>
      <PageHeader
        title={`Medicine ${medicationNo(m.id)}`}
        subtitle={medicationLine(m)}
        actions={<BackLink href={`/patients/${p.id}?tab=consents`}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      <div className="mt-[16px] flex flex-col gap-[16px]">
        <ReadOnlyNotice show={!canAct(me.role, "updateMedicationHistory")} className="mb-0">
          Read only. The front desk, nurses and doctors record the medication history; a doctor verifies it.
        </ReadOnlyNotice>

        <Panel
          title="Medicine"
          actions={<Badge tone={m.status === "current" ? "info" : "neutral"}>{MEDICATION_STATUS_LABEL[m.status]}</Badge>}
          bodyClassName="px-gutter-sm py-[4px] sm:px-gutter"
        >
          <RailList data-medication-facts data-row-status={m.status}>
            <RailRow label="Medicine" value={m.drugName} />
            <RailRow label="Dose" value={m.dose ?? "Not recorded"} tone={m.dose ? "default" : "muted"} />
            <RailRow label="Frequency" value={m.frequency ?? "Not recorded"} tone={m.frequency ? "default" : "muted"} />
            <RailRow label="Route" value={m.route ? ROUTE_LABEL[m.route] : "Not known"} tone={m.route ? "default" : "muted"} />
            {m.startDate && <RailRow label="Started" value={dayOf(m.startDate)} />}
            {m.endDate && <RailRow label="Stopped" value={dayOf(m.endDate)} />}
            {m.prescriberText && <RailRow label="Prescribed by" value={m.prescriberText} />}
            <RailRow label="Reported by" value={SOURCE_LABEL[m.source]} />
            <RailRow
              label="Verification"
              value={
                <span data-medication-verification-fact={m.verification}>
                  <VerificationChip verification={m.verification} label={medicationVerificationLabel(m)} />
                  {m.verifiedAt && <span className="ml-[6px] text-caption text-ink-3 tnum">{fmtDateTime(m.verifiedAt)}</span>}
                </span>
              }
            />
            {m.discontinuedReason && <RailRow label="Why it was stopped" value={m.discontinuedReason} />}
            <RailRow label="Recorded" value={`${fmtDateTime(m.createdAt)}${m.createdByName ? `, by ${m.createdByName}` : ""}`} />
            {m.updatedAt && <RailRow label="Last changed" value={`${fmtDateTime(m.updatedAt)}${m.updatedByName ? `, by ${m.updatedByName}` : ""}`} />}
          </RailList>
        </Panel>

        {canVerify && (
          <Panel title="Doctor's Verification" note="Confirm the medicine with the patient, the label or the prescription">
            <form action={verifyMedication} data-verify-form className="flex justify-end">
              <SubmissionToken />
              {ids}
              <SubmitButton className="max-sm:w-full">
                <BadgeCheck size={15} strokeWidth={2} aria-hidden />
                Verify Medicine
              </SubmitButton>
            </form>
          </Panel>
        )}

        {canStop && (
          <Panel title="Discontinue" note="The patient no longer takes it">
            <form action={discontinueMedication} data-discontinue-form>
              <NoImplicitSubmit />
              <SubmissionToken />
              {ids}
              <FieldGrid>
                <Field label="Date it was stopped" span={4} hint="Blank is today.">
                  <Input name="endDate" type="date" />
                </Field>
                <Field label="Reason" required span={8}>
                  <Textarea name="reason" required maxLength={HISTORY_REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton variant="secondary" className="max-sm:w-full">
                  <CircleStop size={15} strokeWidth={2} aria-hidden />
                  Discontinue Medicine
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {canEdit && (
          <Panel title="Update Medicine" note="Changing the name, dose, frequency or route makes a verified medicine not verified again">
            <form action={updateMedicationHistory} data-update-form className="flex flex-col gap-[16px]">
              <SubmissionToken />
              {ids}
              <MedicationFields
                d={{
                  drugName: m.drugName,
                  dose: m.dose ?? "",
                  frequency: m.frequency ?? "",
                  route: m.route ?? "",
                  startDate: m.startDate ?? "",
                  endDate: m.endDate ?? "",
                  prescriberText: m.prescriberText ?? "",
                  source: m.source,
                }}
              />
              <FieldGrid>
                <Field label="Reason for the change" required span={12}>
                  <Textarea name="reason" required maxLength={HISTORY_REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              {me.role === "doctor" && <VerifiedNowTile label="Verified now: I have confirmed this medicine as it now reads." />}
              <div className="flex justify-end">
                <SubmitButton className="max-sm:w-full">
                  <Save size={15} strokeWidth={2} aria-hidden />
                  Update Medicine
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {canMarkError && (
          <Panel title="Entered in Error" note="Recorded by mistake: it stays in the history, off the list">
            <form action={markMedicationEnteredInError} data-error-form>
              <SubmissionToken />
              {ids}
              <FieldGrid>
                <Field label="Reason" required span={12}>
                  <Textarea name="reason" required maxLength={HISTORY_REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton variant="danger" className="max-sm:w-full">
                  <Ban size={15} strokeWidth={2} aria-hidden />
                  Mark Entered in Error
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        <Panel title="Medicine history" note="Newest first" bodyClassName="p-0">
          <div data-medication-history>
            <AuditTrail entries={history} showEntity={false} empty="No history yet." />
          </div>
        </Panel>
      </div>
    </>
  );
}
