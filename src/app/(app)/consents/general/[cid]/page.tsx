import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, FileCheck2, Printer, RotateCcw, XCircle } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { reconsentGeneral, recordGeneralConsentDecision, revokeGeneralConsent } from "@/app/actions/consents";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { parseId } from "@/lib/ids";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import {
  GENERAL_CONSENT,
  GENERAL_SCOPE,
  GENERAL_VALIDITY_MONTHS,
  GUARDIAN_AGE,
  GUARDIAN_REASONS,
  GUARDIAN_REASON_LABEL,
  NAME_MAX,
  PAPER_REF_MAX,
  REASON_MAX,
  SIGNER_LABEL,
  STATUS_LABEL,
  canReconsent,
  canRecordDecision,
  canRevoke,
  generalConsentNo,
  signingTimeValue,
  type GuardianReason,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { generalConsentById, generalConsentEvents } from "../../_lib/queries";
import { ConsentStatusBadge, DraftWordingBadge, statusLine } from "../../_lib/ui";

export const dynamic = "force-dynamic";

/** A tickable tile: the whole box is the label, as on the registration consent. */
const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

const EVENT_LABEL: Record<string, string> = {
  created: "Created, pending signature",
  signed: "Signed",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  superseded: "Superseded",
  printed: "Form printed",
};

/**
 * One general consent: its status and facts, the decision and revocation forms
 * for the roles that record them (OD-2: the front desk, doctors and nurses),
 * Start New Consent when it was declined, revoked or has expired, the wording
 * as it was given, and its history. Opened by CONSENT_VIEW_ROLES (NARROWER in
 * @/lib/access); the administrator and medical records read it only.
 */
export default async function GeneralConsentPage({ params }: { params: Promise<{ cid: string }> }) {
  const me = await requirePageAccess();
  const consentId = parseId((await params).cid);
  if (!consentId) notFound();
  const now = new Date();
  const c = await generalConsentById(consentId, now);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();
  const events = await generalConsentEvents(c.id);

  const record = `/patients/${p.id}?tab=consents`;
  const canPrint = canAccess(me.role, `/print/consent-general/${c.id}`);
  const decides = canAct(me.role, "recordGeneralConsentDecision") && canRecordDecision(c);
  const revokes = canAct(me.role, "revokeGeneralConsent") && canRevoke(c, now);
  const reconsents = canAct(me.role, "reconsentGeneral") && canReconsent(c, now) && !c.successorId;
  // The three consent actions share their roles (ACTION_ROLES): a role refused one records nothing here.
  const readOnly = !canAct(me.role, "recordGeneralConsentDecision");
  const guardianNeeded = p.age < GUARDIAN_AGE;

  // The consent and patient every form posts. Each form renders its own <SubmissionToken />: one token
  // element shared by several forms is drawn once, and the forms would then claim the same token.
  const ids = (
    <>
      <input type="hidden" name="consentId" value={c.id} />
      <input type="hidden" name="patientId" value={p.id} />
    </>
  );

  return (
    <>
      <PageHeader
        title={`General Consent ${generalConsentNo(c.id)}`}
        subtitle={statusLine(c)}
        actions={
          <>
            <BackLink href={record}>Back to Patient Record</BackLink>
            {canPrint && (
              <Link href={`/print/consent-general/${c.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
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
          Read only. The front desk, doctors and nurses record and revoke consents; your role views and prints them.
        </ReadOnlyNotice>

        <Panel title="Status" actions={<ConsentStatusBadge status={c.effective} />} bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
          <RailList data-consent-facts>
            <RailRow label="Consent" value={generalConsentNo(c.id)} />
            <RailRow label="Wording version" value={c.consentVersion} />
            <RailRow label="Created" value={`${fmtDateTime(c.createdAt)}${c.createdByName ? `, by ${c.createdByName}` : ""}`} />
            {c.signerName && (
              <RailRow label="Signed by" value={`${c.signerName}${c.signerType ? ` (${SIGNER_LABEL[c.signerType]})` : ""}`} />
            )}
            {c.guardianRelationship && <RailRow label="Relationship" value={c.guardianRelationship} />}
            {c.guardianReason && (
              <RailRow label="Why a guardian signed" value={GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason} />
            )}
            {c.witnessName && <RailRow label="Witness" value={c.witnessName} />}
            {c.signedAt && <RailRow label="Signed on paper" value={fmtDateTime(c.signedAt)} />}
            {c.attestedByName && <RailRow label="Signed in the presence of" value={c.attestedByName} />}
            {c.paperFormRef && <RailRow label="Paper form reference" value={c.paperFormRef} />}
            {c.validUntil && <RailRow label="Valid until" value={fmtDate(c.validUntil)} tone={c.effective === "expired" ? "warn" : "default"} />}
            {c.decidedAt && (
              <RailRow label="Decision recorded" value={`${fmtDateTime(c.decidedAt)}${c.decidedByName ? `, by ${c.decidedByName}` : ""}`} />
            )}
            {c.declineReason && <RailRow label="Reason declined" value={c.declineReason} />}
            {c.revokedAt && (
              <RailRow label="Revoked" value={`${fmtDateTime(c.revokedAt)}${c.revokedByName ? `, by ${c.revokedByName}` : ""}`} tone="critical" />
            )}
            {c.revocationSignerName && <RailRow label="Revoked at the request of" value={c.revocationSignerName} />}
            {c.revokeReason && <RailRow label="Reason revoked" value={c.revokeReason} />}
            {c.supersedesId && (
              <RailRow label="Replaces" value={<Link className="text-accent hover:underline" href={`/consents/general/${c.supersedesId}`}>{generalConsentNo(c.supersedesId)}</Link>} />
            )}
            {c.successorId && (
              <RailRow label="Replaced by" value={<Link className="text-accent hover:underline" href={`/consents/general/${c.successorId}`}>{generalConsentNo(c.successorId)}</Link>} />
            )}
          </RailList>
        </Panel>

        {c.status === "pending" && c.consentVersion !== GENERAL_CONSENT.version && (
          <Notice tone="warn" title="The wording of this consent has since been replaced">
            Its decision cannot be recorded. Start a new consent on the current wording ({GENERAL_CONSENT.version}).
          </Notice>
        )}

        {decides && (
          <Panel title="Record Signed Form" note="After the patient or guardian and a witness have signed the printed form" bodyClassName="p-0">
            <form action={recordGeneralConsentDecision} data-decision-form="accept">
              <NoImplicitSubmit />
              <SubmissionToken />
              {ids}
              <input type="hidden" name="version" value={c.consentVersion} />
              <input type="hidden" name="decision" value="accept" />
              <div className="flex flex-col gap-[18px] px-gutter-sm py-[16px] sm:px-gutter">
                <fieldset>
                  <legend className="mb-[8px] block text-label font-medium text-ink-2">
                    What the patient agreed to
                    <span className="ml-[2px] text-critical" aria-hidden>
                      *
                    </span>
                  </legend>
                  <div className="grid grid-cols-1 gap-[8px] md:grid-cols-3">
                    {GENERAL_SCOPE.map((s) => (
                      <label key={s.key} className={TICK_TILE}>
                        <input type="checkbox" name={`scope_${s.key}`} required className={TICK} />
                        <span>
                          <span className="block text-body font-medium text-ink">{s.label}</span>
                          <span className="mt-[2px] block text-caption text-ink-3">{s.text}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset>
                  <legend className="mb-[8px] block text-label font-medium text-ink-2">
                    Who signed
                    <span className="ml-[2px] text-critical" aria-hidden>
                      *
                    </span>
                  </legend>
                  <div className="grid grid-cols-1 gap-[8px] md:grid-cols-2">
                    {(["patient", "guardian"] as const).map((t) => (
                      <label key={t} className={TICK_TILE}>
                        <input
                          type="radio"
                          name="signerType"
                          value={t}
                          required
                          defaultChecked={guardianNeeded ? t === "guardian" : t === "patient"}
                          className={TICK}
                        />
                        <span>
                          <span className="block text-body font-medium text-ink">{SIGNER_LABEL[t]}</span>
                          <span className="mt-[2px] block text-caption text-ink-3">
                            {t === "patient"
                              ? `The patient signed for themselves (recorded age ${p.age}).`
                              : `A parent, relative or legal guardian signed: a patient under ${GUARDIAN_AGE}, or one who cannot consent.`}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <FieldGrid>
                  <Field label="Name of the person who signed" required span={6}>
                    <Input name="signerName" required maxLength={NAME_MAX} autoComplete="off" defaultValue={guardianNeeded ? "" : p.name} />
                  </Field>
                  <Field label="Witness" required span={6} hint="Someone other than the person who signed.">
                    <Input name="witnessName" required maxLength={NAME_MAX} autoComplete="off" />
                  </Field>
                  <Field label="Guardian's relationship to the patient" span={6} hint="Required when a guardian signed.">
                    <Input name="guardianRelationship" maxLength={NAME_MAX} autoComplete="off" />
                  </Field>
                  <Field label="Why a guardian signed" span={6} hint="Required when a guardian signed.">
                    <Select name="guardianReason" defaultValue={guardianNeeded ? "minor" : ""}>
                      <option value="">Not applicable</option>
                      {GUARDIAN_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {GUARDIAN_REASON_LABEL[r]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Signed on" required span={6} hint="When the printed form was signed.">
                    <Input
                      type="datetime-local"
                      name="signedAt"
                      required
                      defaultValue={signingTimeValue(now)}
                      max={signingTimeValue(now)}
                      className="tnum"
                    />
                  </Field>
                  <Field label="Paper form reference" span={6} hint="The medical records file reference of the signed original, if it has one.">
                    <Input name="paperFormRef" maxLength={PAPER_REF_MAX} autoComplete="off" />
                  </Field>
                </FieldGrid>

                <div className="grid grid-cols-1 gap-[8px]">
                  <label className={TICK_TILE}>
                    <input type="checkbox" name="cannotConsent" className={TICK} />
                    <span className="text-body text-ink">
                      The patient cannot consent for themselves (unconscious, or lacks capacity to decide). A guardian signs.
                    </span>
                  </label>
                  <label className={TICK_TILE}>
                    <input type="checkbox" name="ageConfirmed" required className={TICK} />
                    <span className="text-body text-ink">
                      Age confirmed today with the patient or guardian: recorded age {p.age}.
                      <span className="ml-0.5 text-critical" aria-hidden>
                        *
                      </span>
                    </span>
                  </label>
                  <label className={TICK_TILE}>
                    <input type="checkbox" name="attested" required className={TICK} />
                    <span className="text-body text-ink">
                      The printed form was signed in my presence, by the person named above, with the witness.
                      <span className="ml-0.5 text-critical" aria-hidden>
                        *
                      </span>
                    </span>
                  </label>
                </div>
              </div>
              <div className="border-t border-line px-gutter-sm py-[14px] sm:px-gutter">
                <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-caption text-ink-3">
                    Valid for {GENERAL_VALIDITY_MONTHS} months from the signature, unless revoked. Recorded under your login as the attesting staff member.
                  </p>
                  <SubmitButton className="shrink-0 max-sm:w-full">
                    <FileCheck2 size={15} strokeWidth={2} aria-hidden />
                    Record Acceptance
                  </SubmitButton>
                </div>
              </div>
            </form>
          </Panel>
        )}

        {decides && (
          <Panel title="Record Refusal" note="The patient or guardian declined to sign">
            <form action={recordGeneralConsentDecision} data-decision-form="decline">
              <SubmissionToken />
              {ids}
              <input type="hidden" name="version" value={c.consentVersion} />
              <input type="hidden" name="decision" value="decline" />
              <FieldGrid>
                <Field label="Reason declined" required span={12}>
                  <Textarea name="declineReason" required maxLength={REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton variant="danger-outline" className="max-sm:w-full">
                  <XCircle size={15} strokeWidth={2} aria-hidden />
                  Record Refusal
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {revokes && (
          <Panel title="Revoke Consent" note="At the request of the patient or guardian">
            <form action={revokeGeneralConsent} data-revoke-form id="revoke-consent" className="scroll-mt-[84px]">
              <NoImplicitSubmit />
              <SubmissionToken />
              {ids}
              <p className="mb-[12px] text-caption text-ink-3">
                Revoking applies from now. Care already given stands, and no record is deleted or hidden.
              </p>
              <FieldGrid>
                <Field label="Revoked at the request of" required span={6} hint="The patient or guardian who asked.">
                  <Input name="revocationSignerName" required maxLength={NAME_MAX} autoComplete="off" />
                </Field>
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

        {reconsents && (
          <form action={reconsentGeneral} data-reconsent-form id="reconsent" className="scroll-mt-[84px]">
            <SubmissionToken />
            {ids}
            <FormFooter
              action={
                <SubmitButton className="max-sm:w-full">
                  <RotateCcw size={15} strokeWidth={2} aria-hidden />
                  Start New Consent
                </SubmitButton>
              }
            >
              This consent is {STATUS_LABEL[c.effective].toLowerCase()}. A new pending consent replaces it, on the current wording; this
              one stays on record with its history.
            </FormFooter>
          </form>
        )}

        <Panel title="Consent wording" actions={<DraftWordingBadge text={c.consentText} />}>
          <p className="mb-[10px] text-caption text-ink-3">
            As given, version <span className="font-mono tnum">{c.consentVersion}</span>.
          </p>
          <div data-consent-wording className="whitespace-pre-line text-body text-ink">
            {c.consentText}
          </div>
        </Panel>

        {/* The dashboard's History link lands here (Phase 8). */}
        <div id="consent-history" className="scroll-mt-[84px]">
        <Panel title="Consent history" note="Oldest first" bodyClassName="p-0">
          {events.length === 0 ? (
            <EmptyState variant="compact" title="No history yet" />
          ) : (
            <ol className="divide-y divide-line" data-consent-events>
              {events.map((e) => (
                <li key={e.id} data-consent-event={e.event} className="flex flex-wrap items-baseline justify-between gap-x-[12px] gap-y-[2px] px-gutter-sm py-[10px] sm:px-gutter">
                  <span className="min-w-0">
                    <span className="block text-body-sm font-medium text-ink">{EVENT_LABEL[e.event] ?? e.event}</span>
                    {e.reason && <span className={cn("mt-[2px] block text-caption text-ink-3")}>Reason: {e.reason}</span>}
                  </span>
                  <span className="whitespace-nowrap text-caption tnum text-ink-3">
                    {fmtDateTime(e.at)}
                    {e.byName ? `, ${e.byName}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Panel>
        </div>
      </div>
    </>
  );
}
