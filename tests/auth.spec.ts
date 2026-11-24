import { expect, test } from "@playwright/test";
import { ensurePassword, signInAsAdmin, signInWithPassword } from "./support/passwords";
import { saveSignInMode } from "./support/sign-in-mode";
import { LOGIN_HEADING, profileButtons } from "./support/ui";

/**
 * Sign-in and access control.
 *
 * Read-only against clinical data. One test switches demo mode off, and one
 * disables a login; each undoes its change in `finally`.
 *
 * SETS PASSWORDS on the database under test: no password is written in this
 * file, but ensurePassword() (support/passwords) gives the logins it signs in
 * with (sujatha, mary, ravi, ramesh, deepak, and the administrator before demo
 * mode goes off) HMS_TEST_PASSWORD, or a random password per run, through the
 * screens (HMIS-018). Those passwords stay changed. Run it on a disposable copy
 * or the dev database: it refuses any server not on this computer.
 */

test("password sign-in lands on the role's workspace", async ({ page, browser }) => {
  const password = await ensurePassword(browser, "sujatha");
  await signInWithPassword(page, "sujatha", password);
  await page.waitForURL(/\/opd$/);
  await expect(page.locator("[data-app-header]")).toContainText("Sujatha Kumari");
});

test("a wrong password is refused without saying which part was wrong", async ({ page }) => {
  await signInWithPassword(page, "sujatha", "not-the-password-1");
  await page.waitForURL(/\/login\?error=invalid/);
  await expect(page.getByText("That username and password do not match")).toBeVisible();
  // The username comes back in the form, from a short-lived cookie: neither it
  // nor the password is ever in the URL (HMIS-150).
  await expect(page.getByLabel("Username")).toHaveValue("sujatha");
  expect(page.url()).not.toContain("not-the-password");
  expect(page.url()).not.toContain("sujatha");
});

test("repeated wrong passwords for one username are throttled", async ({ page }) => {
  // A username no account has, unique per run: failures count for unknown
  // usernames too (so guessing cannot tell them apart), and no real login is
  // locked out by this test.
  const username = `nobody.${Date.now().toString(36)}`;
  for (let i = 0; i < 5; i++) {
    await signInWithPassword(page, username, `wrong-${i}`);
    await page.waitForURL(/\/login\?error=invalid/);
  }
  await signInWithPassword(page, username, "wrong-again");
  await expect(page.getByText("Too many unsuccessful sign-ins for this username")).toBeVisible();
  expect(page.url()).not.toContain("error=invalid");
});

test("a role cannot open another role's screens", async ({ page, browser }) => {
  const password = await ensurePassword(browser, "mary");
  await signInWithPassword(page, "mary", password);
  await page.waitForURL(/\/nurse$/);
  await page.goto("/billing");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
  await page.goto("/masters");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
  // A patient's record is open to every role.
  await page.goto("/patients/1");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toHaveCount(0);
});

test("print documents require sign-in", async ({ page }) => {
  await page.goto("/print/bill/1");
  await page.waitForURL(/\/login/);
});

test("with demo mode off, one-click sign-in is gone and refused", async ({ page, browser }) => {
  // Before demo mode goes off: the fixture signs the administrator in with one click.
  const password = await ensurePassword(browser, "ravi");
  // Demo mode goes off only while an administrator has a password to sign in with.
  const adminPassword = await ensurePassword(browser, "admin");
  await signInAsAdmin(page);
  await page.goto("/masters/security");
  await page.getByLabel(/Passwords required/).check();
  await page.getByRole("button", { name: "Save Sign-in Mode" }).click();
  await expect(page.getByText("Demo mode is off")).toBeVisible();

  try {
    // The administrator's own one-click session ended with demo mode (GAP-088).
    await page.waitForURL(/\/login/);
    await signInWithPassword(page, "admin", adminPassword);
    await page.waitForURL(/\/dashboard/);

    const other = await (await browser.newContext()).newPage();
    await other.goto("/login");
    await expect(other.getByRole("heading", { name: LOGIN_HEADING })).toBeVisible();
    // Demo mode off: no role chips, no dropdowns, only the password form.
    await expect(other.locator("[data-role-chip]")).toHaveCount(0);
    await expect(other.locator("[data-profile]")).toHaveCount(0);
    await signInWithPassword(other, "ravi", password);
    await other.waitForURL(/\/billing$/);
    // No role switcher list outside demo mode.
    await other.locator('[data-app-header] button[aria-haspopup="listbox"]').click();
    await expect(other.getByRole("option")).toHaveCount(0);
    await expect(other.getByRole("button", { name: "Sign out" })).toBeVisible();
  } finally {
    await page.goto("/masters/security");
    if (new URL(page.url()).pathname === "/login") {
      await signInWithPassword(page, "admin", adminPassword);
      await page.waitForURL(/\/dashboard/);
      await page.goto("/masters/security");
    }
    // D-43: switching demo mode on asks once, inline; saveSignInMode presses Confirm.
    await saveSignInMode(page, "Demo mode");
    await expect(page.getByText("Demo mode is on")).toBeVisible();
  }
});

test("server actions refuse a role even on a screen it can open", async ({ page, context, browser }) => {
  // The front desk reads the Calendar, but adding an event is a doctor's (feedback Step 2, 17 Nov 2026; it replaced
  // the appointment book this test used to send), and the Add Event form itself is not shown to the front desk. So
  // the doctor opens the form, then this browser signs in as the front desk (in another tab, which replaces the
  // session), and the stale form is sent as the front desk.
  const frontDesk = await ensurePassword(browser, "sujatha");
  const doctor = await ensurePassword(browser, "ramesh");
  await signInWithPassword(page, "ramesh", doctor);
  // A doctor lands on the doctor's dashboard (owner approval, 15 Nov 2026).
  await page.waitForURL(/\/doctor\/dashboard$/);
  const d = new Date();
  d.setDate(d.getDate() + 6);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  await page.goto(`/calendar/new?date=${date}&type=meeting&start=12:30&end=13:00`);
  await page.locator('[name="title"]').fill("Department review meeting");

  const other = await context.newPage();
  await signInWithPassword(other, "sujatha", frontDesk);
  await other.waitForURL(/\/opd$/);
  await other.close();

  await page.getByRole("button", { name: "Add Event" }).click();
  await expect(page.getByText("Your role does not allow that action.")).toBeVisible();
  expect(page.url()).not.toMatch(/\/calendar\/\d+/);
});

test("a disabled account cannot sign in, and its open session ends", async ({ page, browser }) => {
  // Deepak Hegde (pharmacy): no other test signs in as him.
  const setStatus = async (status: "active" | "disabled") => {
    await page.goto("/masters/users");
    await page.getByRole("link", { name: "Edit Deepak Hegde" }).click();
    // The edit form replaces the add form (it is keyed by the user); choosing a
    // value before it arrives would be lost when it remounts.
    await page.waitForURL(/\/masters\/users\?edit=\d+(?:#edit-form)?$/);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
    await page.getByLabel("Account status").selectOption(status);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("User saved.")).toBeVisible();
  };

  const password = await ensurePassword(browser, "deepak");
  await signInAsAdmin(page);
  // Deepak is signed in elsewhere before the account is disabled.
  const other = await (await browser.newContext()).newPage();
  await signInWithPassword(other, "deepak", password);
  await other.waitForURL(/\/pharmacy$/);

  try {
    await setStatus("disabled");
    await expect(
      page.getByRole("row").filter({ hasText: "Deepak Hegde" }).getByText("Disabled", { exact: true })
    ).toBeVisible();

    // The open session stops working on its next request.
    await other.goto("/pharmacy");
    await other.waitForURL(/\/login/);

    // No one-click entry for Deepak under the Pharmacy chip (the other pharmacy
    // login stays), and the right password is refused like a wrong one.
    await expect(await profileButtons(other, /^Deepak Hegde, Pharmacy$/)).toHaveCount(0);
    await signInWithPassword(other, "deepak", password);
    await other.waitForURL(/\/login\?error=invalid/);
    await expect(other.getByText("That username and password do not match")).toBeVisible();
  } finally {
    await setStatus("active");
  }

  // Re-enabled: the card is back and the password works again.
  await other.goto("/login");
  await expect(await profileButtons(other, /^Deepak Hegde, Pharmacy$/)).toHaveCount(1);
  await signInWithPassword(other, "deepak", password);
  await other.waitForURL(/\/pharmacy$/);
});
