import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, rx } from "./support/ui";

/**
 * UI-34 (go-ahead G-09) on a running server: the field captions of the
 * billing and pharmacy screens name their controls, so `getByLabel` finds the
 * field and a screen reader reads the caption as the field's name. The
 * insurance screens' captions are checked the same way in
 * tests/insurance-amounts.spec.ts, which raises the pre-authorisation and the
 * claim it needs. The rule over the source is tests/field-captions.spec.ts.
 *
 * Read-only: it opens screens and types nothing, so it writes no data.
 */

/**
 * Every visible caption in `caps` points at exactly one control, whose
 * accessible name is the caption. Returns the captions seen. By default the
 * captions are the `Cap`s (a `label.microlabel`) in the page's main content;
 * the billing Add Charge form (Wave 6) and the pharmacy forms (Wave 5) caption
 * with the shared `Label` (UI-34), so their checks pass the form's own labels.
 * (A caption inside a closed disclosure, such as a line's Reverse form, is
 * left to the static rule.)
 */
async function captionsNameTheirControls(
  page: Page,
  where: string,
  caps: Locator = page.locator("main label.microlabel:visible")
): Promise<string[]> {
  const n = await caps.count();
  const seen: string[] = [];
  for (let i = 0; i < n; i++) {
    const cap = caps.nth(i);
    const text = ((await cap.textContent()) ?? "").trim();
    const id = await cap.getAttribute("for");
    expect(id, `${where}: the caption "${text}" names a control`).toBeTruthy();
    const control = page.locator(`[id="${id}"]`);
    await expect(control, `${where}: one control with the id of "${text}"`).toHaveCount(1);
    // Case-insensitive: the caption is set in small capitals by CSS.
    await expect(control, `${where}: the control is named "${text}"`).toHaveAccessibleName(new RegExp(`^${rx(text)}$`, "i"));
    seen.push(text);
  }
  return seen;
}

/** An unbilled visit's billing screen, where the Add Charge form is drawn. */
async function billWithAddCharge(page: Page): Promise<string> {
  await page.goto("/billing");
  await pageShown(page);
  const hrefs = (await page.locator('a[href^="/billing/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter((h) =>
    /^\/billing\/\d+$/.test(h)
  );
  for (const h of [...new Set(hrefs)].slice(0, 10)) {
    await page.goto(h);
    await pageShown(page);
    if ((await page.locator("[data-add-charge]").count()) > 0) return h;
  }
  throw new Error("no unbilled visit with the Add Charge form");
}

test("billing: the Add Charge captions name their fields", async ({ page }) => {
  await signInAs(page, "billing");
  await billWithAddCharge(page);
  const form = page.locator("[data-add-charge]");
  await expect(form.getByLabel("Description", { exact: true })).toHaveAttribute("name", "description");
  await expect(form.getByLabel("Category", { exact: true })).toHaveAttribute("name", "category");
  await expect(form.getByLabel("Qty", { exact: true })).toHaveAttribute("name", "qty");
  await expect(form.getByLabel("Rate ₹", { exact: true })).toHaveAttribute("name", "rate");
  const seen = await captionsNameTheirControls(page, "the billing screen", form.locator("label:visible"));
  expect(seen).toEqual(["Description", "Category", "Qty", "Rate ₹"]);
});

test("pharmacy: the Receive Batch and Raise an Indent captions name their fields", async ({ page }) => {
  await signInAs(page, "pharmacy");

  await page.goto("/pharmacy/stock");
  await pageShown(page);
  const receive = page.locator("form").filter({ has: page.getByRole("button", { name: "Receive Into Store" }) });
  await expect(receive.getByLabel("Drug", { exact: true })).toHaveAttribute("name", "drugId");
  await expect(receive.getByLabel("Batch No.", { exact: true })).toHaveAttribute("name", "batchNo");
  await expect(receive.getByLabel("Quantity", { exact: true })).toHaveAttribute("name", "qty");
  await expect(receive.getByLabel("Expiry", { exact: true })).toHaveAttribute("name", "expiryAt");
  expect(await captionsNameTheirControls(page, "the stock screen", receive.locator("label:visible"))).toEqual([
    "Drug",
    "Batch No.",
    "Quantity",
    "Expiry",
  ]);

  await page.goto("/pharmacy/indents");
  await pageShown(page);
  const indent = page.locator("form").filter({ has: page.getByRole("button", { name: "Raise Indent" }) });
  await expect(indent.getByLabel("Ward", { exact: true })).toHaveAttribute("name", "wardId");
  await expect(indent.getByLabel("Drug", { exact: true })).toHaveAttribute("name", "drugId");
  await expect(indent.getByLabel("Quantity", { exact: true })).toHaveAttribute("name", "qtyRequested");
  expect(await captionsNameTheirControls(page, "the indents screen", indent.locator("label:visible"))).toEqual(["Ward", "Drug", "Quantity"]);
});
