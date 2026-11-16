import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/role-labels";
import { isPublicDemo } from "@/lib/deployment";
import { flash } from "@/lib/flash";
import { requestSource } from "@/lib/security-log";
import { recordRefusalOnce } from "@/lib/security-record";
import { publicDemoRefusedEvent, type PublicDemoLockedAction } from "@/lib/security-events";

/**
 * The public demo's guardrails (HMS_PUBLIC_DEMO=1; owner decision, 14 Nov
 * 2026: the administrator's one-click card stays, but administrator changes
 * that could take the demo away from its visitors are blocked).
 *
 * Refused on the server, whatever the browser sends: a change to a login
 * (saveUser: role, status, password, name), a password change (changePassword),
 * the sign-in mode (saveSecurity: demo mode off would end every one-click
 * session and leave nobody able to sign in), the hospital profile
 * (saveHospitalProfile) and clearing a sign-in lock (clearSignInLock); and the
 * manual Reset Demo, which the nightly schedule does instead. Everything else
 * the administrator does (the other masters, reports, the audit log) and every
 * clinical and billing action works as on any deployment. The screens show
 * those forms disabled with PUBLIC_DEMO_LOCKED_NOTE (PublicDemoLockNotice), so
 * nobody fills one in only to be refused; this check is the real guard.
 */

/** The refusal toast, the same for every locked setting. */
export const PUBLIC_DEMO_LOCKED =
  "Not saved. This is a public demo: user, password, sign-in and hospital settings cannot be changed here.";

/** The refusal toast for the manual Reset Demo on the public demo. */
export const PUBLIC_DEMO_RESET_LOCKED = "Not reset. This is a public demo: its data resets every night on its own.";

/**
 * Call straight after the action's role check. Off the public demo it returns
 * and the action carries on unchanged. On it, the refusal is recorded as a
 * security event (once per login and action a minute, as every refusal is;
 * never anything the form held), the toast says why, and the request goes back
 * to `back` with nothing read or written.
 */
export async function refuseOnPublicDemo(
  user: { id: number; name: string; role: string },
  action: PublicDemoLockedAction,
  back: string,
  message: string = PUBLIC_DEMO_LOCKED
): Promise<void> {
  if (!isPublicDemo()) return;
  try {
    const source = await requestSource();
    const draft = publicDemoRefusedEvent(user, action, (r) => ROLE_LABEL[r] ?? r);
    await recordRefusalOnce(db, { actorId: user.id, ...draft, source }, new Date());
  } catch {
    // Best effort, as for every refusal: the refusal stands whether or not it was recorded.
  }
  await flash(message, "error");
  redirect(back);
}
