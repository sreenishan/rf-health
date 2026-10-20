import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Owner decision D-15, the corrected hint only (GAP-011; DG-05 in the
 * decisions report). The casualty arrival's "Billed to" hint promised that "a
 * cash arrival can be reconciled with a TPA later at the billing counter", a
 * payer change that does not exist: nothing in the application changes a
 * visit's payer after it is set. The hint now says so, in the report's
 * wording. (The payer change itself is a later migration batch.)
 *
 * Read-only: it opens the casualty arrival screen and types nothing.
 */

test("casualty arrival: the Billed to hint promises no payer change", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/emergency/new?patientId=1");
  await pageShown(page);
  // The hint is the payer field's description (Field ties it by aria-describedby).
  const billedTo = page.getByLabel(/^Billed to/);
  await expect(billedTo).toBeVisible();
  await expect(billedTo).toHaveAccessibleDescription(
    "Casualty charges split against this payer from the first minute. The payer cannot be changed after arrival."
  );
  await expect(page.locator("main")).not.toContainText("reconciled with a TPA later");
  await expect(page.locator("main")).not.toContainText(/later at the billing counter/);
});
