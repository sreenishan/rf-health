"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { appUser, db, first, session, signInFailure } from "@/lib/db";
import {
  endSession,
  getCurrentUser,
  isDemoMode,
  landingFor,
  oneClickAllowed,
  SESSION_COOKIE,
  startSession,
} from "@/lib/auth";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/passwords";
import { flash } from "@/lib/flash";

/**
 * Demo-mode one-click sign-in (login page profiles and the header role
 * switcher). Refused outright when demo mode is off, whatever the page shows.
 */
export async function loginAs(userId: number, _to?: string) {
  if (!(await isDemoMode())) {
    await flash("One-click sign-in is switched off. Sign in with your username and password.", "warning");
    redirect("/login");
  }
  const user = await db.select().from(appUser).where(eq(appUser.id, userId)).then(first);
  if (!user) redirect("/login");
  if (!user.active) {
    await flash("This account is disabled. Ask the administrator to enable it.", "error");
    redirect("/login");
  }
  if (!oneClickAllowed(user.role)) {
    await flash("On the live site the administrator signs in with a username and password.", "warning");
    redirect("/login");
  }
  await endSession();
  await startSession(user.id);
  revalidatePath("/", "layout");
  redirect(landingFor(user.role));
}

/**
 * Username and password. A failure never says which of the two was wrong, and
 * the password is never echoed back into the URL.
 */
export async function signIn(formData: FormData) {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const now = new Date();

  // Password guessing: after a few failures a username is refused for a while,
  // whether or not the next password would have been right. Checked before any
  // password work, and with the same message for real and unknown usernames.
  if (username && (await recentFailures(username, now)) >= MAX_FAILURES) {
    await flash("Too many unsuccessful sign-ins for this username. Wait 15 minutes, then try again.", "error");
    redirect(`/login?u=${encodeURIComponent(username)}`);
  }

  const user = username ? (await db.select().from(appUser).where(eq(appUser.username, username)).then(first)) : undefined;
  // An unknown username still pays for one scrypt (verifyPassword compares a
  // dummy hash), so response time does not reveal which usernames exist.
  const ok = await verifyPassword(password, user?.passwordHash);
  // A disabled account fails exactly like a wrong password (same message, same
  // timing, counts towards throttling), so it cannot be probed for.
  if (!user || !ok || !user.active) {
    if (username) await recordFailure(username, now);
    redirect(`/login?error=invalid&u=${encodeURIComponent(username)}`);
  }

  await clearFailures(username);
  await endSession();
  await startSession(user.id);
  revalidatePath("/", "layout");
  redirect(landingFor(user.role));
}

export async function logout() {
  await endSession();
  revalidatePath("/", "layout");
  redirect("/login");
}

/** Change your own password: the current one, then the new one twice. */
export async function changePassword(formData: FormData) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!(await verifyPassword(current, user.passwordHash))) {
    await flash("Your current password is not correct.", "error");
    redirect("/account");
  }
  const problem = passwordProblem(next);
  if (problem) {
    await flash(`New password not accepted. ${problem}`, "error");
    redirect("/account");
  }
  if (next !== confirm) {
    await flash("The new password and its confirmation do not match.", "error");
    redirect("/account");
  }

  await db.update(appUser).set({ passwordHash: await hashPassword(next) }).where(eq(appUser.id, user.id));
  // Anywhere else this account is signed in (another device, a session someone
  // else picked up) ends now; this browser stays signed in.
  const thisSession = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  await db.delete(session).where(and(eq(session.userId, user.id), ne(session.id, thisSession)));
  await flash("Password changed. Any other signed-in sessions for this account were signed out.");
  redirect("/account");
}

/* ── Sign-in throttling ─────────────────────────────────────────────────── */

const MAX_FAILURES = 5;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

/*
 * Each helper fails open: if the sign_in_failure table is not there yet (a
 * deployment that reached production before `db:migrate:prod`), sign-in keeps
 * working without throttling rather than breaking for everyone.
 */
async function recentFailures(username: string, now: Date): Promise<number> {
  try {
    const row = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(signInFailure)
        .where(and(eq(signInFailure.username, username), gt(signInFailure.at, new Date(now.getTime() - FAILURE_WINDOW_MS))))
        .then(first);
    return row?.n ?? 0;
  } catch {
    return 0;
  }
}

async function recordFailure(username: string, now: Date) {
  try {
    await db.insert(signInFailure).values({ username, at: now });
  } catch {}
}

async function clearFailures(username: string) {
  try {
    await db.delete(signInFailure).where(eq(signInFailure.username, username));
  } catch {}
}
