"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { appUser, db, first } from "@/lib/db";
import { manualResetAllowed } from "@/lib/deployment";
import { resetDemoData } from "@/lib/demo-reset";
import { authorize, getSignedIn, startSession } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { recordSecurityEvent, requestSource } from "@/lib/security-log";
import { PUBLIC_DEMO_RESET_LOCKED, refuseOnPublicDemo } from "@/lib/public-demo";

/**
 * §6 reset button: wipes every table and re-seeds from scratch. Administrator
 * only, and only where the deployment allows it: HMS_ALLOW_RESET=1, never on a
 * production-marked deployment (HMIS-088), and never on the public demo
 * (HMS_PUBLIC_DEMO=1), which the nightly schedule resets instead
 * (manualResetAllowed, see @/lib/deployment). The wipe itself is
 * resetDemoData (@/lib/demo-reset), shared with the schedule. Sessions are
 * wiped with everything else, so the administrator who pressed it is signed
 * straight back in (seeded ids are stable).
 *
 * The wipe empties the audit tables too, so the reset is written to the
 * server log before it starts and recorded as the first security event of the
 * fresh data (HMIS-019).
 */
export async function resetDemo() {
  const user = await authorize(["admin"]);
  // The public demo is reset by the nightly schedule only (manualResetAllowed): one
  // visitor's click must not wipe what every other visitor is doing.
  await refuseOnPublicDemo(user, "resetDemo", "/dashboard", PUBLIC_DEMO_RESET_LOCKED);
  // The button is hidden where reset is not allowed, but the action itself is
  // callable: refuse here too, or a replayed request truncates real data.
  if (!manualResetAllowed()) {
    await flash("Reset Demo is switched off on this deployment.", "error");
    redirect("/dashboard");
  }
  const method = (await getSignedIn())?.method ?? "password";
  const source = await requestSource();
  // Out of band (in resetDemoData): the database's own record of who did this is about to be wiped.
  const { at, outcome } = await resetDemoData(`login ${user.id} (${user.username ?? user.name})`);
  if (outcome === "already-running") {
    // Another reset holds the lock: nothing was wiped, this session is intact.
    await flash("Reset Demo is already running. Nothing was changed; reload in a minute.", "warning");
    redirect("/dashboard");
  }

  const event = {
    action: "demo.reset" as const,
    summary: `${user.name} reset the demo data at ${at}: every table was emptied and seeded again`,
    source,
  };
  // Seeded ids are stable, so the administrator who pressed it is normally
  // still there; a login added after seeding is not, and signs in again.
  const still = await db
      .select({ id: appUser.id, username: appUser.username, role: appUser.role })
      .from(appUser)
      .where(eq(appUser.id, user.id))
      .then(first);
  if (!still || still.username !== user.username || still.role !== "admin") {
    await recordSecurityEvent(db, { ...event, actorId: null });
    await flash("Demo data reset. Sign in again: your login was not part of the seeded data.", "warning");
    redirect("/login");
  }
  await startSession(user.id, method, { ...event, actorId: user.id, targetUserId: user.id });
  await flash("Demo data reset. Every screen is back to the seeded state.");
  revalidatePath("/", "layout");
}
