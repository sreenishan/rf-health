import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, FilePlus2, Printer } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { revokeReportDeliveryConsent } from "@/app/actions/consents";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import {
  DELIVERY_METHOD_LABEL,
  DELIVERY_SCOPE_LABEL,
  GUARDIAN_REASON_LABEL,
  REASON_MAX,
  SIGNER_LABEL,
  canRevokeDelivery,
  reportDeliveryNo,
  type GuardianReason,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { reportDeliveryById } from "../../consents/_lib/queries";
import { DeliveryRecordedLine, DeliveryStatusBadge, DraftWordingBadge } from "../../consents/_lib/ui";

export const dynamic = "force-dynamic";

/**
 * One report delivery consent (Phase 7; OD-6, B5, B9): which reports, the
 * method (collect in person; nothing is sent), the mobile number registered
 * when it was recorded, who signed and when, Revoke Consent (the front desk
 * and doctors, with the reason), the wording as given, and its history (the
 * audit log). Opened by REPORT_DELIVERY_VIEW_ROLES (NARROWER in
 * @/lib/access); nurses, medical records and the administrator read it only.
 */
export default async function ReportDeliveryPage({ params }: { params: Promise<{ rid: string }> }) {
  const me = await requirePageAccess();
  const id = parseId((await params).rid);
  if (!id) notFound();
  const c = await reportDeliveryById(id);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();
  const history = await auditEntries({ entity: "report_delivery_consent", entityId: c.id });

  const record = `/patients/${p.id}?tab=consents`;
  const canPrint = canAccess(me.role, `/print/report-delivery/${c.id}`);
  const revokes = canAct(me.role, "revokeReportDeliveryConsent") && canRevokeDelivery(c);
  const canRecordNew =
    c.status === "revoked" && canAct(me.role, "recordReportDeliveryConsent") && canAccess(me.role, `/patients/${p.id}/report-delivery/new`);
  const readOnly = !canAct(me.role, "revokeReportDeliveryConsent");
  const reason = c.guardianReason ? (GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason) : null;

  return (
    <>
      <PageHeader
        title={`Report Delivery Consent ${reportDeliveryNo(c.id)}`}
        subtitle={`${DELIVERY_SCOPE_LABEL[c.scope]}: ${DELIVERY_METHOD_LABEL[c.method]}`}
        actions={
          <>
            <BackLink href={record}>Back to Patient Record</BackLink>
            {canPrint && (
              <Link href={`/print/report-delivery/${c.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Printer size={15} strokeWidth={2} aria-hidden />
                Print Form
              </Link>
            )}
          </>
        }
      />
      <PatientHeader patient={p} />

      <div className="mt-[16px] flex flex-col gap-[16px]">
        <ReadOnlyNotice show={readOnly} className="mb-0">
          Read only. The front desk and doctors record and revoke the report delivery preference; your role views it.
        </ReadOnlyNotice>

        <Panel title="Status" actions={<DeliveryStatusBadge status={c.status} />} bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
          {c.status === "active" && <DeliveryRecordedLine className="py-[8px]" />}
          <RailList data-report-delivery-facts>
            <RailRow label="Consent" value={reportDeliveryNo(c.id)} />
            <RailRow label="Reports" value={DELIVERY_SCOPE_LABEL[c.scope]} />
            <RailRow label="Method" value={<span data-report-delivery-method={c.method}>{DELIVERY_METHOD_LABEL[c.method]}</span>} />
            <RailRow
              label="Registered mobile when recorded"
              value={<span className="tnum">{c.contactSnapshot ?? "Not on record"}</span>}
            />
            <RailRow label="Recorded" value={`${fmtDateTime(c.createdAt)}${c.createdByName ? `, by ${c.createdByName}` : ""}`} />
            <RailRow label="Signed by" value={`${c.signerName} (${SIGNER_LABEL[c.signerType]})`} />
            {c.guardianRelationship && <RailRow label="Relationship" value={c.guardianRelationship} />}
            {reason && <RailRow label="Why a guardian signed" value={reason} />}
            <RailRow label="Signed on paper" value={fmtDateTime(c.signedAt)} />
            {c.attestedByName && <RailRow label="Signed in the presence of" value={c.attestedByName} />}
            <RailRow label="Valid" value="Until revoked" />
            {c.revokedAt && (
              <RailRow label="Revoked" value={`${fmtDateTime(c.revokedAt)}${c.revokedByName ? `, by ${c.revokedByName}` : ""}`} tone="critical" />
            )}
            {c.revokeReason && <RailRow label="Reason revoked" value={c.revokeReason} />}
          </RailList>
        </Panel>

        {revokes && (
          <Panel title="Revoke Consent" note="At the patient's request: it applies from now">
            <form action={revokeReportDeliveryConsent} data-revoke-delivery-form id="revoke-consent" className="scroll-mt-[84px]">
              <SubmissionToken />
              <input type="hidden" name="consentId" value={c.id} />
              <input type="hidden" name="patientId" value={p.id} />
              <p className="mb-[12px] text-caption text-ink-3">
                The consent stays on record, marked revoked. Reports are still handed over in person; record a new preference if the
                patient chooses again.
              </p>
              <FieldGrid>
                <Field label="Reason" required span={12}>
                  <Textarea name="revokeReason" required maxLength={REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton variant="danger" className="max-sm:w-full">
                  <Ban size={15} strokeWidth={2} aria-hidden />
                  Revoke Consent
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {canRecordNew && (
          <div className="flex justify-end">
            <Link href={`/patients/${p.id}/report-delivery/new`} className={buttonVariants({ variant: "secondary" })}>
              <FilePlus2 size={14} strokeWidth={2} aria-hidden />
              Record New Preference
            </Link>
          </div>
        )}

        <Panel title="Consent wording" actions={<DraftWordingBadge text={c.consentText} />}>
          <p className="mb-[10px] text-caption text-ink-3">
            As given, version <span className="font-mono tnum">{c.consentVersion}</span>.
          </p>
          <div data-report-delivery-wording className="whitespace-pre-line text-body text-ink">
            {c.consentText}
          </div>
        </Panel>

        {/* The dashboard's History link lands here (Phase 8). */}
        <div id="consent-history" className="scroll-mt-[84px]">
        <Panel title="Consent history" note="Newest first" bodyClassName="p-0">
          <div data-report-delivery-history>
            <AuditTrail entries={history} showEntity={false} empty="No history yet." />
          </div>
        </Panel>
        </div>
      </div>
    </>
  );
}
