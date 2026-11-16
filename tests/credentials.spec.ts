import { expect, test, type Page } from "@playwright/test";
import { pickProfile } from "./support/ui";
import { RUN } from "./support/journey";
import {
  adminSetsPassword,
  changeOwnPassword,
  freshPassword,
  signInAsAdmin,
  signInWithPassword,
  tryPassword,
} from "./support/passwords";

/**
 * Credentials hygiene (P0-9: HMIS-018, HMIS-150).
 *
 * - A password someone else chose (set by the administrator on a new login or
 *   a reset, or seeded) signs in to My Account only, with a notice; every other
 *   screen, print and API is closed until the user chooses their own.
 * - One-click sign-in (demo mode) uses no password and is not held there.
 * - The password rule refuses common passwords, the username, and the current
 *   password as the new one.
 *
 * WRITES DATA (run on a disposable copy): sets a new password on the Medical
 * Records login (Priya Menon) each run, and adds one login per run, which it
 * disables at the end.
 */

test.describe.configure({ mode: "serial" });

const MRD = "priya";

/**
 * An API call made by the page itself, so it carries the browser's own cookies.
 * (Playwright's page.request leaves Secure cookies out on any http address but
 * localhost, so on http://127.0.0.1 it would ask signed out and prove nothing.)
 */
async function apiStatus(page: Page, path: string): Promise<number> {
  return page.evaluate((p) => fetch(p, { cache: "no-store" }).then((r) => r.status), path);
}

async function expectHeldOnAccount(page: Page) {
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.locator("[data-password-change-required]")).toBeVisible();
}

/**
 * A refusal shown as an error toast, then dismissed. An error toast stays
 * until its Dismiss button is pressed and takes the pointer (UI-10); on My
 * Account two refusals stacked rise over Change Password, which the next
 * attempt presses, so each is dismissed first, as a person would.
 */
async function dismissRefusal(page: Page, text: RegExp) {
  const refusal = page.getByRole("alert").filter({ hasText: text });
  await expect(refusal).toBeVisible();
  await refusal.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(refusal).toHaveCount(0);
}

test("a password reset by the administrator must be changed at the next sign-in; nothing else opens until then", async ({
  page,
  browser,
}) => {
  const temporary = freshPassword("Reset");
  await adminSetsPassword(page, MRD, temporary);
  await expect(page.locator(`tr[data-username="${MRD}"] [data-must-change-password]`)).toBeVisible();

  const user = await (await browser.newContext()).newPage();
  expect(await tryPassword(user, MRD, temporary)).toBe("change");
  await expectHeldOnAccount(user);

  // Every other screen, a print and the APIs are closed to this session.
  for (const path of ["/mrd", "/patients", "/patients/1", "/dashboard", "/print/bill/1", "/"]) {
    await user.goto(path);
    await expectHeldOnAccount(user);
  }
  const apis = ["/api/search?q=ra", "/api/patients/1/summary"];
  for (const api of apis) expect(await apiStatus(user, api), `${api} while held`).toBe(401);

  // One-click sign-in (demo mode) uses no password, so it is not held, and the
  // same calls from the same role answer: the 401s above were the hold. (The
  // patient search is the register roles' (D-10): medical records is refused
  // it by its role, 403, never held, 401.)
  const oneClick = await (await browser.newContext()).newPage();
  await oneClick.goto("/login");
  await pickProfile(oneClick, /, Medical Records$/);
  await oneClick.waitForURL(/\/mrd$/);
  for (const api of apis) expect(await apiStatus(oneClick, api), `${api} signed in`).toBe(api.startsWith("/api/search") ? 403 : 200);

  // The rule still applies to the new password.
  await changeOwnPassword(user, temporary, "Welcome@2026");
  await expect(user.getByText(/too common or too simple/)).toBeVisible();
  await expectHeldOnAccount(user);
  await dismissRefusal(user, /too common or too simple/);
  await changeOwnPassword(user, temporary, temporary);
  await expect(user.getByText(/different from your current one/)).toBeVisible();
  await expectHeldOnAccount(user);
  await dismissRefusal(user, /different from your current one/);
  await changeOwnPassword(user, temporary, `${temporary}x`.replace("Reset", "Priya"));
  // The refusal itself: the password hint under the form also says "the username or the person's name".
  await expect(user.getByText(/Do not use the username or the person's name/)).toBeVisible();
  await expectHeldOnAccount(user);
  await dismissRefusal(user, /Do not use the username or the person's name/);

  // Their own password: the workspace opens, and the next sign-in goes straight there.
  const own = freshPassword("Own");
  await changeOwnPassword(user, temporary, own);
  await user.waitForURL(/\/mrd$/);
  await expect(user.getByText("Password changed. You can now use RF Health.")).toBeVisible();
  expect(await tryPassword(user, MRD, own)).toBe("workspace");
  await expect(user).toHaveURL(/\/mrd$/);

  await page.goto("/masters/users");
  await expect(page.locator(`tr[data-username="${MRD}"] [data-must-change-password]`)).toHaveCount(0);
});

test("a new login must change the password the administrator gave it; common and name-based passwords are refused", async ({
  page,
  browser,
}) => {
  const username = `p9.${RUN}`;
  await signInAsAdmin(page);
  await page.goto("/masters/users");
  const form = page.locator("form").filter({ has: page.getByRole("button", { name: "Add User" }) });
  const add = async (password: string) => {
    await form.locator('input[name="name"]').fill(`Lakshmi Iyer ${RUN}`);
    await form.locator('input[name="username"]').fill(username);
    await form.locator('input[name="password"]').fill(password);
    await form.locator('select[name="role"]').selectOption("mrd");
    await form.getByRole("button", { name: "Add User" }).click();
  };

  await add("Hospital@2026");
  await expect(page.getByText(/Password not accepted\. This password is too common or too simple/)).toBeVisible();
  await add("Lakshmi-ward-77");
  await expect(page.getByText(/Password not accepted\. Do not use the username or the person's name/)).toBeVisible();
  // (Too short is stopped by the browser before it is sent: minlength 10.)
  await expect(form.locator('input[name="password"]')).toHaveAttribute("minlength", "10");
  await expect(page.locator(`tr[data-username="${username}"]`)).toHaveCount(0);

  const given = freshPassword("Given");
  await add(given);
  await expect(page.getByText(/^User saved\./)).toBeVisible();
  const row = page.locator(`tr[data-username="${username}"]`);
  await expect(row.locator("[data-must-change-password]")).toBeVisible();

  try {
    const user = await (await browser.newContext()).newPage();
    expect(await tryPassword(user, username, given)).toBe("change");
    await expectHeldOnAccount(user);
  } finally {
    // Leave no extra active login (and one-click card) behind.
    await page.goto("/masters/users");
    await row.getByRole("link", { name: /^Edit / }).click();
    await page.waitForURL(/\/masters\/users\?edit=\d+(?:#edit-form)?$/);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
    await page.locator('select[name="active"]').selectOption("disabled");
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText(/^User saved\. The account is disabled/)).toBeVisible();
  }
});

test("the sign-in form never puts the username in the URL", async ({ page }) => {
  await signInWithPassword(page, MRD, "Not-it-12345");
  await page.waitForURL(/\/login\?error=invalid$/);
  expect(page.url()).not.toContain(MRD);
  await expect(page.getByLabel("Username")).toHaveValue(MRD);
});
