import { notFound } from "next/navigation";
import { ListPlus } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { addAllergy } from "@/app/actions/patient-history";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { LEGACY_LABEL, legacyAllergyRow } from "@/lib/allergy-list";
import { readHistoryDraft } from "@/lib/history-draft";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { SubmissionToken } from "@/components/submission-token";
import { VerificationChip } from "@/components/allergy-status";
import { Notice } from "@/components/ui/notice";
import { PageHeader, Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit-button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { AllergyFields, VerifiedNowTile } from "@/app/(app)/consents/_lib/history-forms";

export const dynamic = "force-dynamic";

/**
 * Add Allergy (consents plan, Phase 5; OD-9: the front desk, doctors and
 * nurses). One allergy as reported: its type, substance, reaction, severity,
 * when it started, who reported it, notes. It is saved unverified ("Patient-
 * reported – not verified") unless a doctor ticks "Verified now". With
 * ?from=registration, a doctor converts the allergy text recorded at
 * registration into a row (OD-8): the text is shown as it is, and the row
 * keeps it, so the banner stops showing it twice; if the text changes later
 * it shows again. Opened only by the roles of addAllergy (ACTION_SCREENS).
 */
export default async function NewAllergyPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string }>;
}) {
  const me = await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();
  const isDoctor = me.role === "doctor";
  const legacy = legacyAllergyRow(p.allergies);
  // The registration text being converted (a doctor, and only while it names an allergy), or null.
  const converting = (await searchParams).from === "registration" && isDoctor ? legacy : null;
  const draft = await readHistoryDraft("allergies", p.id);
  const d = converting && !draft.substance ? { ...draft, substance: converting.text } : draft;
  const back = `/patients/${p.id}?tab=consents`;

  return (
    <>
      <PageHeader
        title={converting ? "Convert Registration Allergy" : "Add Allergy"}
        subtitle={
          converting
            ? "Record the allergy written at registration as an entry on the list, then verify it."
            : "Record one allergy as reported. A doctor verifies it."
        }
        actions={<BackLink href={back}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      <form action={addAllergy} data-allergy-form className="mt-[16px] flex flex-col gap-[16px]">
        <SubmissionToken />
        <input type="hidden" name="patientId" value={p.id} />
        {converting && <input type="hidden" name="legacyText" value={converting.text} />}

        {converting && (
          <Notice tone="info" title="Recorded at registration" data-converting-registration>
            <span className="inline-flex flex-wrap items-center gap-[8px]">
              <span className="break-words font-medium text-ink">{converting.text}</span>
              <VerificationChip verification="unverified" label={LEGACY_LABEL} />
            </span>
            <span className="mt-[4px] block text-caption text-ink-3">
              The text itself is not changed. It stays on the banner, not verified, unless this entry keeps the whole text as the substance. Add any other allergies from the list.
            </span>
          </Notice>
        )}

        <Panel title="Allergy">
          <AllergyFields d={d} legacySource={!!converting} />
        </Panel>

        {isDoctor && (
          <VerifiedNowTile
            label="Verified now: I have confirmed this allergy with the patient or the records."
            defaultChecked={draft.verifiedNow === "yes"}
          />
        )}

        <FormFooter
          action={
            <SubmitButton className="max-sm:w-full">
              <ListPlus size={15} strokeWidth={2} aria-hidden />
              Add Allergy
            </SubmitButton>
          }
        >
          {isDoctor ? "Unticked, it is saved as not verified." : "It is saved as not verified until a doctor verifies it."}
        </FormFooter>
      </form>
    </>
  );
}
