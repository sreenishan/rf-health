import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, FileCheck2, FilePlus2, PenLine, Printer, XCircle } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { recordProcedureConsentDecision, revokeProcedureConsent, signProcedureConsent } from "@/app/actions/consents";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { parseId } from "@/lib/ids";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import {
  GUARDIAN_AGE,
  GUARDIAN_REASONS,
  GUARDIAN_REASON_LABEL,
  NAME_MAX,
  PAPER_REF_MAX,
  PROCEDURE_CONSENT_ACK,
  PROCEDURE_MESSAGES,
  PROCEDURE_TEXT_FIELDS,
  PROCEDURE_VALIDITY_DAYS,
  REASON_MAX,
  SIGNER_LABEL,
  canRecordProcedureDecision,
  canRevokeProcedure,
  canSignProcedure,
  isProcedureSigner,
  procedureConsentNo,
  procedureReplaceable,
  signingTimeValue,
  surgeryConsentRefusal,
  surgeryOpenForConsent,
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
import { RailBlock, RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { procedureConsentById, procedureConsentEvents } from "../../_lib/queries";
import { DraftWordingBadge, ProcedureChangedNote, ProcedureStatusBadge, procedureStatusLine } from "../../_lib/ui";

export const dynamic = "force-dynamic";

/** A tickable tile: the whole box is the label, as on the general consent. */
const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

const EVENT_LABEL: Record<string, string> = {
  created: "Written, pending signatures",
  signed: "Signed by the doctor",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  superseded: "Superseded",
  printed: "Form printed",
};

/**
 * One procedure consent (Phase 3; OD-10, OD-11, B5): its status read against
 * its surgery (used once the surgery is completed, never expired after that;
 * "surgery cancelled"; "procedure changed since consent – new consent
 * needed"), the doctor's explanation as written, Sign as Doctor for the doctor
 * who wrote it or the surgery's surgeon, Record Signed Form and Record Refusal
 * for a doctor or a nurse once the doctor has signed, Revoke Consent for a
 * doctor, and its history. Opened by PROCEDURE_CONSENT_ROLES (NARROWER in
 * @/lib/access); medical records and the administrator read it only.
 */
export default async function ProcedureConsentPage({ params }: { params: Promise<{ cid: string }> }) {
  const me = await requirePageAccess();
  const consentId = parseId((await params).cid);
  if (!consentId) notFound();
  const now = new Date();
  const c = await procedureConsentById(consentId, now);
  if (!c) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, c.patientId)).then(first);
  if (!p) notFound();
  const events = await procedureConsentEvents(c.id);
  const s = c.surgery;

  const record = `/patients/${p.id}?tab=consents`;
  const canPrint = canAccess(me.role, `/print/consent-procedure/${c.id}`);
  const canOpenSurgery = canAccess(me.role, `/surgeries/${s.id}`);
  const signs = canAct(me.role, "signProcedureConsent") && canSignProcedure(c, s) && isProcedureSigner(me, c, { surgeonId: s.surgeonId });
  const recordable = canAct(me.role, "recordProcedureConsentDecision") && canRecordProcedureDecision(c, s);
  const decides = recordable && !!c.doctorSignedAt;
  const revokes = canAct(me.role, "revokeProcedureConsent") && canRevokeProcedure(c, s, now);
  const writesNew =
    canAct(me.role, "createProcedureConsent") &&
    canAccess(me.role, `/patients/${p.id}/consents/procedure/new`) &&
    surgeryOpenForConsent(s) &&
    !c.successorId &&
    procedureReplaceable(c, s, now);
  const readOnly = !canAct(me.role, "recordProcedureConsentDecision");
  const guardianNeeded = p.age < GUARDIAN_AGE;
  const closed = c.status === "pending" ? surgeryConsentRefusal(s) : null;

  // Each form renders its own <SubmissionToken />, so no two forms claim the same token.
  const ids = (
    <>
      <input type="hidden" name="consentId" value={c.id} />
      <input type="hidden" name="patientId" value={p.id} />
    </>
  );

  return (
    <>
      <PageHeader
        title={`Procedure Consent ${procedureConsentNo(c.id)}`}
        subtitle={procedureStatusLine(c)}
        actions={
          <>
            <BackLink href={record}>Back to Patient Record</BackLink>
            {canPrint && (
              <Link href={`/print/consent-procedure/${c.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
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
          Read only. Doctors and nurses record procedure consents; your role views and prints them.
        </ReadOnlyNotice>

        {c.changed && (c.shown === "pending" || c.shown === "accepted" || c.shown === "expired" || c.shown === "used_changed") && (
          <Notice tone="warn" title={PROCEDURE_MESSAGES.procedureChanged} data-procedure-changed-notice>
            Written for {c.procedureName}; the surgery is now {s.procedureName}. This consent does not cover it.
          </Notice>
        )}
        {closed && (
          <Notice tone="warn" title={closed}>
            Nothing more can be recorded on this consent.
          </Notice>
        )}

        <Panel title="Status" actions={<ProcedureStatusBadge status={c.shown} />} bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
          <RailList data-consent-facts>
            <RailRow label="Consent" value={procedureConsentNo(c.id)} />
            <RailBlock label="Procedure consented to">
              <span className="break-words font-medium">{c.procedureName}</span>
            </RailBlock>
            <RailRow
              label="Surgery"
              value={canOpenSurgery ? <Link className="text-accent hover:underline" href={`/surgeries/${s.id}`}>Surgery #{s.id}</Link> : `Surgery #${s.id}`}
            />
            {s.surgeonName && <RailRow label="Surgeon" value={s.surgeonName} />}
            <RailRow label="Wording version" value={c.consentVersion} />
            <RailRow label="Written" value={`${fmtDateTime(c.createdAt)}${c.doctorName ? `, by ${c.doctorName}` : ""}`} />
            <RailRow
              label="Doctor's signature"
              value={c.doctorSignedAt ? `${fmtDateTime(c.doctorSignedAt)}${c.doctorName ? `, ${c.doctorName}` : ""}` : "Not signed yet"}
              tone={c.doctorSignedAt ? "default" : "warn"}
            />
            {c.signerName && <RailRow label="Signed by" value={`${c.signerName}${c.signerType ? ` (${SIGNER_LABEL[c.signerType]})` : ""}`} />}
            {c.guardianRelationship && <RailRow label="Relationship" value={c.guardianRelationship} />}
            {c.guardianReason && (
              <RailRow label="Why a guardian signed" value={GUARDIAN_REASON_LABEL[c.guardianReason as GuardianReason] ?? c.guardianReason} />
            )}
            {c.witnessName && <RailRow label="Witness" value={c.witnessName} />}
            {c.interpreterName && <RailRow label="Interpreter" value={c.interpreterName} />}
            {c.signedAt && <RailRow label="Signed on paper" value={fmtDateTime(c.signedAt)} />}
            {c.attestedByName && <RailRow label="Signed in the presence of" value={c.attestedByName} />}
            {c.paperFormRef && <RailRow label="Paper form reference" value={c.paperFormRef} />}
            {c.validUntil && c.shown !== "used" && c.shown !== "used_changed" && (
              <RailRow label="Valid until" value={fmtDate(c.validUntil)} tone={c.shown === "expired" ? "warn" : "default"} />
            )}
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
              <RailRow
                label="Replaces"
                value={<Link className="text-accent hover:underline" href={`/consents/procedure/${c.supersedesId}`}>{procedureConsentNo(c.supersedesId)}</Link>}
              />
            )}
            {c.successorId && (
              <RailRow
                label="Replaced by"
                value={<Link className="text-accent hover:underline" href={`/consents/procedure/${c.successorId}`}>{procedureConsentNo(c.successorId)}</Link>}
              />
            )}
          </RailList>
          <ProcedureChangedNote c={c} />
        </Panel>

        {signs && (
          <Panel title="Sign as Doctor" note="Before the patient or guardian signs the printed form">
            <form action={signProcedureConsent} data-sign-form>
              <SubmissionToken />
              {ids}
              <label className={TICK_TILE}>
                <input type="checkbox" name="explainedByMe" required className={TICK} />
                <span className="text-body text-ink">
                  I explained this procedure, its purpose, benefits, risks and alternatives to the patient or guardian, and answered their
                  questions.
                  <span className="ml-0.5 text-critical" aria-hidden>
                    *
                  </span>
                </span>
              </label>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton className="max-sm:w-full">
                  <PenLine size={15} strokeWidth={2} aria-hidden />
                  Sign as Doctor
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {recordable && !c.doctorSignedAt && !signs && (
          <Notice tone="info" title="Waiting for the doctor's signature" data-awaiting-doctor>
            {PROCEDURE_MESSAGES.doctorNotSigned}
          </Notice>
        )}

        {decides && (
          <Panel title="Record Signed Form" note="After the patient or guardian and a witness have signed the printed form" bodyClassName="p-0">
            <form action={recordProcedureConsentDecision} data-decision-form="accept">
              <NoImplicitSubmit />
              <SubmissionToken />
              {ids}
              <input type="hidden" name="version" value={c.consentVersion} />
              <input type="hidden" name="decision" value="accept" />
              <div className="flex flex-col gap-[18px] px-gutter-sm py-[16px] sm:px-gutter">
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
                    <Input type="datetime-local" name="signedAt" required defaultValue={signingTimeValue(now)} max={signingTimeValue(now)} className="tnum" />
                  </Field>
                  <Field label="Interpreter" span={6} hint="The name of the interpreter, if the explanation was interpreted.">
                    <Input name="interpreterName" maxLength={NAME_MAX} autoComplete="off" />
                  </Field>
                  <Field label="Paper form reference" span={6} hint="The medical records file reference of the signed original, if it has one.">
                    <Input name="paperFormRef" maxLength={PAPER_REF_MAX} autoComplete="off" />
                  </Field>
                </FieldGrid>

                <div className="grid grid-cols-1 gap-[8px]">
                  <label className={TICK_TILE}>
                    <input type="checkbox" name="explained" required className={TICK} />
                    <span className="text-body text-ink">
                      The doctor explained the procedure, its risks and the alternatives, and the questions were answered.
                      <span className="ml-0.5 text-critical" aria-hidden>
                        *
                      </span>
                    </span>
                  </label>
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
                    Valid for {PROCEDURE_VALIDITY_DAYS} days from the signature for this surgery only, unless revoked. Recorded under your login
                    as the attesting staff member.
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

        {recordable && (
          <Panel title="Record Refusal" note="The patient or guardian declined to sign">
            <form action={recordProcedureConsentDecision} data-decision-form="decline">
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
          <Panel title="Revoke Consent" note="At the request of the patient or guardian, before the surgery">
            <form action={revokeProcedureConsent} data-revoke-form id="revoke-consent" className="scroll-mt-[84px]">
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

        {writesNew && (
          <FormFooter
            action={
              <Link href={`/patients/${p.id}/consents/procedure/new?surgery=${s.id}`} className={cn(buttonVariants({ variant: "primary" }), "max-sm:w-full")}>
                <FilePlus2 size={15} strokeWidth={2} aria-hidden />
                Write New Consent
              </Link>
            }
          >
            This consent no longer covers the surgery. A new one replaces it; this one stays on record with its history.
          </FormFooter>
        )}

        <Panel title="The doctor's explanation" note="As written; never edited">
          <RailList data-procedure-explanation>
            {PROCEDURE_TEXT_FIELDS.map((f) => (
              <RailBlock key={f.key} label={f.label}>
                <span className="whitespace-pre-line break-words">{c[f.key]}</span>
              </RailBlock>
            ))}
            <RailBlock label="The patient's questions">
              {c.patientQuestions ? <span className="whitespace-pre-line break-words">{c.patientQuestions}</span> : <span className="text-ink-3">None recorded</span>}
            </RailBlock>
            <RailBlock label="Answers given">
              {c.answersGiven ? <span className="whitespace-pre-line break-words">{c.answersGiven}</span> : <span className="text-ink-3">None recorded</span>}
            </RailBlock>
          </RailList>
        </Panel>

        <Panel title="Patient's acknowledgement" actions={<DraftWordingBadge text={c.consentText} />}>
          <p className="mb-[10px] text-caption text-ink-3">
            As given, version <span className="font-mono tnum">{c.consentVersion}</span>
            {c.consentVersion !== PROCEDURE_CONSENT_ACK.version ? " (since replaced)" : ""}.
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
                    {e.reason && <span className="mt-[2px] block text-caption text-ink-3">Reason: {e.reason}</span>}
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
