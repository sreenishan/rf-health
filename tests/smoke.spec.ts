import { expect, test } from "@playwright/test";
import { LOGIN_HEADING } from "./support/ui";

/**
 * Harness smoke check.
 *
 * Proves two things and nothing else: Playwright launches the pre-installed
 * Chromium, and the already-running dev server serves /login with a quick
 * sign-in chip for every role, each listing at least one seeded login (the
 * ten original seeded users lead their roles). Mutates nothing — safe to run
 * at any time, including against a database mid-walkthrough.
 */
test("harness: /login offers every role, each with its seeded logins", async ({ page }) => {
  await page.goto("/login");

  await expect(page.getByRole("heading", { name: LOGIN_HEADING })).toBeVisible();

  // Every role in ROLE_LABEL is represented, so the walkthrough can switch to
  // each of them from the header later on.
  const roles = [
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
    // Specialty EMR Phase 3 (migration 0021).
    "Refractionist",
    // Owner decision, 30 Nov 2026: the non-clinical departments' heads.
    "Staff",
  ];
  await expect(page.locator("[data-role-chip]")).toHaveCount(roles.length);
  for (const role of roles) {
    const chip = page.locator(`[data-role-chip][data-role-label="${role}"]`);
    await expect(chip).toHaveCount(1);
    await chip.click();
    await expect(chip).toHaveAttribute("aria-expanded", "true");
    // One clickable sign-in per active login of the role: "<name>, <role>".
    expect(await page.locator("[data-profile]").count(), `${role}: at least one demo login`).toBeGreaterThan(0);
    await expect(page.getByRole("button", { name: new RegExp(`, ${role}$`) }).first()).toBeVisible();
  }
});
