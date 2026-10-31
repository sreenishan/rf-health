import "server-only";
import { asc, eq, ne, and } from "drizzle-orm";
import { appUser, db, patientAllergy } from "@/lib/db";
import { allergySummary, type AllergyRowLike, type AllergySummary } from "@/lib/allergy-list";

/**
 * A patient's allergies as every screen reads them (consents plan B6): the
 * structured rows (not entered in error), with the verifying doctor's name,
 * merged with the registration text by `allergySummary`. The patient banner,
 * the record's Clinical Flags, the printed prescription and discharge summary
 * and the quick view's summary API all call this one function, so a row is
 * labelled the same everywhere. Nothing here decides access: the banner is
 * shown to every role, as it always was.
 */
export async function allergyRowsOf(patientId: number): Promise<AllergyRowLike[]> {
  const rows = await db
    .select({
      id: patientAllergy.id,
      allergyType: patientAllergy.allergyType,
      substance: patientAllergy.substance,
      reaction: patientAllergy.reaction,
      severity: patientAllergy.severity,
      status: patientAllergy.status,
      source: patientAllergy.source,
      verification: patientAllergy.verification,
      verifiedByName: appUser.name,
      legacyTextSnapshot: patientAllergy.legacyTextSnapshot,
    })
    .from(patientAllergy)
    .leftJoin(appUser, eq(appUser.id, patientAllergy.verifiedBy))
    .where(and(eq(patientAllergy.patientId, patientId), ne(patientAllergy.status, "entered_in_error")))
    .orderBy(asc(patientAllergy.id));
  return rows;
}

/** The merged allergy status of a patient: rows on the banner plus the labelled registration text. */
export async function allergySummaryOf(patient: { id: number; allergies: string | null }): Promise<AllergySummary> {
  return allergySummary(await allergyRowsOf(patient.id), patient.allergies);
}
