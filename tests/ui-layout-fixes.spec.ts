import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";

/**
 * UI review Batch 1b, layout fixes at the target widths (presentation only):
 *
 *  UI-02  The Appointments day grid shows its first session band and the
 *         9:00 am row: the header rows stick to the top of the grid box (its
 *         own scroller) instead of being drawn over the first rows, and the
 *         slot times stay in view when the grid scrolls sideways; a slot that
 *         takes keyboard focus is scrolled clear of them.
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

const WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];

/** True when the point at the centre of `el` belongs to `el` (nothing drawn over it). */
async function onTop(el: Locator): Promise<boolean> {
  return el.evaluate((node) => {
    const r = node.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === node || node.contains(hit));
  });
}

async function firstPatientRecord(page: Page): Promise<string> {
  await page.goto("/patients");
  const href = await page.locator('tbody a[href^="/patients/"]').first().getAttribute("href");
  expect(href).toMatch(/^\/patients\/\d+$/);
  return href!;
}

for (const size of WIDTHS) {
  test(`UI-02: the day grid shows the first session band and 9:00 am at ${size.width}`, async ({ page }) => {
    await page.setViewportSize(size);
    await signInAs(page, "front_desk");
    await page.goto("/appointments");
    const grid = page.locator("[data-day-grid]");
    await expect(grid).toBeVisible();
    await grid.scrollIntoViewIfNeeded();

    // The header rows sit at the very top of the grid box.
    const box = (await grid.boundingBox())!;
    const head = (await grid.locator("thead tr").first().boundingBox())!;
    expect(Math.abs(head.y - box.y), "header rows start at the top of the grid").toBeLessThanOrEqual(1);

    // The first session band and its first slot are visible, not covered.
    const band = grid.locator("tbody tr[data-session] td").first();
    await expect(band).toContainText(/9:00\s?am/i);
    // (Its label: the band itself is as wide as the grid, past a phone's edge.)
    expect(await onTop(band.locator("span").first()), "the session band is not drawn over").toBe(true);
    const nine = grid.locator('tbody tr[data-slot] th[scope="row"]').first();
    await expect(nine).toHaveText(/^9:00\s?am$/i);
    expect(await onTop(nine), "the 9:00 am row is not drawn over").toBe(true);

    // Scrolled sideways, the slot times stay pinned at the left edge.
    await grid.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    if (size.width < 1440) {
      expect(await grid.evaluate((el) => el.scrollLeft), "the grid scrolls sideways at this width").toBeGreaterThan(0);
    }
    const after = (await nine.boundingBox())!;
    expect(Math.abs(after.x - box.x), "the slot time stays at the grid's left edge").toBeLessThanOrEqual(1);
    expect(await onTop(nine)).toBe(true);
  });
}

for (const size of [
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`UI-02: a slot that takes keyboard focus is never left under the pinned times or headers at ${size.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await signInAs(page, "front_desk");
    await page.goto("/appointments");
    const grid = page.locator("[data-day-grid]");
    await expect(grid).toBeVisible();
    await grid.scrollIntoViewIfNeeded();
    const rows = grid.locator("tbody tr[data-slot]");
    const slots = (row: Locator) => row.locator("td :is(a, button)");

    // Back along a row with Shift+Tab, from the last doctor's slot to the
    // first's, as the front desk does: the grid scrolls sideways, and every
    // slot that takes focus is in view, not drawn over by the slot times.
    const row = rows.nth(3);
    const n = await slots(row).count();
    expect(n, "a slot per doctor").toBeGreaterThan(3);
    await slots(row).last().focus();
    for (let i = n - 2; i >= 0; i--) {
      await page.keyboard.press("Shift+Tab");
      await expect(slots(row).nth(i)).toBeFocused();
      expect(await onTop(slots(row).nth(i)), `slot ${i + 1} of ${n} not under the slot times`).toBe(true);
    }

    // Up a row: with the previous row 20px under the header rows, Shift+Tab
    // from this row's first slot goes to the previous row's last, which is
    // scrolled clear of the header, its focus ring included.
    const prev = rows.nth(5);
    const next = rows.nth(6);
    await prev.locator("td").first().evaluate((td) => {
      const scroller = td.closest("[data-day-grid]")!;
      const head = scroller.querySelector("thead tr:last-child th")!.getBoundingClientRect();
      scroller.scrollTop += td.getBoundingClientRect().top - (head.bottom - 20);
    });
    await slots(next).first().evaluate((el) => (el as HTMLElement).focus({ preventScroll: true }));
    await page.keyboard.press("Shift+Tab");
    const last = slots(prev).last();
    await expect(last).toBeFocused();
    const head = (await grid.locator("thead tr:last-child th").first().boundingBox())!;
    const t = (await last.boundingBox())!;
    expect(t.y - 3, "the focused slot and its ring are below the header rows").toBeGreaterThanOrEqual(head.y + head.height - 0.5);
    expect(await onTop(last), "nothing drawn over the focused slot").toBe(true);
  });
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

test("UI-09: all eight record tabs show on one row at 1440, the current one included", async ({ page }) => {
  await signInAs(page, "front_desk");
  const record = await firstPatientRecord(page);
  for (const tab of ["", "?tab=history", "?tab=documents"]) {
    await page.goto(record + tab);
    const nav = page.locator("[data-record-tabs]");
    const tabs = nav.getByRole("link");
    await expect(tabs).toHaveCount(8);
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
    await expect(tabs).toHaveCount(8);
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
