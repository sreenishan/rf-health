import { randomBytes } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { pickProfile } from "./ui";

/**
 * Passwords for the specs that sign in with one. No password is written in the
 * repository (HMIS-018): the specs use HMS_TEST_PASSWORD from the test run's
 * environment, or a random one per run, and ensurePassword() makes a login
 * answer to it, through the screens, the way an administrator and the user
 * would:
 *
 *   1. try the password; a login already on it lands on its workspace;
 *   2. otherwise the administrator (one-click, demo mode) sets a temporary
 *      password for the login in Masters, Users & Roles;
 *   3. the user signs in with it, is held on My Account (a password someone
 *      else chose must be replaced, HMIS-150), and chooses the test password.
 *
 * The administrator's own login ("admin") is set directly: a password an
 * administrator sets on their own login is theirs, not one to change.
 *
 * So a fresh database, one seeded with HMS_SEED_PASSWORD, and an older copy all
 * work. It changes the login's password on the database under test: run it on
 * a disposable copy or the dev database, never production. It refuses to run
 * unless the server under test is on this computer (localhost, 127.0.0.1 or
 * ::1), or HMS_TEST_ALLOW_PASSWORD_WRITES=1 says another server is disposable.
 * Choose an HMS_TEST_PASSWORD that meets the password rule and contains no
 * username. HMS_TEST_PASSWORD and HMS_URL are read from the shell that runs
 * Playwright, not from .env.local.
 */

export const TEST_PASSWORD = process.env.HMS_TEST_PASSWORD || `Ward-${randomBytes(6).toString("hex")}-7k`;

/** Logins already confirmed on TEST_PASSWORD in this worker. */
const ready = new Set<string>();

/** The administrator's username (seeded as "admin" whatever the name). */
const ADMIN = "admin";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Setting passwords changes real logins on whatever server the run points at.
 * Refused unless that server is on this computer, or the run says another one
 * is disposable (HMS_TEST_ALLOW_PASSWORD_WRITES=1).
 */
export function assertPasswordWritesAllowed(baseURL = test.info().project.use.baseURL): void {
  if (process.env.HMS_TEST_ALLOW_PASSWORD_WRITES === "1") return;
  let host = "";
  try {
    host = new URL(baseURL ?? "").hostname;
  } catch {}
  if (!LOCAL_HOSTS.has(host)) {
    throw new Error(
      `Refusing to set login passwords on ${baseURL ?? "an unknown server"}: the password specs only write to a server on this computer. ` +
        "Set HMS_TEST_ALLOW_PASSWORD_WRITES=1 only if that server holds a disposable copy."
    );
  }
}

/** Fill and send the sign-in form (it is folded away under demo mode). */
export async function signInWithPassword(page: Page, username: string, password: string): Promise<void> {
  await page.goto("/login");
  const summary = page.getByText("Sign in with a username and password");
  if (await summary.isVisible()) await summary.click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
}

/** Where a password sign-in landed: the workspace, My Account (change required), or refused. */
export async function tryPassword(page: Page, username: string, password: string): Promise<"workspace" | "change" | "refused"> {
  await signInWithPassword(page, username, password);
  await page.waitForURL((url) => url.pathname !== "/login" || url.search.includes("error="));
  const url = new URL(page.url());
  if (url.pathname === "/login") return "refused";
  if (url.pathname === "/account" && (await page.locator("[data-password-change-required]").count()) > 0) return "change";
  return "workspace";
}

/** Sign in with the administrator's one-click card (demo mode). */
export async function signInAsAdmin(page: Page): Promise<void> {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL(/\/dashboard/);
}

/** As the administrator: set a new password for a login in Masters, Users & Roles. */
export async function adminSetsPassword(page: Page, username: string, password: string): Promise<void> {
  assertPasswordWritesAllowed();
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  await page.locator(`tr[data-username="${username}"]`).getByRole("link", { name: /^Edit / }).click();
  await page.waitForURL(/\/masters\/users\?edit=\d+(?:#edit-form)?$/);
  // The edit form replaces the add form (keyed by the user): wait for it.
  const save = page.getByRole("button", { name: "Save Changes" });
  await expect(save).toBeVisible();
  await page.locator('form input[name="password"]').fill(password);
  await save.click();
  await expect(page.getByText(/^User saved\./)).toBeVisible();
}

/** On My Account: replace the current password with a new one. */
export async function changeOwnPassword(page: Page, current: string, next: string): Promise<void> {
  if (new URL(page.url()).pathname !== "/account") await page.goto("/account");
  const submit = page.getByRole("button", { name: "Change Password" });
  // A submission still in flight resets this form when it settles: wait for it first.
  await expect(submit).toBeEnabled();
  await page.locator('input[name="current"]').fill(current);
  await page.locator('input[name="next"]').fill(next);
  await page.locator('input[name="confirm"]').fill(next);
  await submit.click();
}

/** A password that meets the rule, for one-off use in a spec. */
export function freshPassword(tag = "Temp"): string {
  return `${tag}-${randomBytes(6).toString("hex")}-4q`;
}

/**
 * Make `username` sign in with TEST_PASSWORD (see above) and return it. Uses
 * its own browser context, so the caller's sessions are untouched. That
 * context runs JavaScript at the laptop size whatever the calling describe
 * uses (Playwright gives every new context the test's `use` options): the
 * screens it drives need both.
 */
export async function ensurePassword(browser: Browser, username: string): Promise<string> {
  if (ready.has(username)) return TEST_PASSWORD;
  assertPasswordWritesAllowed();
  const context = await browser.newContext({ javaScriptEnabled: true, viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    if (username === ADMIN) {
      if ((await tryPassword(page, username, TEST_PASSWORD)) !== "workspace") {
        await adminSetsPassword(page, username, TEST_PASSWORD);
        expect(await tryPassword(page, username, TEST_PASSWORD), "the administrator's own password opens the workspace").toBe(
          "workspace"
        );
      }
    } else if ((await tryPassword(page, username, TEST_PASSWORD)) !== "workspace") {
      const temporary = freshPassword();
      await adminSetsPassword(page, username, temporary);
      expect(await tryPassword(page, username, temporary), `${username}: a password set by the administrator opens My Account first`).toBe(
        "change"
      );
      await changeOwnPassword(page, temporary, TEST_PASSWORD);
      await page.waitForURL((url) => url.pathname !== "/account" && url.pathname !== "/login");
    }
    ready.add(username);
    return TEST_PASSWORD;
  } finally {
    await context.close();
  }
}
