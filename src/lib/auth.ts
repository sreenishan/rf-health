import { randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt } from "drizzle-orm";
import { db, appUser, hospitalProfile, session, type AppUser, type Session, first } from "@/lib/db";
import { flash } from "@/lib/flash";
import { secureCookies } from "@/lib/deployment";
import { recordActionRefused, recordPageRefused, recordSecurityEvent, type SecurityEventInput } from "@/lib/security-log";
import { NAV_BY_ROLE, canAccess, landingFor, moduleOfPath, moduleOfPrintPath, type Role } from "@/lib/access";
import { modulesOf } from "@/lib/modules";
import { ADMIN_REFUSED, type ActionName } from "@/lib/action-roles";

export { NAV_BY_ROLE, canAccess, landingFor };

/**
 * Sign-in and sessions.
 *
 * A session is a random id in an http-only cookie, looked up in the `session`
 * table, so signing out (or a demo reset) really ends it. Users sign in with a
 * username and password; in demo mode the login page also offers one-click
 * profiles and the header offers a role switcher, for presentations.
 *
 * Access: pages are checked in the app shell (`canAccess`), and every server
 * action that changes data calls `authorize()` with the roles allowed to do it.
 *
 * A password chosen by someone else (the seed, or an administrator creating or
 * resetting a login) must be replaced before anything else (HMIS-018, 150): a
 * session started with such a password opens only My Account, where the user
 * chooses their own. One-click sessions (demo mode) use no password and are not
 * held there.
 */

export const SESSION_COOKIE = "hms_session";
const SESSION_HOURS = 12;

export type SessionMethod = NonNullable<Session["method"]>;

export type SignedIn = {
  user: AppUser;
  /** How this session started; null for a session from before migration 0011. */
  method: SessionMethod | null;
  /**
   * Signed in with a password someone else chose: only My Account (and signing
   * out) until the user changes it. Anything but a one-click session counts.
   */
  passwordChangeRequired: boolean;
};

/**
 * The signed-in session, including one that must change its password first.
 * Memoised per request (React `cache`): the shell, the page guard and the page
 * itself all ask, and should cost one query, not three. Server actions run
 * outside a render, where `cache` simply does not memoise.
 */
export const getSignedIn = cache(async (): Promise<SignedIn | null> => {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const row = await db
      .select({ user: appUser, method: session.method })
      .from(session)
      .innerJoin(appUser, eq(appUser.id, session.userId))
      // A disabled account's sessions stop working on the next request.
      .where(and(eq(session.id, id), gt(session.expiresAt, new Date()), eq(appUser.active, true))).then(first);
  if (!row) return null;
  return {
    user: row.user,
    method: row.method ?? null,
    passwordChangeRequired: row.user.mustChangePassword === true && row.method !== "one_click",
  };
});

/**
 * The signed-in user who may work. Null when signed out, and also while the
 * session must change its password first: API routes, pages and actions that
 * ask this treat that session as signed out (fail closed). My Account, the page
 * guards and sign-out read getSignedIn instead.
 */
export const getCurrentUser = cache(async (): Promise<AppUser | null> => {
  const signedIn = await getSignedIn();
  return signedIn && !signedIn.passwordChangeRequired ? signedIn.user : null;
});

/**
 * Start a session for this user (server actions only: it sets a cookie). The
 * sign-in's security event is written in the same transaction as the session,
 * so no session exists without its event (HMIS-019).
 *
 * `onlyInDemoMode` (one-click sign-in): demo mode is read again in the same
 * transaction, under a share lock on the profile row that switching demo mode
 * off locks for update, so a one-click session is never started after demo
 * mode went off, even by a click sent at that moment (GAP-088: switching it off
 * ends every one-click session). Returns false, with nothing written, when demo
 * mode is off.
 */
export async function startSession(
  userId: number,
  method: SessionMethod,
  event: SecurityEventInput,
  opts: { onlyInDemoMode?: boolean } = {}
): Promise<boolean> {
  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  const started = await db.transaction(async (tx) => {
    if (opts.onlyInDemoMode) {
      const profile = await tx.select({ demoMode: hospitalProfile.demoMode }).from(hospitalProfile).for("share").then(first);
      if (!profile?.demoMode) return false;
    }
    await tx.insert(session).values({ id, userId, createdAt: now, expiresAt, method });
    await recordSecurityEvent(tx, event);
    return true;
  });
  if (!started) return false;
  (await cookies()).set(SESSION_COOKIE, id, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    expires: expiresAt,
    // Secure (HTTPS only) unless HMS_INSECURE_COOKIES=1 opts out for plain
    // http on another address; browsers accept Secure cookies on
    // http://localhost. Never opted out on Vercel or production (HMIS-088).
    secure: secureCookies(),
  });
  return true;
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (id) await db.delete(session).where(eq(session.id, id));
  jar.delete(SESSION_COOKIE);
}

/**
 * First statement of every page under (app). The app shell checks access too,
 * but Next renders a page segment independently of its layout (and serializes
 * its data into the response), so a layout-only check hides a page without
 * withholding it. Signed out → /login; a password to change first → /account;
 * outside the role's screens → /no-access. Also the first statement of every
 * printed document narrower than every signed-in role (canAccess decides, as
 * for a screen): the bill, which only BILL_PRINT_ROLES print (D-10); the
 * consent, valuables and report delivery forms (OD-14, B5); and, since stage
 * 2 (hospital feedback round 1, 1.3), the prescription, discharge summary,
 * lab and imaging reports, which CLINICAL_PRINT_ROLES print (not billing);
 * and the payslip (step 5f), which only the administrator and a login holding
 * Payroll print (MODULE_PRINTS).
 */
export async function requirePageAccess(): Promise<AppUser> {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  // Set by the proxy (src/proxy.ts) on every page request; missing means refuse, not allow.
  const path = (await headers()).get("x-pathname");
  // A password someone else chose is replaced before any other screen opens.
  if (signedIn.passwordChangeRequired && path !== "/account") redirect("/account");
  // An administration module's screen or printed document (step 5) opens for
  // a login holding the module: read only for such a path, so no other page
  // pays for the query.
  const modules = path && (moduleOfPath(path) || moduleOfPrintPath(path)) ? await modulesOf(signedIn.user) : [];
  if (!path || !canAccess(signedIn.user.role, path, modules)) {
    // A security event (GAP-090), at most one per login and screen a minute.
    const { id, name, role } = signedIn.user;
    await recordPageRefused(id, name, role, path);
    redirect("/no-access");
  }
  return signedIn.user;
}

/** The print layout's sign-in check. Each printed document also starts with requirePageAccess(), which decides who prints it. */
export async function requireSignedIn(): Promise<AppUser> {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  if (signedIn.passwordChangeRequired) redirect("/account");
  return signedIn.user;
}

/**
 * Demo mode: one-click profiles and the role switcher, as Masters > Security
 * sets it. A missing profile row (a database that is not set up) fails closed:
 * no one-click sign-in (HMIS-088). One-click sign-in offers every active login,
 * the administrator included (owner decision, 14 Oct 2026), and only while demo
 * mode is on.
 */
export async function isDemoMode(): Promise<boolean> {
  const row = await db.select({ demoMode: hospitalProfile.demoMode }).from(hospitalProfile).then(first);
  return row?.demoMode ?? false;
}

/**
 * Gate for server actions. Signed out → the login page. A password to change
 * first → My Account. Signed in without one of `roles` → back where they came
 * from with an error toast, and a security event naming the login, its role
 * and the action (GAP-090; at most one per login and action a minute).
 * Returns the user when allowed.
 *
 * The administrator passes, except for an action in ADMIN_REFUSED (owner
 * decision D-09: clinical records are authored by clinical roles only, and a
 * final bill is corrected by billing only). Those actions name themselves,
 * `await authorize(["doctor"], "addPrescription")`, and the administrator is
 * refused them exactly as any other role outside `roles` is: before anything
 * is read or written. The name also names the action in the refusal's event
 * when the form was sent without its script.
 */
export async function authorize(roles: Role[] = [], action?: ActionName): Promise<AppUser> {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  if (signedIn.passwordChangeRequired) {
    await flash("Choose a new password before you continue.", "warning");
    redirect("/account");
  }
  const user = signedIn.user;
  const refused =
    roles.length > 0 &&
    (user.role === "admin" ? !!action && ADMIN_REFUSED.has(action) : !roles.includes(user.role as Role));
  if (refused) {
    await recordActionRefused(user, roles, action ?? null);
    await flash("Your role does not allow that action.", "error");
    const back = (await headers()).get("referer");
    let path = landingFor(user.role);
    if (back) {
      try {
        path = new URL(back).pathname + new URL(back).search;
      } catch {}
    }
    redirect(path);
  }
  return user;
}
