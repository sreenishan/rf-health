import { expect, test, type Page } from "@playwright/test";
import { pageShown, panel } from "./support/ui";
import { RUN, signInAs } from "./support/journey";

/**
 * "Register Patient" in the patient picker only for a role that can open it
 * (CD-1 in ui-batch23.md; GAP-024's repro), and for that role whatever the
 * search finds (D-46 / UI-45, owner decision A, 19 Oct 2026: always shown to
 * the front desk). The access-matrix spec does not scan the picker, so it is
 * checked here:
 *
 *  - a nurse on Casualty Arrival is not offered the link (it led to No
 *    access) and is told "Ask the front desk to register the patient.";
 *  - the front desk is offered it there, and it opens the registration form
 *    (Book Appointment, the picker's other page, was retired with patient
 *    appointments in feedback Step 2, 17 Nov 2026);
 *  - with patients listed (a blank search lists the latest registrations) the
 *    front desk still has the link, once, in the picker; a nurse still has none.
 *    (Until D-46 the link appeared only after a search that found nobody.)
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
  await expect(page.locator('a[href^="/patients/new"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Register Patient" })).toHaveCount(0);
  await expect(page.getByText(HINT, { exact: true })).toBeVisible();
  // The search itself is still there to try again.
  await expect(page.getByRole("textbox", { name: "Search patients by name, UHID or phone" })).toBeVisible();
});

test("the front desk is offered Register Patient on casualty intake, and it opens", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/emergency/new"]) {
    await test.step(path, async () => {
      await searchNobody(page, path);
      const link = page.getByRole("main").getByRole("link", { name: "Register Patient" });
      await expect(link).toHaveCount(1);
      // Casualty intake's own link: the saved patient comes back to the arrival form.
      await expect(link).toHaveAttribute("href", "/patients/new?casualty=1");
      await expect(page.getByText(HINT, { exact: true })).toHaveCount(0);
    });
  }
  await page.getByRole("main").getByRole("link", { name: "Register Patient" }).click();
  await page.waitForURL((u) => u.pathname === "/patients/new");
  await expect(page.getByRole("heading", { level: 1, name: "Register Patient" })).toBeVisible();
});

/** The picker with its matches: a blank search lists the latest registrations, so the demo always has rows. */
async function pickerWithMatches(page: Page, path: string) {
  await page.goto(path);
  await pageShown(page);
  const picker = panel(page, /^Patient$/);
  await expect(picker.locator("tbody tr").first()).toBeVisible();
  return picker;
}

test("D-46: with patients listed, the front desk is still offered Register Patient in the picker, once, and it opens", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const path of ["/emergency/new"]) {
    await test.step(path, async () => {
      const picker = await pickerWithMatches(page, path);
      await expect(picker.getByRole("link", { name: "Register Patient" })).toHaveCount(1);
      const link = page.getByRole("main").getByRole("link", { name: "Register Patient" });
      await expect(link).toHaveCount(1);
      // Casualty intake's own link: the saved patient comes back to the arrival form.
      await expect(link).toHaveAttribute("href", "/patients/new?casualty=1");
    });
  }
  await page.getByRole("main").getByRole("link", { name: "Register Patient" }).click();
  await page.waitForURL((u) => u.pathname === "/patients/new");
  await expect(page.getByRole("heading", { level: 1, name: "Register Patient" })).toBeVisible();
});

test("D-46: with patients listed, a nurse on casualty intake is still never offered registration", async ({ page }) => {
  await signInAs(page, "nurse");
  await pickerWithMatches(page, "/emergency/new");
  await expect(page.locator('a[href^="/patients/new"]')).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Register Patient" })).toHaveCount(0);
});
