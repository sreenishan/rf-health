"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { appUser, db, first } from "@/lib/db";
import { endSession, getCurrentUser, isDemoMode, landingFor, oneClickAllowed, startSession } from "@/lib/auth";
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
  const user = username ? (await db.select().from(appUser).where(eq(appUser.username, username)).then(first)) : undefined;

  if (!user || !verifyPassword(password, user.passwordHash)) {
    redirect(`/login?error=invalid&u=${encodeURIComponent(username)}`);
  }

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

  if (!verifyPassword(current, user.passwordHash)) {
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

  await db.update(appUser).set({ passwordHash: hashPassword(next) }).where(eq(appUser.id, user.id));
  await flash("Password changed.");
  redirect("/account");
}
