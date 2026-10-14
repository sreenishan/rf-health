import { expect, test, type Page } from "@playwright/test";
import { DEMO_PASSWORD } from "../src/lib/seed/credentials";

/**
 * Sign-in and access control.
 *
 * Read-only against clinical data. One test switches demo mode off, and one
 * disables a login; each undoes its change in `finally`, so the demo is left
 * as it was found.
 */

async function signInWithPassword(page: Page, username: string, password: string) {
  await page.goto("/login");
  const summary = page.getByText("Sign in with a username and password");
  if (await summary.isVisible()) await summary.click();
  await page.getByLabel("Username").fill(username);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
}

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /, Administrator$/ }).click();
  await page.waitForURL(/\/dashboard/);
}

test("password sign-in lands on the role's workspace", async ({ page }) => {
  await signInWithPassword(page, "sujatha", DEMO_PASSWORD);
  await page.waitForURL(/\/opd$/);
  await expect(page.locator("[data-app-header]")).toContainText("Sujatha Kumari");
});

test("a wrong password is refused without saying which part was wrong", async ({ page }) => {
  await signInWithPassword(page, "sujatha", "not-the-password-1");
  await page.waitForURL(/\/login\?error=invalid/);
  await expect(page.getByText("That username and password do not match")).toBeVisible();
  await expect(page.getByLabel("Username")).toHaveValue("sujatha");
  expect(page.url()).not.toContain("not-the-password");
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

test("a role cannot open another role's screens", async ({ page }) => {
  await signInWithPassword(page, "mary", DEMO_PASSWORD);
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
  await signInAsAdmin(page);
  await page.goto("/masters/security");
  await page.getByLabel(/Passwords required/).check();
  await page.getByRole("button", { name: "Save Sign-in Mode" }).click();
  await expect(page.getByText("Demo mode is off")).toBeVisible();

  try {
    const other = await (await browser.newContext()).newPage();
    await other.goto("/login");
    await expect(other.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
    await expect(other.getByRole("button", { name: /, Front Desk$/ })).toHaveCount(0);
    await signInWithPassword(other, "ravi", DEMO_PASSWORD);
    await other.waitForURL(/\/billing$/);
    // No role switcher list outside demo mode.
    await other.locator('[data-app-header] button[aria-haspopup="listbox"]').click();
    await expect(other.getByRole("option")).toHaveCount(0);
    await expect(other.getByRole("button", { name: "Sign out" })).toBeVisible();
  } finally {
    await page.goto("/masters/security");
    await page.getByLabel(/Demo mode/).first().check();
    await page.getByRole("button", { name: "Save Sign-in Mode" }).click();
    await expect(page.getByText("Demo mode is on")).toBeVisible();
  }
});

test("server actions refuse a role even on a screen it can open", async ({ page, context }) => {
  // A doctor can view the appointment book, but booking is front-desk work, and
  // the booking form itself is not shown to a doctor. So the front desk opens
  // the form, then this browser signs in as the doctor (in another tab, which
  // replaces the session), and the stale form is sent as the doctor.
  await signInWithPassword(page, "sujatha", DEMO_PASSWORD);
  await page.waitForURL(/\/opd$/);
  const d = new Date();
  d.setDate(d.getDate() + 6);
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  await page.goto(`/appointments/new?date=${date}&consultantId=1&slot=12:30&patientId=3`);
  await page.locator('[name="reason"]').fill("Follow-up review");

  const other = await context.newPage();
  await signInWithPassword(other, "ramesh", DEMO_PASSWORD);
  await other.waitForURL(/\/doctor$/);
  await other.close();

  await page.getByRole("button", { name: "Book Slot" }).click();
  await expect(page.getByText("Your role does not allow that action.")).toBeVisible();
  expect(page.url()).not.toMatch(/booked=\d+/);
});

test("a disabled account cannot sign in, and its open session ends", async ({ page, browser }) => {
  // Deepak Hegde (pharmacy): no other test signs in as him.
  const setStatus = async (status: "active" | "disabled") => {
    await page.goto("/masters/users");
    await page.getByRole("link", { name: "Edit Deepak Hegde" }).click();
    // The edit form replaces the add form (it is keyed by the user); choosing a
    // value before it arrives would be lost when it remounts.
    await page.waitForURL(/\/masters\/users\?edit=\d+$/);
    await expect(page.getByRole("button", { name: "Save Changes" })).toBeVisible();
    await page.getByLabel("Account status").selectOption(status);
    await page.getByRole("button", { name: "Save Changes" }).click();
    await expect(page.getByText("User saved.")).toBeVisible();
  };

  await signInAsAdmin(page);
  // Deepak is signed in elsewhere before the account is disabled.
  const other = await (await browser.newContext()).newPage();
  await signInWithPassword(other, "deepak", DEMO_PASSWORD);
  await other.waitForURL(/\/pharmacy$/);

  try {
    await setStatus("disabled");
    await expect(
      page.getByRole("row").filter({ hasText: "Deepak Hegde" }).getByText("Disabled", { exact: true })
    ).toBeVisible();

    // The open session stops working on its next request.
    await other.goto("/pharmacy");
    await other.waitForURL(/\/login/);

    // No one-click card, and the right password is refused like a wrong one.
    await expect(other.getByRole("button", { name: /, Pharmacy$/ })).toHaveCount(0);
    await signInWithPassword(other, "deepak", DEMO_PASSWORD);
    await other.waitForURL(/\/login\?error=invalid/);
    await expect(other.getByText("That username and password do not match")).toBeVisible();
  } finally {
    await setStatus("active");
  }

  // Re-enabled: the card is back and the password works again.
  await other.goto("/login");
  await expect(other.getByRole("button", { name: /, Pharmacy$/ })).toHaveCount(1);
  await signInWithPassword(other, "deepak", DEMO_PASSWORD);
  await other.waitForURL(/\/pharmacy$/);
});
