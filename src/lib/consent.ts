import { and, desc, eq } from "drizzle-orm";
import { db, appUser, patientConsent, first } from "@/lib/db";

/**
 * Patient consent at registration (owner-approved wording).
 *
 * The clerk confirms this sentence on the registration form; the patient
 * record is written only with it ticked, and the consent row (this text, its
 * version id, who confirmed it and when) commits in the same transaction. The
 * wording is versioned: a new wording gets a new version id, and rows already
 * written keep the text they were given under.
 */
export const REGISTRATION_CONSENT = {
  purpose: "registration",
  version: "registration-v1",
  text: "I confirm that the patient has provided consent to create and maintain their patient account and health records in RF Health for the purpose of receiving healthcare services.",
} as const;

export type ConsentOnRecord = {
  recordedAt: Date;
  version: string;
  recordedByName: string | null;
};

/**
 * The registration consent on record for a patient, or null when there is
 * none. Only a row with `given` set counts: no row (seeded patients, anyone
 * registered before consent was captured) reads as "not recorded", never as
 * consent.
 */
export async function registrationConsent(patientId: number): Promise<ConsentOnRecord | null> {
  const row = await db
    .select({
      recordedAt: patientConsent.recordedAt,
      version: patientConsent.textVersion,
      given: patientConsent.given,
      recordedByName: appUser.name,
    })
    .from(patientConsent)
    .leftJoin(appUser, eq(appUser.id, patientConsent.recordedBy))
    .where(and(eq(patientConsent.patientId, patientId), eq(patientConsent.purpose, REGISTRATION_CONSENT.purpose)))
    .orderBy(desc(patientConsent.recordedAt), desc(patientConsent.id))
    .limit(1)
    .then(first);
  if (!row || !row.given) return null;
  return { recordedAt: row.recordedAt, version: row.version, recordedByName: row.recordedByName };
}
