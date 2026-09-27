import { expect, test } from "@playwright/test";

/**
 * Harness smoke check.
 *
 * Proves two things and nothing else: Playwright launches the pre-installed
 * Chromium, and the already-running dev server serves /login with all ten
 * seeded users on it. Mutates nothing — safe to run at any time, including
 * against a database mid-walkthrough.
 */
test("harness: /login lists the ten seeded users", async ({ page }) => {
  await page.goto("/login");

  await expect(page.getByRole("heading", { name: "Select your workspace" })).toBeVisible();

  // One clickable sign-in per seeded app_user row.
  const users = page.getByRole("listitem").getByRole("button");
  await expect(users).toHaveCount(10);

  // Every role in ROLE_LABEL is represented, so the walkthrough can switch to
  // each of them from the header later on.
  for (const role of [
    "Front Desk",
    "Doctor",
    "Nurse",
    "Billing",
    "Laboratory",
    "Radiology",
    "Pharmacy",
    "Insurance Desk",
    "Medical Records",
    "Administrator",
  ]) {
    await expect(page.getByRole("button", { name: new RegExp(role) })).toHaveCount(1);
  }
});
