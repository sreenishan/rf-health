import Link from "next/link";
import { notFound } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { createGeneralConsent } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { GENERAL_CONSENT, LIVE_STATUSES, generalConsentNo } from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { SubmissionToken } from "@/components/submission-token";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { generalConsentsOf } from "@/app/(app)/consents/_lib/queries";
import { ConsentStatusBadge, DraftWordingBadge } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/**
 * New General Consent (Phase 2; OD-2: the front desk, doctors and nurses). It
 * creates a pending consent on the wording of the day; the form is then
 * printed, signed in ink by the patient or guardian and a witness (OD-3), and
 * the decision recorded on the consent's own screen. Opened only by the roles
 * of createGeneralConsent (ACTION_SCREENS in @/lib/access). A patient with a
 * pending or accepted consent is pointed to it instead.
 */
export default async function NewGeneralConsentPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  const consents = await generalConsentsOf(p.id);
  const live = consents.find((c) => (LIVE_STATUSES as readonly string[]).includes(c.status));
  const latest = consents[0];
  const back = `/patients/${p.id}?tab=consents`;

  return (
    <>
      <PageHeader
        title="New General Consent"
        subtitle="Create the consent, print it for signing, then record the decision on the consent."
        actions={<BackLink href={back}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      {live ? (
        <Notice
          tone={live.effective === "expired" ? "warn" : "info"}
          title={
            live.effective === "expired"
              ? `The general consent on file, ${generalConsentNo(live.id)}, has expired`
              : `A general consent is already on file: ${generalConsentNo(live.id)}`
          }
          className="mt-[16px]"
          actions={
            <Link href={`/consents/general/${live.id}`} className={buttonVariants({ variant: "secondary" })}>
              Open Consent
            </Link>
          }
          data-consent-on-file={live.id}
        >
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            Status <ConsentStatusBadge status={live.effective} />
            {live.effective === "expired" ? "Open it and use Start New Consent." : "One general consent is kept live per patient."}
          </span>
        </Notice>
      ) : (
        <div className="mt-[16px] flex flex-col gap-[16px]">
          <Panel title="Consent wording" actions={<DraftWordingBadge text={GENERAL_CONSENT.text} />}>
            <p className="mb-[10px] text-caption text-ink-3">
              Version <span className="font-mono tnum">{GENERAL_CONSENT.version}</span>. Saved word for word with the consent; the
              printed form carries the same text.
            </p>
            <div data-consent-wording className="whitespace-pre-line text-body text-ink">
              {GENERAL_CONSENT.text}
            </div>
          </Panel>
          <form action={createGeneralConsent}>
            <SubmissionToken />
            <input type="hidden" name="patientId" value={p.id} />
            <FormFooter
              action={
                <SubmitButton className="max-sm:w-full">
                  <FilePlus2 size={15} strokeWidth={2} aria-hidden />
                  Create Pending Consent
                </SubmitButton>
              }
            >
              {latest && (latest.effective === "declined" || latest.effective === "revoked")
                ? `It replaces ${generalConsentNo(latest.id)} (${latest.effective}). It is not valid until the signed form is recorded.`
                : "It is not valid until the signed form is recorded."}
            </FormFooter>
          </form>
        </div>
      )}
    </>
  );
}
