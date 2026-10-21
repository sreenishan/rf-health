import { expect, test, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";
import { RUN, signInAs } from "./support/journey";

/**
 * "Register Patient" in the patient picker only for a role that can open it
 * (CD-1 in ui-batch23.md; GAP-024's repro). The link appears only after a
 * search that finds nobody, which the access-matrix spec does not scan, so it
 * is searched for here:
 *
 *  - a nurse on Casualty Arrival is not offered the link (it led to No
 *    access) and is told "Ask the front desk to register the patient.";
 *  - the front desk is offered it there and on Book Appointment, and it opens
 *    the registration form.
 *
 * Whether nurses may register patients is GAP-024, the owner's decision; this
 * only follows the existing access rules. Read-only.
 */

const NOBODY = `Zqxv Nomatch ${RUN}`;
const HINT = "Ask the front desk to register the patient.";

async function searchNobody(page: Page, path: string) {
  await page.goto(`${path}?q=${encodeURIComponent(NOBODY)}`);
  await pageShown(page);
  await expect(page.getByRole("heading", { name: `No patient matches “${NOBODY}”` })).toBeVisible();
}

test("a nurse searching casualty intake for an unregistered arrival is told to ask the front desk, with no link to registration", async ({ page }) => {
  await signInAs(page, "nurse");
  await searchNobody(page, "/emergency/new");
  await expect(page.locator('a[href="/patients/new"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Register Patient" })).toHaveCount(0);
  await expect(page.getByText(HINT, { exact: true })).toBeVisible();
  // The search itself is still there to try again.
  await expect(page.getByRole("textbox", { name: "Search patients by name, UHID or phone" })).toBeVisible();
});

test("the front desk is offered Register Patient on casualty intake and on Book Appointment, and it opens", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/emergency/new", "/appointments/new"]) {
    await test.step(path, async () => {
      await searchNobody(page, path);
      const link = page.getByRole("main").getByRole("link", { name: "Register Patient" });
      await expect(link).toHaveCount(1);
      await expect(link).toHaveAttribute("href", "/patients/new");
      await expect(page.getByText(HINT, { exact: true })).toHaveCount(0);
    });
  }
  await page.getByRole("main").getByRole("link", { name: "Register Patient" }).click();
  await page.waitForURL((u) => u.pathname === "/patients/new");
  await expect(page.getByRole("heading", { level: 1, name: "Register Patient" })).toBeVisible();
});
