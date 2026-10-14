import { expect, test, type Page } from "@playwright/test";
import { signInAsAdmin } from "./support/passwords";

/**
 * Explicit environment safeguards (P0-11: HMIS-088, HMIS-158), as the running
 * server shows them. The rules themselves are unit tested across every
 * combination of flags in deployment-flags.spec.ts.
 *
 * Meant for a server started WITHOUT HMS_ALLOW_RESET and WITHOUT
 * HMS_INSECURE_COOKIES (the defaults). The server's own Security page says
 * which it runs with, and a check whose flag is on there is skipped rather
 * than failed. Read-only.
 */

/** The value of one "Rules in Force" line on Masters > Security. */
async function rule(page: Page, label: string): Promise<string> {
  await page.goto("/masters/security");
  return (await page.locator("li").filter({ hasText: label }).first().innerText()).replace(label, "").trim();
}

test("Reset Demo is neither offered nor promised unless the deployment allows it", async ({ page, browser }) => {
  await signInAsAdmin(page);
  test.skip((await rule(page, "Reset Demo")) !== "Switched off on this deployment", "this server runs with HMS_ALLOW_RESET=1");

  await page.goto("/dashboard");
  await expect(page.locator("[data-app-header]")).toBeVisible();
  await expect(page.getByRole("button", { name: "Reset Demo" })).toHaveCount(0);

  const other = await (await browser.newContext()).newPage();
  await other.goto("/login");
  const adminCard = other.getByRole("button", { name: /, Administrator$/ });
  await expect(adminCard).toBeVisible();
  await expect(other.locator("main")).not.toContainText(/demo reset/i);
});

test("the session cookie is Secure and http-only, and http://localhost sign-in still works", async ({ page, context }) => {
  await signInAsAdmin(page);
  test.skip(!(await rule(page, "Session cookie")).startsWith("Secure"), "this server runs with HMS_INSECURE_COOKIES=1");
  const cookie = (await context.cookies()).find((c) => c.name === "hms_session");
  expect(cookie, "the session cookie").toBeTruthy();
  expect(cookie?.secure).toBe(true);
  expect(cookie?.httpOnly).toBe(true);
  // Still signed in on the next request: the browser sends the Secure cookie back.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("the not-set-up page steps aside once the database is set up", async ({ page }) => {
  await page.goto("/not-initialised");
  await page.waitForURL(/\/login/);
});
