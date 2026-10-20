import { expect, test } from "@playwright/test";
import { ERROR_SCREEN, pageShown } from "./support/ui";

/**
 * pageShown itself (tests/support/ui.ts, TL-03): it passes on a page's own h1
 * and fails on either error screen. If it went back to "any h1 will do", the
 * error-screen tests here fail. page-shown-markers.spec.ts keeps ERROR_SCREEN
 * in step with the product's error headings.
 *
 * A blank browser page whose content the test writes (page.setContent): no
 * server, no database, no navigation. Each error-screen test waits out the
 * expect timeout (20 s) before pageShown fails.
 */

const ERROR_HEADINGS = ["Unable to load this page", "Unable to prepare this document"];

test("pageShown passes on a page's own heading", async ({ page }) => {
  await page.setContent("<main><h1>ICD-10 Master</h1><p>Nothing is wrong here.</p></main>");
  await pageShown(page);
});

for (const heading of ERROR_HEADINGS) {
  test(`pageShown fails on the error screen "${heading}"`, async ({ page }) => {
    expect(heading).toMatch(ERROR_SCREEN);
    await page.setContent(`<main><h1>${heading}</h1><button type="button">Try Again</button></main>`);
    await expect(pageShown(page), "pageShown passed on an error screen").rejects.toThrow(/toHaveCount/);
  });
}
