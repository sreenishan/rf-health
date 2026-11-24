"use server";

import { auditLog, db } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { groupAadhaar } from "@/lib/aadhaar";
import { openAadhaar, readAadhaarKey } from "@/lib/aadhaar-crypto";
import { AADHAAR_ENTITY, sealedAadhaarOf } from "@/lib/patient-identity";

/** What the administrator's "Show full Aadhaar" gets back. */
export type AadhaarRevealState =
  | { kind: "idle" }
  | { kind: "shown"; patientId: number; number: string }
  | { kind: "error"; message: string };

/**
 * Show one patient's full Aadhaar number to the administrator (owner
 * decisions, 24 Nov 2026). The administrator alone: every other role is
 * refused by the role check and sees only XXXX XXXX 1234.
 *
 * An explicit POST from the patient record. The number is decrypted here, on
 * the server, and returned once in this action's response (rendered by the
 * record's reveal panel, never put in the URL, a cookie, a flash or the page's
 * cache: the response is dynamic, no-store). Every reveal writes an audit row,
 * "Aadhaar viewed", naming who and which patient, never the number.
 *
 * Used with useActionState, so it receives the previous state first; a form
 * posted without script (or crafted) may call it with the form data alone.
 */
export async function revealAadhaar(prev: unknown, formData?: FormData): Promise<AadhaarRevealState> {
  const user = await authorize(["admin"]);
  const fd = formData ?? (prev instanceof FormData ? prev : null);
  const patientId = parseId(String(fd?.get("patientId") ?? ""));
  if (!patientId) return { kind: "error", message: "No patient was named. Open the patient's record and try again." };

  const row = await sealedAadhaarOf(patientId);
  if (!row) return { kind: "error", message: "No Aadhaar number is on record for this patient." };
  const key = readAadhaarKey();
  if (!key) return { kind: "error", message: "Aadhaar can't be shown until the encryption key is configured." };
  const number = openAadhaar(row, patientId, key);
  if (!number) {
    return {
      kind: "error",
      message: "The Aadhaar number on record could not be opened with the configured key. Ask the administrator who holds the key.",
    };
  }

  await db.insert(auditLog).values({
    at: new Date(),
    userId: user.id,
    entity: AADHAAR_ENTITY,
    entityId: patientId,
    patientId,
    action: "viewed",
    summary: "Aadhaar viewed",
    changes: [],
    reason: null,
  });
  return { kind: "shown", patientId, number: groupAadhaar(number) };
}
