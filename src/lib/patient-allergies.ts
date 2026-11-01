import "server-only";
import { asc, eq, ne, and } from "drizzle-orm";
import { appUser, db, first, patient, patientAllergy } from "@/lib/db";
import { allergySummary, type AllergySummary } from "@/lib/allergy-list";
import type { AllergySource, MatchRow } from "@/lib/allergy-match";

type Reader = Pick<typeof db, "select">;

/**
 * A patient's allergies as every screen reads them (consents plan B6): the
 * structured rows (not entered in error), with the verifying doctor's name,
 * merged with the registration text by `allergySummary`. The patient banner,
 * the record's Clinical Flags, the printed prescription and discharge summary
 * and the quick view's summary API all call this one function, so a row is
 * labelled the same everywhere. The prescribing allergy check (@/lib/allergy-match)
 * reads the same rows, inside its own transaction (`exec`). Nothing here decides access: the banner is
 * shown to every role, as it always was.
 */
export async function allergyRowsOf(patientId: number, exec: Reader = db): Promise<MatchRow[]> {
  const rows = await exec
    .select({
      id: patientAllergy.id,
      drugId: patientAllergy.drugId,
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

/**
 * What the prescribing allergy check reads for a patient: the rows and the
 * registration text, read through `exec` (the prescribing or mapping
 * transaction, so an allergy committed a moment earlier is seen).
 */
export async function allergySourceOf(patientId: number, exec: Reader = db): Promise<AllergySource> {
  const p = await exec.select({ allergies: patient.allergies }).from(patient).where(eq(patient.id, patientId)).then(first);
  return { rows: await allergyRowsOf(patientId, exec), legacyText: p?.allergies ?? null };
}
