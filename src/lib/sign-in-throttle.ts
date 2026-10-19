import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { db, signInFailure } from "@/lib/db";
import { failureMessage } from "@/lib/db/errors";
import { MAX_FAILURES, isLocked, whenCountingFails, windowStart } from "@/lib/sign-in-lock";

/**
 * Counting password attempts against the sign-in lock (GAP-091; rules in
 * @/lib/sign-in-lock). An attempt is counted BEFORE its password is checked,
 * under a transaction-scoped advisory lock on the username: the count and the
 * new row are one step, so however many attempts arrive at the same moment,
 * at most MAX_FAILURES of them reach the password check in a window. A right
 * password then clears the count (clearFailures); a wrong one leaves its row.
 *
 * Fails open only where the lock cannot exist yet: if the sign_in_failure
 * table is missing (a deployment that reached production before its
 * migration), sign-in keeps working without the lock rather than breaking for
 * everyone. Any other failure to count (the database refusing, a dropped
 * connection, a timeout) fails closed: the attempt is refused unchecked, as
 * "unavailable", and the caller asks the user to try again shortly. Otherwise
 * a database under strain would switch the lock off for every guess.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Held until `tx` ends: one username's attempts, clears and counts happen one at a time. */
export async function lockUsername(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('sign_in_failure'), hashtext(${key}))`);
}

/** Failures on record for this username within the window. */
export async function recentFailureCount(tx: Tx | typeof db, key: string, now: Date): Promise<number> {
  const rows = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(signInFailure)
    .where(and(eq(signInFailure.username, key), gt(signInFailure.at, windowStart(now))));
  return Number(rows[0]?.n ?? 0);
}

/**
 * Count one password attempt for `key`. "locked": MAX_FAILURES failures are
 * already on record in the window, nothing is written, and the password must
 * not be checked. "allowed": the attempt is on record as a failure until a
 * right password clears it (or, the table missing, nothing could be counted).
 * "unavailable": the attempt could not be counted for any other reason, and
 * the password must not be checked (whenCountingFails).
 */
export async function beginPasswordAttempt(key: string, now: Date = new Date()): Promise<"allowed" | "locked" | "unavailable"> {
  try {
    return await db.transaction(async (tx) => {
      await lockUsername(tx, key);
      if (isLocked(await recentFailureCount(tx, key, now))) return "locked" as const;
      await tx.insert(signInFailure).values({ username: key, at: now });
      return "allowed" as const;
    });
  } catch (e) {
    const outcome = whenCountingFails(e);
    // Refused unchecked: say why in the server log (Postgres's reason only, never the bound values).
    if (outcome === "unavailable") console.error("[hms] sign-in attempt could not be counted; refused unchecked:", failureMessage(e));
    return outcome;
  }
}

/** A right password: the username's failures are cleared. */
export async function clearFailures(key: string): Promise<void> {
  try {
    await db.delete(signInFailure).where(eq(signInFailure.username, key));
  } catch {}
}

/**
 * Inside an administrator's change (a new password, or Clear sign-in lock):
 * clear these usernames' failures under their locks. Returns whether any of
 * them was locked when cleared, so the change can say so.
 */
export async function clearFailuresIn(tx: Tx, keys: string[], now: Date): Promise<{ wasLocked: boolean; failures: number }> {
  let failures = 0;
  for (const key of [...new Set(keys.filter(Boolean))].sort()) {
    await lockUsername(tx, key);
    failures = Math.max(failures, await recentFailureCount(tx, key, now));
    await tx.delete(signInFailure).where(eq(signInFailure.username, key));
  }
  return { wasLocked: isLocked(failures), failures };
}

/** Which of these usernames are locked now, with their failure counts in the window. */
export async function lockedUsernames(keys: string[], now: Date = new Date()): Promise<Map<string, number>> {
  const wanted = [...new Set(keys.filter(Boolean))];
  if (wanted.length === 0) return new Map();
  try {
    const rows = await db
      .select({ username: signInFailure.username, n: sql<number>`count(*)::int` })
      .from(signInFailure)
      .where(and(inArray(signInFailure.username, wanted), gt(signInFailure.at, windowStart(now))))
      .groupBy(signInFailure.username);
    return new Map(rows.filter((r) => Number(r.n) >= MAX_FAILURES).map((r) => [r.username, Number(r.n)]));
  } catch {
    return new Map();
  }
}
