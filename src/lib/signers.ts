import "server-only";
import { eq, inArray } from "drizzle-orm";
import { appUser, consultant, db } from "@/lib/db";
import { fmtDateTime } from "@/lib/utils";

/**
 * Who signed a clinical note.
 *
 * A note records the login that signed it (`clinical_note.authored_by`). That
 * login, not the visit's consultant of record, is the signer: an administrator
 * or a covering doctor can sign on a consultant's patient, and the record must
 * say so. A login linked to a consultant also carries that consultant's
 * registration number. Screens and printed documents show the consultant of
 * record separately, as "Consultant".
 *
 * Clinical notes (and their addenda) record an author; vitals and nursing notes
 * record who wrote them (`recorded_by`, see `recorderNames`). Prescriptions and
 * lab orders do not, so nothing here attributes those.
 */

export type Signer = {
  userId: number;
  /** The login's own name. */
  name: string;
  /** Present only when the login is linked to a consultant. */
  regNo: string | null;
  qualification: string | null;
};

/** The signers behind these note authors, in one read. Unknown ids are left out. */
export async function signersById(userIds: (number | null | undefined)[]): Promise<Map<number, Signer>> {
  const ids = [...new Set(userIds.filter((id): id is number => typeof id === "number"))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      userId: appUser.id,
      name: appUser.name,
      regNo: consultant.regNo,
      qualification: consultant.qualification,
    })
    .from(appUser)
    .leftJoin(consultant, eq(consultant.id, appUser.consultantId))
    .where(inArray(appUser.id, ids));
  return new Map(rows.map((r) => [r.userId, r]));
}

/** The signer of one note, or null when the note records no author. */
export function signerOf(
  signers: Map<number, Signer>,
  authoredBy: number | null | undefined
): Signer | null {
  return typeof authoredBy === "number" ? (signers.get(authoredBy) ?? null) : null;
}

/**
 * "Signed by Dr. A. Rao · Reg. No. TSMC/2009/1187", or a plain statement that
 * the signer is not recorded. Never falls back to the consultant of record.
 */
export function signedByText(signer: Signer | null): string {
  if (!signer) return "Signer not recorded";
  return signer.regNo ? `Signed by ${signer.name} · Reg. No. ${signer.regNo}` : `Signed by ${signer.name}`;
}

/**
 * The attribution line a printed document carries for its signed note:
 * "Discharge summary signed by Dr. A. Rao · Reg. No. … · 13 Oct 2026, 10:42".
 */
export function documentSignedByText(what: string, signer: Signer | null, signedAt: Date): string {
  const when = fmtDateTime(signedAt);
  if (!signer) return `${what} signed ${when}; the signer is not recorded.`;
  const reg = signer.regNo ? ` · Reg. No. ${signer.regNo}` : "";
  return `${what} signed by ${signer.name}${reg} · ${when}`;
}

/**
 * The names of the logins that recorded these vitals sets or nursing notes, in
 * one read (`recorded_by`). Unknown ids are left out; render with
 * `recordedByText(recorderName(names, row.recordedBy))` from @/lib/recorded-by.
 */
export async function recorderNames(userIds: (number | null | undefined)[]): Promise<Map<number, string>> {
  const ids = [...new Set(userIds.filter((id): id is number => typeof id === "number"))];
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ids));
  return new Map(rows.map((r) => [r.id, r.name]));
}
