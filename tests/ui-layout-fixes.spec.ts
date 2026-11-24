import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";

/**
 * UI review Batch 1b, layout fixes at the target widths (presentation only):
 *
 *  UI-02  (The Appointments day grid's pinned header, slot times and focus
 *         scrolling.) Retired with the Appointments screens in hospital
 *         feedback Step 2 (17 Nov 2026): patient appointments are no longer
 *         booked and /appointments opens the Calendar, which has no grid.
 *  UI-09  The patient record's eight tabs all show: on one row at 1440, and
 *         wrapped (never clipped) on narrower screens; a tab's focus ring is
 *         drawn inside it.
 *  UI-17  The bill at 1024: one column, so the Add Charge row has room (the
 *         description is a usable width and Add Charge is not clipped); at
 *         1280 the description has its own line and its whole prompt; two
 *         columns again at 1440 with the Add Charge row on one line.
 *
 * READ ONLY: sign-ins and page views.
 */

async function firstPatientRecord(page: Page): Promise<string> {
  await page.goto("/patients");
  const href = await page.locator('tbody a[href^="/patients/"]').first().getAttribute("href");
  expect(href).toMatch(/^\/patients\/\d+$/);
  return href!;
}

test("UI-09: a record tab's focus ring is drawn inside the tab, so the strip never clips it", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstPatientRecord(page);
  await page.goto(record);
  const tabs = page.locator("[data-record-tabs]").getByRole("link");
  await tabs.first().focus();
  await page.keyboard.press("Tab");
  await expect(tabs.nth(1)).toBeFocused();
  const ring = await tabs.nth(1).evaluate((el) => {
    const s = getComputedStyle(el);
    return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), offset: parseFloat(s.outlineOffset) };
  });
  expect(ring.style).toBe("solid");
  expect(ring.width + ring.offset, "the ring sits within the tab's own box").toBeLessThanOrEqual(0);
});

test("UI-09: all nine record tabs show on one row at 1440, the current one included (Consents & History added, OD-12)", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstPatientRecord(page);
  for (const tab of ["", "?tab=consents", "?tab=history", "?tab=documents"]) {
    await page.goto(record + tab);
    const nav = page.locator("[data-record-tabs]");
    const tabs = nav.getByRole("link");
    await expect(tabs).toHaveCount(9);
    expect(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth), "no tab hidden past the edge").toBe(true);
    const tops = new Set<number>();
    const navBox = (await nav.boundingBox())!;
    for (const t of await tabs.all()) {
      const b = (await t.boundingBox())!;
      expect(b.x + b.width, "tab inside the strip").toBeLessThanOrEqual(navBox.x + navBox.width + 0.5);
      tops.add(Math.round(b.y));
    }
    expect(tops.size, "one row").toBe(1);
    await expect(nav.locator('[aria-current="page"]')).toBeInViewport({ ratio: 1 });
  }
});

for (const size of [
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`UI-09: at ${size.width} the record tabs wrap rather than hide`, async ({ page }) => {
    await page.setViewportSize(size);
    await signInAs(page, "doctor");
    const record = await firstPatientRecord(page);
    await page.goto(`${record}?tab=history`);
    const nav = page.locator("[data-record-tabs]");
    const tabs = nav.getByRole("link");
    await expect(tabs).toHaveCount(9);
    for (const t of await tabs.all()) await expect(t).toBeInViewport({ ratio: 1 });
  });
}

async function billWithAddCharge(page: Page): Promise<string> {
  await page.goto("/billing");
  const hrefs = (await page.locator('a[href^="/billing/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""))).filter((h) =>
    /^\/billing\/\d+$/.test(h)
  );
  for (const h of [...new Set(hrefs)].slice(0, 10)) {
    await page.goto(h);
    if ((await page.locator("[data-add-charge]").count()) > 0) return h;
  }
  throw new Error("no unbilled visit with the Add Charge form");
}

test("UI-17: the bill at 1024 is one column and the Add Charge row has room", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await signInAs(page, "billing");
  await billWithAddCharge(page);
  const form = page.locator("[data-add-charge]");
  const description = form.locator('input[name="description"]');
  expect((await description.boundingBox())!.width, "a usable description box").toBeGreaterThanOrEqual(240);
  const formBox = (await form.boundingBox())!;
  const button = (await form.getByRole("button", { name: "Add Charge" }).boundingBox())!;
  expect(button.x + button.width, "Add Charge is not clipped").toBeLessThanOrEqual(formBox.x + formBox.width + 0.5);
  // The rail stacks under the work surface and is not sticky at this width.
  const rail = page.locator("[data-bill-rail]");
  expect((await rail.boundingBox())!.y, "the rail is below the Add Charge row").toBeGreaterThan(formBox.y + formBox.height);
  expect(await rail.evaluate((el) => getComputedStyle(el).position)).not.toBe("sticky");
});

test("UI-17: at 1280 the Add Charge description has its own line, with room for its prompt", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await signInAs(page, "billing");
  await billWithAddCharge(page);
  const form = page.locator("[data-add-charge]");
  const description = form.locator('input[name="description"]');
  const d = (await description.boundingBox())!;
  const category = (await form.locator('select[name="category"]').boundingBox())!;
  expect(category.y, "category on the line below the description").toBeGreaterThanOrEqual(d.y + d.height - 1);
  expect(d.width, "a usable description box").toBeGreaterThanOrEqual(240);
  // The whole prompt shows: its text is narrower than the box's content area.
  const fits = await description.evaluate((el) => {
    const input = el as HTMLInputElement;
    const s = getComputedStyle(input);
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = `italic ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
    return ctx.measureText(input.placeholder).width <= input.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
  });
  expect(fits, "the description's prompt is not cut off").toBe(true);
  const formBox = (await form.boundingBox())!;
  const button = (await form.getByRole("button", { name: "Add Charge" }).boundingBox())!;
  expect(button.x + button.width, "Add Charge is not clipped").toBeLessThanOrEqual(formBox.x + formBox.width + 0.5);
});

test("UI-17: at 1440 the bill keeps its rail beside the work surface and Add Charge on one line", async ({ page }) => {
  await signInAs(page, "billing");
  await billWithAddCharge(page);
  const form = page.locator("[data-add-charge]");
  const rail = (await page.locator("[data-bill-rail]").boundingBox())!;
  const formBox = (await form.boundingBox())!;
  expect(rail.x, "rail to the right").toBeGreaterThanOrEqual(formBox.x + formBox.width);
  const tops = await Promise.all(
    ['input[name="description"]', 'select[name="category"]', 'input[name="qty"]', 'input[name="rate"]'].map(
      async (s) => Math.round((await form.locator(s).boundingBox())!.y)
    )
  );
  expect(new Set(tops).size, "description, category, qty and rate on one line").toBe(1);
});
