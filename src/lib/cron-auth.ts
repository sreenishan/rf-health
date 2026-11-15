import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The scheduled reset's check (GET /api/cron/reset-demo). Pure: no server
 * imports, so it is unit tested (tests/phase0-rules.spec.ts). Vercel Cron sends
 * the project's CRON_SECRET as `Authorization: Bearer <CRON_SECRET>`.
 */

/**
 * Whether an Authorization header carries exactly `Bearer <secret>`, compared
 * in constant time (both sides hashed to the same length first, so neither the
 * length nor the content of the secret leaks through timing). An unset or
 * empty secret never matches anything: a schedule with no secret configured
 * is refused, never open.
 */
export function bearerMatches(header: string | null | undefined, secret: string | undefined): boolean {
  if (!secret) return false;
  const sent = header ?? "";
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  const equal = timingSafeEqual(digest(sent), digest(`Bearer ${secret}`));
  return equal && sent.length > 0;
}
