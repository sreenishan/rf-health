import { and, eq, ne } from "drizzle-orm";
import { auditLog, db, first, patient, patientIdentity } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { maskAadhaar } from "@/lib/aadhaar";

/**
 * Reading and writing a patient's Aadhaar row (patient_identity, 0031). The
 * number is sealed and opened in @/lib/aadhaar-crypto; this module only moves
 * sealed rows and never sees the digits.
 *
 * The audit rows say what happened (recorded, changed, viewed, registered
 * without one at casualty) and who did it. None carries the number or its
 * last four digits: `changes` is always empty.
 */

/** The audit entity of every Aadhaar row (AuditEntity "aadhaar"). */
export const AADHAAR_ENTITY = "aadhaar";

/** What the record shows: the masked number, or null for none on record. */
export async function maskedAadhaarOf(patientId: number): Promise<string | null> {
  const row = await db
    .select({ last4: patientIdentity.aadhaarLast4 })
    .from(patientIdentity)
    .where(eq(patientIdentity.patientId, patientId))
    .then(first);
  return row ? maskAadhaar(row.last4) : null;
}

/** Was this patient registered at casualty without an Aadhaar number (audited at registration)? */
export async function registeredAtCasualtyWithoutAadhaar(patientId: number): Promise<boolean> {
  const row = await db
    .select({ id: auditLog.id })
    .from(auditLog)
    .where(
      and(
        eq(auditLog.patientId, patientId),
        eq(auditLog.entity, AADHAAR_ENTITY),
        eq(auditLog.action, "registered_without")
      )
    )
    .limit(1)
    .then(first);
  return !!row;
}

/** The patient already holding this number (by its digest), other than `except`. */
export async function aadhaarHolder(hmac: string, except?: number): Promise<{ id: number; uhid: string } | undefined> {
  return await db
    .select({ id: patient.id, uhid: patient.uhid })
    .from(patientIdentity)
    .innerJoin(patient, eq(patient.id, patientIdentity.patientId))
    .where(
      except === undefined
        ? eq(patientIdentity.aadhaarHmac, hmac)
        : and(eq(patientIdentity.aadhaarHmac, hmac), ne(patientIdentity.patientId, except))
    )
    .limit(1)
    .then(first);
}

/** A save lost the race for this number: the unique digest refused it. */
export function isAadhaarClash(e: unknown): boolean {
  if (!isUniqueViolation(e)) return false;
  const err = e as { constraint?: string; cause?: { constraint?: string } } | null;
  return (err?.constraint ?? err?.cause?.constraint ?? "") === "patient_identity_aadhaar_hmac_unique";
}

/** The sealed row for one patient, or undefined. Only the administrator's reveal reads it. */
export async function sealedAadhaarOf(patientId: number) {
  return await db.select().from(patientIdentity).where(eq(patientIdentity.patientId, patientId)).then(first);
}

