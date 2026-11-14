import { reseed } from "@/lib/db/bootstrap";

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
 * fresh data (HMIS-019). `startedBy` names a login id or "the nightly
 * schedule"; never a secret, a password or anything a patient record holds.
 */
export async function resetDemoData(startedBy: string): Promise<{ at: string }> {
  const at = new Date().toISOString();
  console.warn(`[hms] Reset Demo started by ${startedBy} at ${at}`);
  await reseed();
  return { at };
}
