/**
 * The sign-in lock's rules (GAP-091): pure values and functions with no server
 * imports, so the Users master and the unit tests share them. The counting
 * itself is in @/lib/sign-in-throttle.
 *
 * After MAX_FAILURES unsuccessful password attempts for one username within
 * FAILURE_WINDOW_MS, that username is refused, whether or not the next password
 * would be right, until the window has passed, the right password clears the
 * count, or an administrator clears it (a new password, or "Clear sign-in lock"
 * in Masters, Users & Roles). Sign-in and the current-password check on My
 * Account count together: both are guesses at the same password.
 */

import { isUndefinedTable } from "@/lib/db/errors";

export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/** Failures at or after this moment count towards the lock. */
export function windowStart(now: Date): Date {
  return new Date(now.getTime() - FAILURE_WINDOW_MS);
}

/** Is a username with this many failures in the window locked? */
export function isLocked(recentFailures: number): boolean {
  return recentFailures >= MAX_FAILURES;
}

/**
 * What a login's attempts are counted under: its username as sign-in reads
 * it (trimmed, lower case). A login with no username cannot sign in with a
 * password; its My Account checks count under "#<id>", which no username can
 * be (usernames are letters, digits, dot, dash and underscore).
 */
export function throttleKey(user: { id: number; username: string | null }): string {
  const username = user.username?.trim().toLowerCase();
  return username ? username : `#${user.id}`;
}

/**
 * An attempt that could not be counted. Only a missing sign_in_failure table
 * (SQLSTATE 42P01, a deployment that reached the database before the
 * migration creating it) lets the password be checked without the lock
 * ("allowed"): that lock cannot exist yet. Every other failure (the database
 * refusing, a dropped connection, a timeout, anything unexpected) refuses the
 * attempt unchecked ("unavailable"), so trouble counting never switches the
 * lock off.
 */
export function whenCountingFails(e: unknown): "allowed" | "unavailable" {
  return isUndefinedTable(e) ? "allowed" : "unavailable";
}
