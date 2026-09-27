import { randomBytes } from "node:crypto";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, gt } from "drizzle-orm";
import { db, appUser, hospitalProfile, session, type AppUser } from "@/lib/db";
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

export async function getCurrentUser(): Promise<AppUser | null> {
  const id = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!id) return null;
  const row = db
    .select({ user: appUser })
    .from(session)
    .innerJoin(appUser, eq(appUser.id, session.userId))
    .where(and(eq(session.id, id), gt(session.expiresAt, new Date())))
    .get();
  return row?.user ?? null;
}

/** Start a session for this user (server actions only: it sets a cookie). */
export async function startSession(userId: number): Promise<void> {
  const id = randomBytes(32).toString("base64url");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_HOURS * 3_600_000);
  db.insert(session).values({ id, userId, createdAt: now, expiresAt }).run();
  (await cookies()).set(SESSION_COOKIE, id, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    expires: expiresAt,
    // Served over plain http on the demo laptop; set this when deployed on https.
    secure: process.env.HMS_SECURE_COOKIES === "1",
  });
}

export async function endSession(): Promise<void> {
  const jar = await cookies();
  const id = jar.get(SESSION_COOKIE)?.value;
  if (id) db.delete(session).where(eq(session.id, id)).run();
  jar.delete(SESSION_COOKIE);
}

/** Demo mode: one-click profiles and the role switcher. On unless switched off. */
export function isDemoMode(): boolean {
  const row = db.select({ demoMode: hospitalProfile.demoMode }).from(hospitalProfile).get();
  return row?.demoMode ?? true;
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
