import { randomBytes } from "node:crypto";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt } from "drizzle-orm";
import { db, appUser, hospitalProfile, session, type AppUser, first } from "@/lib/db";
import { flash } from "@/lib/flash";
import { NAV_BY_ROLE, canAccess, landingFor, type Role } from "@/lib/access";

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
 */

export const SESSION_COOKIE = "hms_session";
const SESSION_HOURS = 12;

/**
 * The signed-in user. Memoised per request (React `cache`): the shell, the
 * page guard and the page itself all ask, and should cost one query, not three.
 * Server actions run outside a render, where `cache` simply does not memoise.
 */
export const getCurrentUser = cache(async (): Promise<AppUser | null> => {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const row = await db
      .select({ user: appUser })
      .from(session)
      .innerJoin(appUser, eq(appUser.id, session.userId))
      // A disabled account's sessions stop working on the next request.
      .where(and(eq(session.id, id), gt(session.expiresAt, new Date()), eq(appUser.active, true))).then(first);
  return row?.user ?? null;
});

/** Start a session for this user (server actions only: it sets a cookie). */
export async function startSession(userId: number): Promise<void> {
  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  await db.insert(session).values({ id, userId, createdAt: now, expiresAt });
  (await cookies()).set(SESSION_COOKIE, id, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    expires: expiresAt,
    // Served over plain http on the demo laptop. Every Vercel deployment is
    // https, so there it is always Secure, whether or not the variable is set.
    secure: process.env.HMS_SECURE_COOKIES === "1" || !!process.env.VERCEL,
  });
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
 * withholding it. Signed out → /login; outside the role's screens → /no-access.
 */
export async function requirePageAccess(): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Set by middleware on every page request; missing means refuse, not allow.
  const path = (await headers()).get("x-pathname");
  if (!path || !canAccess(user.role, path)) redirect("/no-access");
  return user;
}

/** First statement of every printable document: any signed-in user may print. */
export async function requireSignedIn(): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/** Demo mode: one-click profiles and the role switcher. On unless switched off. */
export async function isDemoMode(): Promise<boolean> {
  const row = await db.select({ demoMode: hospitalProfile.demoMode }).from(hospitalProfile).then(first);
  // A missing profile row means "unknown": open on a laptop, closed on the live site.
  return row?.demoMode ?? !isLiveSite();
}

/**
 * The public production deployment. Demo mode stays available there for
 * presentations, but the riskiest conveniences are refused: one-click sign-in
 * as the administrator, and Reset Demo (see resetAllowed in db/bootstrap).
 */
export function isLiveSite(): boolean {
  return process.env.VERCEL_ENV === "production";
}

/** May one-click sign-in (login profiles, header role switcher) open this role? */
export function oneClickAllowed(role: string): boolean {
  return !(isLiveSite() && role === "admin");
}

/**
 * Gate for server actions. Signed out → the login page. Signed in without one
 * of `roles` (the administrator always passes) → back where they came from
 * with an error toast. Returns the user when allowed.
 */
export async function authorize(roles: Role[] = []): Promise<AppUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (roles.length > 0 && user.role !== "admin" && !roles.includes(user.role as Role)) {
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
