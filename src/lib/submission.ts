import "server-only";
import { redirect } from "next/navigation";
import { eq, sql } from "drizzle-orm";
import { db, first, formSubmission } from "@/lib/db";
import { flash } from "@/lib/flash";
import {
  ALREADY_SENT,
  SUBMISSION_PURGE_BATCH,
  SUBMISSION_TTL_DAYS,
  readSubmissionToken,
} from "@/lib/submission-token";

/**
 * One-time submission tokens (GAP-057; migration 0016). The rules shared with
 * the forms are in @/lib/submission-token; this is the claim.
 *
 * A covered form renders <SubmissionToken />, a fresh random token per render.
 * Its action reads it (`submissionOf`) and claims it inside the transaction
 * that writes the record (`claimSubmission`), after the locks and checks that
 * decide whether anything is written and just before the first write:
 *
 * - The first submission inserts the token and writes the record; both commit
 *   together, or neither does (a refusal or an error rolls the claim back, so
 *   the form can be sent again).
 * - A second submission of the same rendered form finds the token taken
 *   (INSERT ... ON CONFLICT DO NOTHING; sent at the same moment, it waits for
 *   the first to commit). `claimSubmission` throws AlreadySubmitted, which
 *   rolls its transaction back, and the action says ALREADY_SENT (`sentOnce`).
 * - On a path that writes nothing anyway (the record already moved on), the
 *   action asks `alreadySubmitted` so a replay is told the same thing rather
 *   than shown a success it did not have.
 * - A post with no token is handled as before tokens existed.
 *
 * Every successful submission re-renders its screen (a redirect, or a
 * revalidated page), so the next entry on the same screen (another line on a
 * pad, another set of vitals) carries a new token.
 *
 * Claimed tokens older than SUBMISSION_TTL_DAYS are purged by the claims
 * themselves, at most SUBMISSION_PURGE_BATCH at a time, through the index on
 * created_at, skipping rows another claim is purging (SKIP LOCKED): one
 * statement, no extra round trip, and nothing waits on it.
 *
 * Covered actions: registerPatient (both the plain and the confirmed "register
 * as a new patient" path), registerCasualtyArrival, recordOpdVitals,
 * saveConsultationNote, adviseAdmission, addLabOrder, addPrescription, addNoteAddendum,
 * saveRoundNote, dischargePatient, raiseRadiologyOrder, dispenseLine,
 * postCharge, postAllCharges, addManualLine, raisePreauth, decidePreauth,
 * submitClaim, recordClaimOutcome, addNursingNote, addWardVitals, planSurgery,
 * receiveBatch, raiseIndent, moveSpecialtyField, and the masters saves that
 * add a service, ward, bed, consultant, drug, payer or login.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** A form's token with the action and the login claiming it; null when the form sent none. */
export type Submission = { token: string; action: string; userId: number } | null;

/** The submission a form carries, for `action` sent by `userId`; null without a token. */
export function submissionOf(fd: FormData, action: string, userId: number): Submission {
  const token = readSubmissionToken(fd);
  return token ? { token, action, userId } : null;
}

/** Thrown by claimSubmission when the form was sent once already. Rolls the transaction back. */
export class AlreadySubmitted extends Error {
  constructor() {
    super(ALREADY_SENT);
    this.name = "AlreadySubmitted";
  }
}

/**
 * Inside the action's transaction, just before its first write: claim the
 * form's token. Throws AlreadySubmitted when it was claimed before (by a
 * committed submission, or by one sent at the same moment, which this waits
 * for). Does nothing for a form without a token.
 */
export async function claimSubmission(tx: Tx, sub: Submission): Promise<void> {
  if (!sub) return;
  const { rows } = await tx.execute<{ token: string }>(sql`
    with purged as (
      delete from ${formSubmission}
      where token in (
        select expired.token from ${formSubmission} expired
        where expired.created_at < now() - make_interval(days => ${SUBMISSION_TTL_DAYS})
          and expired.token <> ${sub.token}
        order by expired.created_at
        limit ${SUBMISSION_PURGE_BATCH}
        for update skip locked
      )
    )
    insert into ${formSubmission} (token, action, user_id, created_at)
    values (${sub.token}, ${sub.action}, ${sub.userId}, now())
    on conflict (token) do nothing
    returning token
  `);
  if (rows.length === 0) throw new AlreadySubmitted();
}

/**
 * Outside a transaction, on a path that writes nothing: was this form's token
 * claimed already (so this is the same form sent again)? False without a token.
 */
export async function alreadySubmitted(sub: Submission): Promise<boolean> {
  if (!sub) return false;
  const row = await db
    .select({ token: formSubmission.token })
    .from(formSubmission)
    .where(eq(formSubmission.token, sub.token))
    .then(first);
  return !!row;
}

/** Tell the user the form was sent once already, on `to`. */
export async function alreadySent(to: string): Promise<never> {
  await flash(ALREADY_SENT, "info");
  redirect(to);
}

/**
 * Run `work` (the action's transaction). When it throws AlreadySubmitted,
 * nothing was written: say so on `to` (or the path `to` resolves to).
 */
export async function sentOnce<T>(to: string | (() => Promise<string>), work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (e) {
    if (e instanceof AlreadySubmitted) return alreadySent(typeof to === "string" ? to : await to());
    throw e;
  }
}
