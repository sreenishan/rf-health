import { notFound } from "next/navigation";
import { Ban, BadgeCheck, Save, ShieldX } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { markAllergyEnteredInError, refuteAllergy, updateAllergy, verifyAllergy } from "@/app/actions/patient-history";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import {
  ALLERGY_MESSAGES,
  ALLERGY_STATUS_LABEL,
  ALLERGY_TYPE_LABEL,
  HISTORY_REASON_MAX,
  NOTES_MAX,
  SEVERITY_LABEL,
  SOURCE_LABEL,
  allergyNo,
  canRefuteAllergy,
  canVerifyAllergy,
  isAllergyEditable,
  verificationLabel,
} from "@/lib/allergy-list";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { SubmissionToken } from "@/components/submission-token";
import { VerificationChip } from "@/components/allergy-status";
import { Field, FieldGrid, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { Badge } from "@/components/ui/badge";
import { allergyById } from "../../consents/_lib/history";
import { dayOf } from "../../consents/_lib/history-ui";
import { AllergyFields, VerifiedNowTile } from "../../consents/_lib/history-forms";

export const dynamic = "force-dynamic";

/**
 * One allergy (consents plan, Phase 5): its facts and verification, Update
 * Allergy (the front desk, doctors and nurses; the reason is required, and a
 * change to the substance, type, severity or reaction puts a verified allergy
 * back to not verified), Verify and Refute (a doctor), Entered in Error, and
 * its history (the audit log, every change with the values before and after).
 * Opened by ALLERGY_VIEW_ROLES (NARROWER in @/lib/access); pharmacy and the
 * administrator read it only.
 */
export default async function AllergyPage({ params }: { params: Promise<{ aid: string }> }) {
  const me = await requirePageAccess();
  const id = parseId((await params).aid);
  if (!id) notFound();
  const a = await allergyById(id);
  if (!a) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, a.patientId)).then(first);
  if (!p) notFound();
  const history = await auditEntries({ entity: "allergy", entityId: a.id });

  const editable = isAllergyEditable(a);
  const canEdit = editable && canAct(me.role, "updateAllergy");
  const canVerify = canAct(me.role, "verifyAllergy") && canVerifyAllergy(a);
  const canRefute = canAct(me.role, "refuteAllergy") && canRefuteAllergy(a);
  const canMarkError = editable && canAct(me.role, "markAllergyEnteredInError");
  const isDoctor = me.role === "doctor";
  const stamp = (a.updatedAt ?? a.createdAt).toISOString();
  const ids = (
    <>
      <input type="hidden" name="allergyId" value={a.id} />
      <input type="hidden" name="patientId" value={p.id} />
      <input type="hidden" name="stamp" value={stamp} />
    </>
  );
  const label = verificationLabel(a);

  return (
    <>
      <PageHeader
        title={`Allergy ${allergyNo(a.id)}`}
        subtitle={a.substance}
        actions={<BackLink href={`/patients/${p.id}?tab=consents`}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      <div className="mt-[16px] flex flex-col gap-[16px]">
        <ReadOnlyNotice show={!canAct(me.role, "updateAllergy")} className="mb-0">
          Read only. The front desk, nurses and doctors record allergies; a doctor verifies them.
        </ReadOnlyNotice>

        <Panel
          title="Allergy"
          actions={<Badge tone={a.status === "active" && a.verification !== "refuted" ? "critical" : "neutral"}>{ALLERGY_STATUS_LABEL[a.status]}</Badge>}
          bodyClassName="px-gutter-sm py-[4px] sm:px-gutter"
        >
          <RailList data-allergy-facts data-row-status={a.status}>
            <RailRow label="Substance" value={a.substance} />
            <RailRow label="Type" value={ALLERGY_TYPE_LABEL[a.allergyType]} />
            <RailRow label="Reaction" value={a.reaction ?? "Not recorded"} tone={a.reaction ? "default" : "muted"} />
            <RailRow label="Severity" value={SEVERITY_LABEL[a.severity]} />
            {a.onsetDate && <RailRow label="Started" value={dayOf(a.onsetDate)} />}
            <RailRow label="Reported by" value={`${SOURCE_LABEL[a.source]}${a.reportedByName ? ` (${a.reportedByName})` : ""}`} />
            {a.legacyTextSnapshot && <RailRow label="Converted from" value={a.legacyTextSnapshot} />}
            <RailRow
              label="Verification"
              value={
                <span data-allergy-verification-fact={a.verification}>
                  <VerificationChip verification={a.verification} label={label} />
                  {a.verifiedAt && <span className="ml-[6px] text-caption text-ink-3 tnum">{fmtDateTime(a.verifiedAt)}</span>}
                </span>
              }
            />
            {a.doctorNotes && <RailRow label="Notes" value={a.doctorNotes} />}
            <RailRow label="Recorded" value={`${fmtDateTime(a.createdAt)}${a.createdByName ? `, by ${a.createdByName}` : ""}`} />
            {a.updatedAt && <RailRow label="Last changed" value={`${fmtDateTime(a.updatedAt)}${a.updatedByName ? `, by ${a.updatedByName}` : ""}`} />}
          </RailList>
        </Panel>

        {(canVerify || canRefute) && (
          <Panel title="Doctor's Verification" note="Confirm the allergy, or refute it with the reason">
            <div className="grid gap-[16px] md:grid-cols-2">
              {canVerify && (
                <form action={verifyAllergy} data-verify-form>
                  <SubmissionToken />
                  {ids}
                  <FieldGrid>
                    <Field label="Notes" span={12} hint="Optional: how it was confirmed.">
                      <Textarea name="notes" maxLength={NOTES_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  <div className="mt-[12px] flex justify-end">
                    <SubmitButton className="max-sm:w-full">
                      <BadgeCheck size={15} strokeWidth={2} aria-hidden />
                      Verify Allergy
                    </SubmitButton>
                  </div>
                </form>
              )}
              {canRefute && (
                <form action={refuteAllergy} data-refute-form>
                  <SubmissionToken />
                  {ids}
                  <FieldGrid>
                    <Field label="Why it is not an allergy" required span={12}>
                      <Textarea name="notes" required maxLength={HISTORY_REASON_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  <div className="mt-[12px] flex justify-end">
                    <SubmitButton variant="secondary" className="max-sm:w-full">
                      <ShieldX size={15} strokeWidth={2} aria-hidden />
                      Refute Allergy
                    </SubmitButton>
                  </div>
                </form>
              )}
            </div>
          </Panel>
        )}

        {canEdit && (
          <Panel title="Update Allergy" note="Changing the substance, type, severity or reaction makes a verified allergy not verified again">
            <form action={updateAllergy} data-update-form className="flex flex-col gap-[16px]">
              <SubmissionToken />
              {ids}
              <AllergyFields
                d={{
                  allergyType: a.allergyType,
                  substance: a.substance,
                  reaction: a.reaction ?? "",
                  severity: a.severity,
                  onsetDate: a.onsetDate ?? "",
                  source: a.source,
                  reportedByName: a.reportedByName ?? "",
                  notes: a.doctorNotes ?? "",
                }}
                legacySource={a.source === "legacy_registration"}
              />
              <FieldGrid>
                <Field
                  label="Status"
                  required
                  span={4}
                  hint={!isDoctor && a.status === "active" ? ALLERGY_MESSAGES.inactiveDoctorOnly : undefined}
                >
                  <Select name="status" required defaultValue={a.status}>
                    <option value="active">{ALLERGY_STATUS_LABEL.active}</option>
                    {(isDoctor || a.status === "inactive") && <option value="inactive">{ALLERGY_STATUS_LABEL.inactive}</option>}
                  </Select>
                </Field>
                <Field label="Reason for the change" required span={8}>
                  <Textarea name="reason" required maxLength={HISTORY_REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              {isDoctor && <VerifiedNowTile label="Verified now: I have confirmed this allergy as it now reads." />}
              <div className="flex justify-end">
                <SubmitButton className="max-sm:w-full">
                  <Save size={15} strokeWidth={2} aria-hidden />
                  Update Allergy
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {canMarkError && (
          <Panel title="Entered in Error" note="Recorded by mistake: it stays in the history, off the banner and the list">
            <form action={markAllergyEnteredInError} data-error-form>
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

        <Panel title="Allergy history" note="Newest first" bodyClassName="p-0">
          <div data-allergy-history>
            <AuditTrail entries={history} showEntity={false} empty="No history yet." />
          </div>
        </Panel>
      </div>
    </>
  );
}
