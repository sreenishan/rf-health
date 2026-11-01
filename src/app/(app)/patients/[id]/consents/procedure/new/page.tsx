import Link from "next/link";
import { notFound } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { consultant, db, first, patient, surgery } from "@/lib/db";
import { createProcedureConsent } from "@/app/actions/consents";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { fmtDate } from "@/lib/utils";
import {
  CLINICAL_TEXT_MAX,
  PROCEDURE_CONSENT_ACK,
  PROCEDURE_MESSAGES,
  PROCEDURE_TEXT_FIELDS,
  PROCEDURE_STATUS_LABEL,
  procedureConsentNo,
  procedureReplaceable,
  surgeryConsentRefusal,
  surgeryOpenForConsent,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Textarea } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { RailBlock, RailList, RailRow } from "@/components/ui/rail-list";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { SurgeryBadge } from "@/app/(app)/surgeries/_lib/ui";
import { procedureConsentsForSurgery } from "@/app/(app)/consents/_lib/queries";
import { DraftWordingBadge, ProcedureStatusBadge } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/**
 * New Procedure Consent (Phase 3; OD-11, B5: a doctor, for one surgery of the
 * patient). The doctor writes the purpose, the expected benefits, the risks
 * and the alternatives, and the patient's questions with the answers given;
 * the consent is created pending, then signed by the doctor, printed for the
 * patient or guardian and a witness to sign in ink (OD-3), and the decision
 * recorded on its own screen. Opened only by the roles of
 * createProcedureConsent (ACTION_SCREENS in @/lib/access). Without
 * ?surgery= it lists the patient's surgeries a consent can be written for; a
 * surgery that is not this patient's is "not found"; a cancelled, completed
 * or not-fit surgery, or one whose consent still covers it, is told so and
 * offered no form.
 */
export default async function NewProcedureConsentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ surgery?: string }>;
}) {
  const me = await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();
  const back = `/patients/${p.id}?tab=consents`;
  const canOpenSurgery = canAccess(me.role, "/surgeries/1");
  const raw = (await searchParams).surgery;

  const header = (
    <>
      <PageHeader
        title="New Procedure Consent"
        subtitle="Write the consent for one surgery, sign it, print it for the patient to sign, then record the decision on the consent."
        actions={<BackLink href={back}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />
    </>
  );

  // No surgery chosen: the patient's surgeries a consent can still be written for.
  if (!raw) {
    const cases = (
      await db
        .select({ id: surgery.id, procedureName: surgery.procedureName, status: surgery.status, createdAt: surgery.createdAt })
        .from(surgery)
        .where(eq(surgery.patientId, p.id))
        .orderBy(desc(surgery.createdAt), desc(surgery.id))
    ).filter(surgeryOpenForConsent);
    return (
      <>
        {header}
        <Panel title="Choose the surgery" note="A procedure consent covers one surgery only" className="mt-[16px]" bodyClassName="p-0">
          {cases.length === 0 ? (
            <EmptyState variant="compact" title="No surgery to write a consent for" message="Plan the surgery first; its consent is written from it." />
          ) : (
            <ul className="divide-y divide-line" data-consent-surgeries>
              {cases.map((c) => (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-[12px] px-gutter-sm py-[12px] sm:px-gutter">
                  <span className="min-w-0">
                    <span className="block break-words text-body font-medium text-ink">{c.procedureName}</span>
                    <span className="mt-[2px] flex flex-wrap items-center gap-[8px] text-caption text-ink-3">
                      Surgery #{c.id} <SurgeryBadge status={c.status} />
                    </span>
                  </span>
                  <TextLink href={`/patients/${p.id}/consents/procedure/new?surgery=${c.id}`}>Write Consent</TextLink>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </>
    );
  }

  const surgeryId = parseId(raw);
  if (!surgeryId) notFound();
  const s = await db
    .select({ surgery, surgeonName: consultant.name, surgeonDepartment: consultant.department })
    .from(surgery)
    .innerJoin(consultant, eq(consultant.id, surgery.surgeonId))
    .where(eq(surgery.id, surgeryId))
    .then(first);
  // Another patient's surgery is not found here: the URL patient and the surgery's must match.
  if (!s || s.surgery.patientId !== p.id) notFound();
  const sx = s.surgery;
  const refusal = surgeryConsentRefusal(sx);
  const latest = (await procedureConsentsForSurgery(sx.id))[0];
  const live = latest && !procedureReplaceable(latest, sx) ? latest : undefined;
  const replaces = latest && !live ? latest : undefined;

  return (
    <>
      {header}
      <div className="mt-[16px] flex flex-col gap-[16px]">
        <Panel title="Surgery" bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
          <RailList data-consent-surgery={sx.id}>
            <RailBlock label="Procedure">
              <span className="break-words font-medium">{sx.procedureName}</span>
            </RailBlock>
            <RailRow label="Surgery" value={canOpenSurgery ? <TextLink href={`/surgeries/${sx.id}`}>Surgery #{sx.id}</TextLink> : `Surgery #${sx.id}`} />
            <RailRow label="Status" value={<SurgeryBadge status={sx.status} />} />
            <RailRow label="Surgeon" value={`${s.surgeonName} · ${s.surgeonDepartment}`} />
            <RailRow
              label={sx.scheduledAt ? "Scheduled" : "Tentative date"}
              value={sx.scheduledAt ? fmtDate(sx.scheduledAt) : sx.tentativeDate ? fmtDate(sx.tentativeDate) : "None"}
            />
          </RailList>
        </Panel>

        {refusal ? (
          <Notice tone="warn" title={refusal} data-consent-refused />
        ) : !me.consultantId ? (
          <Notice tone="warn" title={PROCEDURE_MESSAGES.noConsultant} />
        ) : live ? (
          <Notice
            tone="info"
            title={`A procedure consent is already on file for this surgery: ${procedureConsentNo(live.id)}`}
            actions={
              <Link href={`/consents/procedure/${live.id}`} className={buttonVariants({ variant: "secondary" })}>
                Open Consent
              </Link>
            }
            data-consent-on-file={live.id}
          >
            <span className="inline-flex flex-wrap items-center gap-[8px]">
              Status <ProcedureStatusBadge status={live.shown} />
              One procedure consent is kept live for each surgery.
            </span>
          </Notice>
        ) : (
          <form action={createProcedureConsent} className="flex flex-col gap-[16px]" data-procedure-consent-form>
            <SubmissionToken />
            <input type="hidden" name="patientId" value={p.id} />
            <input type="hidden" name="surgeryId" value={sx.id} />
            <input type="hidden" name="procedureName" value={sx.procedureName} />
            <Panel title="The doctor's explanation" note="Written for the patient; it cannot be edited once created">
              <FieldGrid>
                {PROCEDURE_TEXT_FIELDS.map((f) => (
                  <Field key={f.key} label={f.label} required span={12} hint={f.hint}>
                    <Textarea name={f.key} required maxLength={CLINICAL_TEXT_MAX} rows={3} />
                  </Field>
                ))}
                <Field label="The patient's questions" span={6} hint="As the patient or guardian asked them, if any.">
                  <Textarea name="patientQuestions" maxLength={CLINICAL_TEXT_MAX} rows={3} />
                </Field>
                <Field label="Answers given" span={6} hint="How each question was answered.">
                  <Textarea name="answersGiven" maxLength={CLINICAL_TEXT_MAX} rows={3} />
                </Field>
              </FieldGrid>
            </Panel>
            <Panel title="Patient's acknowledgement" actions={<DraftWordingBadge text={PROCEDURE_CONSENT_ACK.text} />}>
              <p className="mb-[10px] text-caption text-ink-3">
                Version <span className="font-mono tnum">{PROCEDURE_CONSENT_ACK.version}</span>. Saved word for word with the consent and printed
                under your explanation.
              </p>
              <div data-consent-wording className="whitespace-pre-line text-body text-ink">
                {PROCEDURE_CONSENT_ACK.text}
              </div>
            </Panel>
            <FormFooter
              action={
                <SubmitButton className="max-sm:w-full">
                  <FilePlus2 size={15} strokeWidth={2} aria-hidden />
                  Create Procedure Consent
                </SubmitButton>
              }
            >
              {replaces
                ? `It replaces ${procedureConsentNo(replaces.id)} (${replaces.changed ? "procedure changed" : PROCEDURE_STATUS_LABEL[replaces.shown]}). It is not valid until you sign it and the patient's signed form is recorded.`
                : "It is not valid until you sign it and the patient's signed form is recorded."}
            </FormFooter>
          </form>
        )}
      </div>
    </>
  );
}
