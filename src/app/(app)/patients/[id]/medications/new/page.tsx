import { notFound } from "next/navigation";
import { ListPlus } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { addMedicationHistory } from "@/app/actions/patient-history";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { readHistoryDraft } from "@/lib/history-draft";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { SubmissionToken } from "@/components/submission-token";
import { PageHeader, Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit-button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { MedicationFields, TICK, TICK_TILE, VerifiedNowTile } from "@/app/(app)/consents/_lib/history-forms";

export const dynamic = "force-dynamic";

/**
 * Add Medication (consents plan, Phase 5; OD-16: the front desk, doctors and
 * nurses): one medicine the patient takes or took apart from this hospital's
 * prescriptions, with dose, frequency, route, dates, the outside prescriber
 * and who reported it. Saved as not verified unless a doctor ticks "Verified
 * now". A medicine already on the current list is refused until "Add it
 * again" is ticked (the same drug may recur at another dose); the form then
 * comes back filled in. Opened only by the roles of addMedicationHistory.
 */
export default async function NewMedicationPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();
  const draft = await readHistoryDraft("medications", p.id);
  const isDoctor = me.role === "doctor";

  return (
    <>
      <PageHeader
        title="Add Medication"
        subtitle="Record one medicine the patient takes or took, as reported. A doctor verifies it."
        actions={<BackLink href={`/patients/${p.id}?tab=consents`}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      <form action={addMedicationHistory} data-medication-form className="mt-[16px] flex flex-col gap-[16px]">
        <SubmissionToken />
        <input type="hidden" name="patientId" value={p.id} />

        <Panel title="Medicine">
          <MedicationFields d={draft} />
        </Panel>

        <label className={TICK_TILE} data-add-again>
          <input type="checkbox" name="confirmDuplicate" value="yes" className={TICK} />
          <span>
            <span className="block text-body font-medium text-ink">Add it again</span>
            <span className="mt-[2px] block text-caption text-ink-3">
              Tick only when the same medicine is already on the current list and is taken again, for example at another dose.
            </span>
          </span>
        </label>

        {isDoctor && (
          <VerifiedNowTile
            label="Verified now: I have confirmed this medicine with the patient, the label or the prescription."
            defaultChecked={draft.verifiedNow === "yes"}
          />
        )}

        <FormFooter
          action={
            <SubmitButton className="max-sm:w-full">
              <ListPlus size={15} strokeWidth={2} aria-hidden />
              Add Medication
            </SubmitButton>
          }
        >
          {isDoctor ? "Unticked, it is saved as not verified." : "It is saved as not verified until a doctor verifies it."}
        </FormFooter>
      </form>
    </>
  );
}
