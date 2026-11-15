"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq, ne } from "drizzle-orm";
import { appUser, db, first, session } from "@/lib/db";
import { endSession, getSignedIn, isDemoMode, landingFor, SESSION_COOKIE, startSession } from "@/lib/auth";
import { hashPassword, passwordProblem, verifyPassword } from "@/lib/passwords";
import { flash } from "@/lib/flash";
import { secureCookies } from "@/lib/deployment";
import { recordSecurityEvent, requestSource } from "@/lib/security-log";
import { beginPasswordAttempt, clearFailures } from "@/lib/sign-in-throttle";
import { throttleKey } from "@/lib/sign-in-lock";
import { refuseOnPublicDemo } from "@/lib/public-demo";

/**
 * The username last typed on the sign-in form, so a refused sign-in comes back
 * with it filled in. A short-lived http-only cookie on /login, never the URL
 * (HMIS-150): URLs end up in history, logs and screenshots.
 */
const LAST_USERNAME_COOKIE = "hms_last_username";

/**
 * Demo-mode one-click sign-in (login page profiles and the header role
 * switcher), for every active login including the administrator. Refused
 * outright when demo mode is off, whatever the page shows; what the signed-in
 * role may then open or do is still enforced by requirePageAccess/authorize.
 *
 * Every one-click sign-in and every switch is a security event (HMIS-019). A
 * one-click sign-in names nobody as the actor: no password was given, so who
 * clicked is not known. A switch names the login that was signed in.
 */
export async function loginAs(userId: number, _to?: string) {
  const source = await requestSource();
  const user = await db.select().from(appUser).where(eq(appUser.id, userId)).then(first);
  const refuseDemoOff = async (): Promise<never> => {
    if (user) {
      await recordSecurityEvent(db, {
        action: "sign_in.refused",
        actorId: null,
        targetUserId: user.id,
        summary: `One-click sign-in as ${user.name} refused: demo mode is off`,
        source,
      });
    }
    await flash("One-click sign-in is switched off. Sign in with your username and password.", "warning");
    redirect("/login");
  };
  if (!(await isDemoMode())) await refuseDemoOff();
  if (!user) redirect("/login");
  if (!user.active) {
    await recordSecurityEvent(db, {
      action: "sign_in.refused",
      actorId: null,
      targetUserId: user.id,
      summary: `One-click sign-in as ${user.name} refused: the login is disabled`,
      source,
    });
    await flash("This account is disabled. Ask the administrator to enable it.", "error");
    redirect("/login");
  }
  const previous = await getSignedIn();
  await endSession();
  // Demo mode is checked again as the session starts, under the lock that
  // switching it off takes: a click sent at that moment starts no session (GAP-088).
  const started = await startSession(
    user.id,
    "one_click",
    previous
      ? {
          action: "sign_in.switch",
          actorId: previous.user.id,
          targetUserId: user.id,
          summary: `Switched from ${previous.user.name} to ${user.name} (one-click, demo mode)`,
          source,
        }
      : {
          action: "sign_in.one_click",
          actorId: null,
          targetUserId: user.id,
          summary: `One-click sign-in as ${user.name} (demo mode, no password)`,
          source,
        },
    { onlyInDemoMode: true }
  );
  if (!started) {
    revalidatePath("/", "layout");
    await refuseDemoOff();
  }
  revalidatePath("/", "layout");
  redirect(landingFor(user.role));
}

/**
 * Username and password. A failure never says which of the two was wrong, and
 * neither the password nor the username is put in the URL.
 *
 * Every attempt is a security event: a successful one names the login, a
 * refused one says why (for the administrator only). A refused username that
 * matches no login is recorded without the text typed, since people sometimes
 * type a password into the username box.
 *
 * A password someone else chose (seeded, or set by an administrator) signs in
 * to My Account only, until the user chooses their own (HMIS-018, 150).
 */
export async function signIn(formData: FormData) {
  const username = String(formData.get("username") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const now = new Date();
  const source = await requestSource();
  const jar = await cookies();
  const rememberUsername = () => {
    if (username) {
      jar.set(LAST_USERNAME_COOKIE, username.slice(0, 64), {
        path: "/login",
        maxAge: 300,
        httpOnly: true,
        sameSite: "lax",
        secure: secureCookies(),
      });
    }
  };

  // Password guessing: after a few failures a username is refused for a while,
  // whether or not the next password would have been right. Checked before any
  // password work, and with the same message for real and unknown usernames.
  // The attempt is counted in the same step as the check, under a lock on the
  // username, so attempts sent at the same moment are counted one by one and
  // no more than the limit reach the password check (GAP-091). An attempt
  // that could not be counted is refused unchecked: never a free guess.
  const attempt = username ? await beginPasswordAttempt(username, now) : "allowed";
  if (attempt === "unavailable") {
    rememberUsername();
    await flash("Sign-in is not available just now. Wait a minute, then try again.", "error");
    redirect("/login");
  }
  if (attempt === "locked") {
    const known = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(eq(appUser.username, username)).then(first);
    await recordSecurityEvent(db, {
      action: "sign_in.refused",
      actorId: null,
      targetUserId: known?.id ?? null,
      summary: known
        ? `Sign-in refused for ${known.name} (${username}): too many unsuccessful attempts`
        : "Sign-in refused for a username that matches no login: too many unsuccessful attempts",
      source,
    });
    rememberUsername();
    await flash("Too many unsuccessful sign-ins for this username. Wait 15 minutes, then try again.", "error");
    redirect("/login");
  }

  const user = username ? (await db.select().from(appUser).where(eq(appUser.username, username)).then(first)) : undefined;
  // An unknown username still pays for one scrypt (verifyPassword compares a
  // dummy hash), so response time does not reveal which usernames exist.
  const ok = await verifyPassword(password, user?.passwordHash);
  // A disabled account fails exactly like a wrong password (same message, same
  // timing, counts towards throttling), so it cannot be probed for. The
  // attempt was counted as a failure before the check; it stays counted.
  if (!user || !ok || !user.active) {
    const why = !user
      ? null
      : !user.active
        ? "the login is disabled"
        : !user.passwordHash
          ? "the login has no password set"
          : "wrong password";
    await recordSecurityEvent(db, {
      action: "sign_in.refused",
      actorId: null,
      targetUserId: user?.id ?? null,
      summary: user && why ? `Sign-in refused for ${user.name} (${username}): ${why}` : "Sign-in refused: the username matches no login",
      source,
    });
    rememberUsername();
    redirect("/login?error=invalid");
  }

  await clearFailures(username);
  jar.delete({ name: LAST_USERNAME_COOKIE, path: "/login" });
  await endSession();
  await startSession(user.id, "password", {
    action: "sign_in.password",
    actorId: user.id,
    targetUserId: user.id,
    summary: user.mustChangePassword
      ? `${user.name} signed in with a password set for them; a new password is required`
      : `${user.name} signed in with a password`,
    source,
  });
  revalidatePath("/", "layout");
  if (user.mustChangePassword) {
    await flash("Your password was set for you. Choose your own password to continue.", "warning");
    redirect("/account");
  }
  redirect(landingFor(user.role));
}

/**
 * The session row and the sign-out event go in one transaction (HMIS-019): the
 * log never shows a sign-out for a session that is still valid.
 */
export async function logout() {
  const signedIn = await getSignedIn();
  const jar = await cookies();
  const sessionId = jar.get(SESSION_COOKIE)?.value;
  if (signedIn && sessionId) {
    const source = await requestSource();
    await db.transaction(async (tx) => {
      await tx.delete(session).where(eq(session.id, sessionId));
      await recordSecurityEvent(tx, {
        action: "sign_out",
        actorId: signedIn.user.id,
        targetUserId: signedIn.user.id,
        summary: `${signedIn.user.name} signed out`,
        source,
      });
    });
    jar.delete(SESSION_COOKIE);
  } else {
    await endSession();
  }
  revalidatePath("/", "layout");
  redirect("/login");
}

/**
 * Change your own password: the current one, then the new one twice. The only
 * thing a session with a password someone else chose may do; once changed,
 * the rest of the application opens.
 *
 * The current password is a guess like a sign-in (GAP-091): each check counts
 * towards the same lock as sign-in for this username (a session left open
 * cannot be used to try passwords without limit), every wrong one and every
 * refusal while locked is a security event, and the right one clears the count.
 */
export async function changePassword(formData: FormData) {
  const signedIn = await getSignedIn();
  if (!signedIn) redirect("/login");
  const { user, passwordChangeRequired } = signedIn;
  // Locked on the public demo (@/lib/public-demo), before the current password is checked or counted.
  await refuseOnPublicDemo(user, "changePassword", "/account");
  const current = String(formData.get("current") ?? "");
  const next = String(formData.get("next") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  const key = throttleKey(user);
  const who = user.username ? `${user.name} (${user.username})` : user.name;
  const attempt = await beginPasswordAttempt(key);
  if (attempt === "unavailable") {
    // Not counted, so not checked: never a free guess (GAP-091).
    await flash("Your current password could not be checked just now. Nothing was changed; wait a minute, then try again.", "error");
    redirect("/account");
  }
  if (attempt === "locked") {
    await recordSecurityEvent(db, {
      action: "password.change_refused",
      actorId: user.id,
      targetUserId: user.id,
      summary: `Password change refused for ${who}: too many unsuccessful attempts`,
      source: await requestSource(),
    });
    await flash("Too many unsuccessful attempts at the current password. Wait 15 minutes, then try again.", "error");
    redirect("/account");
  }
  if (!(await verifyPassword(current, user.passwordHash))) {
    await recordSecurityEvent(db, {
      action: "password.change_refused",
      actorId: user.id,
      targetUserId: user.id,
      summary: `Password change refused for ${who}: the current password was not correct`,
      source: await requestSource(),
    });
    await flash("Your current password is not correct.", "error");
    redirect("/account");
  }
  await clearFailures(key);
  const problem = passwordProblem(next, { username: user.username, name: user.name });
  if (problem) {
    await flash(`New password not accepted. ${problem}`, "error");
    redirect("/account");
  }
  if (await verifyPassword(next, user.passwordHash)) {
    await flash("New password not accepted. Choose a password different from your current one.", "error");
    redirect("/account");
  }
  if (next !== confirm) {
    await flash("The new password and its confirmation do not match.", "error");
    redirect("/account");
  }

  const source = await requestSource();
  const passwordHash = await hashPassword(next);
  await db.transaction(async (tx) => {
    await tx.update(appUser).set({ passwordHash, mustChangePassword: false }).where(eq(appUser.id, user.id));
    await recordSecurityEvent(tx, {
      action: "password.changed",
      actorId: user.id,
      targetUserId: user.id,
      summary: user.mustChangePassword
        ? `${user.name} chose their own password, replacing one that was set for them`
        : `${user.name} changed their password`,
      changes: [{ field: "Password", from: null, to: "Changed by the user" }],
      source,
    });
  });
  // Anywhere else this account is signed in (another device, a session someone
  // else picked up) ends now; this browser stays signed in.
  const thisSession = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  await db.delete(session).where(and(eq(session.userId, user.id), ne(session.id, thisSession)));
  if (passwordChangeRequired) {
    await flash("Password changed. You can now use RF Health.");
    redirect(landingFor(user.role));
  }
  await flash("Password changed. Any other signed-in sessions for this account were signed out.");
  redirect("/account");
}

