import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { ensurePassword, signInAsAdmin, signInWithPassword } from "./support/passwords";
import { saveSignInMode } from "./support/sign-in-mode";

/**
 * Switching demo mode off ends every one-click session (GAP-088), the
 * administrator's own included, in the same transaction as the setting, and
 * the demo-mode security event says how many. A session started with a
 * password is untouched.
 *
 * WRITES DATA (run on a disposable copy): demo mode off and on again; the
 * administrator's and the front desk's passwords are set (support/passwords).
 */

async function saveMode(page: Page, mode: "Demo mode" | "Passwords required"): Promise<void> {
  await page.goto("/masters/security");
  // D-43: switching demo mode on asks once, inline; saveSignInMode presses Confirm then.
  await saveSignInMode(page, mode);
}

test("switching demo mode off signs out every one-click session, the administrator's own included, and says so", async ({ browser }) => {
  const adminPassword = await ensurePassword(browser, "admin");
  const deskPassword = await ensurePassword(browser, "sujatha");

  // A nurse signed in with one click, and the front desk with a password.
  const nurse = await (await browser.newContext()).newPage();
  await signInAs(nurse, "nurse");
  const desk = await (await browser.newContext()).newPage();
  await signInWithPassword(desk, "sujatha", deskPassword);
  await desk.waitForURL(/\/opd$/);

  // The administrator, signed in with one click, switches demo mode off.
  const admin = await (await browser.newContext()).newPage();
  await signInAsAdmin(admin);
  await saveMode(admin, "Passwords required");
  try {
    // Their own session ended with the rest: back at sign-in, told why.
    await admin.waitForURL(/\/login/);
    await expect(admin.getByText(/Demo mode is off: passwords are required to sign in\. Every one-click session was signed out, yours included\./)).toBeVisible();

    // The nurse's one-click session no longer opens anything.
    await nurse.goto("/nurse");
    await nurse.waitForURL(/\/login/);
    // The front desk's password session goes on.
    await desk.goto("/opd");
    await expect(desk).toHaveURL(/\/opd$/);
    await expect(desk.getByRole("heading", { level: 1 }).first()).toBeVisible();

    // The event says how many one-click sessions ended.
    await signInWithPassword(admin, "admin", adminPassword);
    await admin.waitForURL(/\/dashboard/);
    await admin.goto("/audit?view=security&type=settings");
    const newest = admin.locator('tr[data-security-event="security.demo_mode"]').first();
    await expect(newest).toContainText("Switched demo mode off");
    await expect(newest).toContainText(/\d+ one-click sessions? (was|were) signed out, including the administrator's own/);
    await expect(newest).toContainText("One-click sessions ended");
  } finally {
    // Back to demo mode, from a password session.
    await admin.goto("/masters/security");
    if (new URL(admin.url()).pathname === "/login") {
      await signInWithPassword(admin, "admin", adminPassword);
      await admin.waitForURL(/\/dashboard/);
    }
    await saveMode(admin, "Demo mode");
    await expect(admin.getByText("Demo mode is on")).toBeVisible();
  }
});
