import { reseed, type ReseedOutcome } from "@/lib/db/bootstrap";
import type { Db } from "@/lib/db";

/**
 * The one Reset Demo: empty every table and seed it again. Shared by the
 * administrator's button (resetDemo in @/app/actions/reset) and the nightly
 * schedule (GET /api/cron/reset-demo), so the two can never drift apart.
 * Callers check the deployment's rule first (manualResetAllowed for the
 * button, resetAllowed for the schedule; @/lib/deployment), and reseed()
 * refuses again on its own where reset is not allowed at all.
 *
 * The wipe empties the audit tables too, so who started it is written to the
 * server log before it starts (out of band: the database's own record is
 * about to go), and the caller records it as the first security event of the
 * fresh data (HMIS-019); `inside` runs in the reset's own transaction, so
 * an event written there commits with the reset or not at all. A reset that
 * finds another one running changes nothing ("already-running"). `startedBy` names a login id or "the nightly
 * schedule"; never a secret, a password or anything a patient record holds.
 */
export async function resetDemoData(
  startedBy: string,
  inside?: (tx: Db, at: string) => Promise<void>
): Promise<{ at: string; outcome: ReseedOutcome }> {
  const at = new Date().toISOString();
  console.warn(`[hms] Reset Demo started by ${startedBy} at ${at}`);
  // One transaction, under the reset lock (@/lib/db/bootstrap reseed): all or nothing, one at a time.
  const outcome = await reseed(inside ? (tx) => inside(tx, at) : undefined);
  if (outcome === "already-running") console.warn(`[hms] Reset Demo by ${startedBy} not started: another reset is running`);
  return { at, outcome };
}
