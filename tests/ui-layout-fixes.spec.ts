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

/*
 * UI-02, keyboard focus in the day grid. Whatever the number of doctor
 * columns (a fresh copy has 12; the full suite adds consultants first), a slot
 * that takes keyboard focus while partly hidden (under its row's pinned slot
 * time, under the pinned header rows, or past the grid's right or bottom edge)
 * ends fully in view: its box and its 3px focus ring (2px outline, 1px offset)
 * clear of all four, and nothing drawn over it. The hidden state is forced by
 * scrolling the grid, not left to how many doctors there are.
 *
 * On large displays the whole page is zoomed (globals.css: html zoom 1.2 from
 * 2400px, 1.6 from 3200px). Element boxes are then in the window's px while
 * the grid's own sizes, scroll offsets and outline widths are in its CSS px,
 * so every measure here converts window px to the grid's CSS px (divides by
 * its zoom, 1 below 2400px).
 */

/** The focus ring outside a slot: a 2px outline 1px off it, in CSS px. */
const RING = 3;

type Side = "times" | "right" | "head" | "bottom";

/** Waits two frames: the browser's own scroll on focus, then anything run after it. */
async function settled(page: Page) {
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
}

/** Focuses `el` without scrolling anything, and lets the page settle. */
async function focusQuietly(page: Page, el: Locator) {
  await el.evaluate((node) => (node as HTMLElement).focus({ preventScroll: true }));
  await settled(page);
}

/** The day grid at `size`, its whole box in the window below the app's top bar. */
async function dayGrid(page: Page, size: { width: number; height: number }): Promise<Locator> {
  await page.setViewportSize(size);
  await signInAs(page, "front_desk");
  await page.goto("/appointments");
  const grid = page.locator("[data-day-grid]");
  await expect(grid).toBeVisible();
  await grid.evaluate((el) => {
    const g = el.getBoundingClientRect();
    window.scrollBy(0, g.top - 72 * (g.width / (el as HTMLElement).offsetWidth));
  });
  return grid;
}

/** The grid's scroll position, in its CSS px. */
async function scrollOf(grid: Locator): Promise<[number, number]> {
  return grid.evaluate((el) => [el.scrollLeft, el.scrollTop] as [number, number]);
}

/**
 * Scrolls the grid (never the page) so that `fraction` of `slot` is hidden on
 * `side`: under its row's pinned slot time ("times"), past the grid's right
 * edge ("right"), under the pinned header rows ("head") or below the grid's
 * bottom edge ("bottom"); with `centre`, the slot is first put in the middle
 * along the other axis, so only that side hides it. The grid scrolls only so
 * far, so this returns the fraction of the slot actually hidden there.
 */
async function place(slot: Locator, side: Side, fraction: number, centre = true): Promise<number> {
  return slot.evaluate(
    (node, [side, fraction, centre]) => {
      const grid = node.closest("[data-day-grid]") as HTMLElement;
      const across = side === "times" || side === "right";
      // Window px per CSS px of the grid (the page's zoom on large displays).
      const z = grid.getBoundingClientRect().width / grid.offsetWidth;
      const edges = () => {
        const g = grid.getBoundingClientRect();
        return {
          times: node.closest("tr")!.querySelector('th[scope="row"]')!.getBoundingClientRect().right,
          head: Math.max(...Array.from(grid.querySelectorAll("thead th"), (th) => th.getBoundingClientRect().bottom)),
          right: g.left + (grid.clientLeft + grid.clientWidth) * z,
          bottom: g.top + (grid.clientTop + grid.clientHeight) * z,
        };
      };
      const hidden = () => {
        const r = node.getBoundingClientRect();
        const e = edges();
        if (side === "times") return (e.times - r.left) / r.width;
        if (side === "right") return (r.right - e.right) / r.width;
        if (side === "head") return (e.head - r.top) / r.height;
        return (r.bottom - e.bottom) / r.height;
      };
      // A few passes: the header rows only settle at their pinned place once the grid has scrolled.
      for (let pass = 0; pass < 3; pass++) {
        const r = node.getBoundingClientRect();
        const e = edges();
        if (centre && across) grid.scrollTop += ((r.top + r.bottom) / 2 - (e.head + e.bottom) / 2) / z;
        if (centre && !across) grid.scrollLeft += ((r.left + r.right) / 2 - (e.times + e.right) / 2) / z;
        const by = ((fraction - hidden()) * (across ? r.width : r.height)) / z;
        if (side === "times") grid.scrollLeft += by;
        else if (side === "right") grid.scrollLeft -= by;
        else if (side === "head") grid.scrollTop += by;
        else grid.scrollTop -= by;
      }
      return hidden();
    },
    [side, fraction, centre] as const
  );
}

/** True when 70-90% of the slot was hidden: the state the browser leaves alone. */
const forced = (hidden: number) => hidden >= 0.7 && hidden <= 0.9;

/**
 * Focuses slot `i` of a row's `n` slots from the keyboard, as the front desk
 * moves along a row (Shift+Tab from the next slot; Tab from the previous one
 * for the last), with the grid first scrolled so that 80% of it is hidden on
 * the first of `sides` that the grid can scroll that far (else the one that
 * hides the most of it). Returns the side and the fraction hidden as the key
 * was pressed.
 */
async function focusPartlyHidden(page: Page, slots: Locator, i: number, n: number, sides: Side[]) {
  const target = slots.nth(i);
  const last = i === n - 1;
  await focusQuietly(page, slots.nth(last ? i - 1 : i + 1));
  let best = { side: sides[0], hidden: -Infinity };
  for (const side of sides) {
    const hidden = await place(target, side, 0.8);
    if (hidden > best.hidden) best = { side, hidden };
    if (forced(hidden)) break;
  }
  best.hidden = await place(target, best.side, 0.8);
  await page.keyboard.press(last ? "Tab" : "Shift+Tab");
  await expect(target).toBeFocused();
  await settled(page);
  return best;
}

/**
 * Where `slot` and its focus ring sit, as margins in the grid's CSS px (each
 * >= 0 when clear): `times` past its row's pinned slot time, `head` below the
 * pinned header rows, `right` and `bottom` inside the grid's edges (scrollbars
 * excluded); `padding`, how far the slot's own box is inside the grid's scroll
 * padding (>= 0 when the browser has no reason to scroll to it); the grid's
 * inner `size`; and whether the slot itself is what lies at its left-centre,
 * top-centre and centre.
 */
async function clearance(slot: Locator) {
  return slot.evaluate((node, ring) => {
    const grid = node.closest("[data-day-grid]") as HTMLElement;
    const r = node.getBoundingClientRect();
    const g = grid.getBoundingClientRect();
    // Window px per CSS px of the grid (the page's zoom on large displays).
    const z = g.width / grid.offsetWidth;
    const time = node.closest("tr")!.querySelector('th[scope="row"]')!.getBoundingClientRect();
    const head = Math.max(...Array.from(grid.querySelectorAll("thead th"), (th) => th.getBoundingClientRect().bottom));
    const style = getComputedStyle(grid);
    const at = (x: number, y: number) => {
      const hit = document.elementFromPoint(x, y);
      return !!hit && (hit === node || node.contains(hit));
    };
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    return {
      times: (r.left - time.right) / z - ring,
      head: (r.top - head) / z - ring,
      right: (g.left - r.right) / z + grid.clientLeft + grid.clientWidth - ring,
      bottom: (g.top - r.bottom) / z + grid.clientTop + grid.clientHeight - ring,
      padding: {
        left: (r.left - g.left) / z - grid.clientLeft - (parseFloat(style.scrollPaddingLeft) || 0),
        top: (r.top - g.top) / z - grid.clientTop - (parseFloat(style.scrollPaddingTop) || 0),
      },
      size: { width: grid.clientWidth, height: grid.clientHeight },
      hit: { leftCentre: at(r.left + 1, cy), topCentre: at(cx, r.top + 1), centre: at(cx, cy) },
    };
  }, RING);
}

async function expectClear(slot: Locator, what: string) {
  const c = await clearance(slot);
  expect(c.times, `${what}: it and its ring are clear of the pinned slot times`).toBeGreaterThanOrEqual(-0.5);
  expect(c.head, `${what}: it and its ring are below the pinned header rows`).toBeGreaterThanOrEqual(-0.5);
  expect(c.right, `${what}: it and its ring are inside the grid's right edge`).toBeGreaterThanOrEqual(-0.5);
  expect(c.bottom, `${what}: it and its ring are above the grid's bottom edge`).toBeGreaterThanOrEqual(-0.5);
  expect(c.hit, `${what}: nothing is drawn over it`).toEqual({ leftCentre: true, topCentre: true, centre: true });
}

const pct = (hidden: number) => `${Math.round(hidden * 100)}%`;

for (const size of [
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
  { width: 390, height: 844 },
]) {
  test(`UI-02: at ${size.width} a slot focused while partly under the slot times or past the right edge ends clear of both`, async ({
    page,
  }) => {
    const grid = await dayGrid(page, size);
    expect(await grid.evaluate((el) => el.scrollWidth - el.clientWidth), "the grid scrolls sideways at this width").toBeGreaterThan(0);
    const row = grid.locator("tbody tr[data-slot]").nth(3);
    const slots = row.locator("td :is(a, button)");
    const n = await slots.count();
    expect(n, "a slot per doctor").toBeGreaterThan(3);

    // Every slot of the row in turn, 80% of it scrolled under the slot times
    // where the grid scrolls that far, else 80% past the right edge (the last
    // doctors' slots never reach the slot times).
    const count = { times: 0, right: 0 };
    for (let i = 0; i < n; i++) {
      const at = await focusPartlyHidden(page, slots, i, n, ["times", "right"]);
      if (forced(at.hidden)) count[at.side as "times" | "right"]++;
      const where = at.side === "times" ? "under the slot times" : "past the right edge";
      await expectClear(slots.nth(i), `slot ${i + 1} of ${n}, focused ${pct(at.hidden)} ${where}`);
    }
    expect(count.times, "slots focused 70-90% under the slot times").toBeGreaterThan(0);
    expect(count.right, "slots focused 70-90% past the right edge").toBeGreaterThan(0);

    // And back along the row with Shift+Tab from the last doctor's slot, as
    // the front desk does: each slot ends clear as the grid scrolls sideways.
    await grid.evaluate((el) => (el.scrollLeft = 0));
    await slots.last().focus();
    for (let i = n - 2; i >= 0; i--) {
      await page.keyboard.press("Shift+Tab");
      await expect(slots.nth(i)).toBeFocused();
      await settled(page);
      await expectClear(slots.nth(i), `walking back, slot ${i + 1} of ${n}`);
    }
  });

  test(`UI-02: at ${size.width} a slot focused while partly under the header rows or below the bottom edge ends clear of both`, async ({
    page,
  }) => {
    const grid = await dayGrid(page, size);
    expect(await grid.evaluate((el) => el.scrollHeight - el.clientHeight), "the grid scrolls down at this width").toBeGreaterThan(0);
    const rows = grid.locator("tbody tr[data-slot]");
    const total = await rows.count();

    // Every slot of an early row with 80% of it under the header rows, and of
    // a late row with 80% of it below the bottom edge.
    for (const [side, row] of [
      ["head", rows.nth(5)],
      ["bottom", rows.nth(total - 6)],
    ] as const) {
      const slots = row.locator("td :is(a, button)");
      const n = await slots.count();
      expect(n, "a slot per doctor").toBeGreaterThan(3);
      for (let i = 0; i < n; i++) {
        const at = await focusPartlyHidden(page, slots, i, n, [side]);
        const where = side === "head" ? "under the header rows" : "below the bottom edge";
        expect(forced(at.hidden), `slot ${i + 1} of ${n} put ${pct(at.hidden)} ${where} (70-90%)`).toBe(true);
        await expectClear(slots.nth(i), `slot ${i + 1} of ${n}, focused ${pct(at.hidden)} ${where}`);
      }
    }

    // Up a row: Shift+Tab from a row's first slot goes to the previous row's
    // last, which is 80% under the header rows and, at the grid's left end,
    // past the right edge too.
    const prev = rows.nth(5).locator("td :is(a, button)");
    const next = rows.nth(6).locator("td :is(a, button)");
    await grid.evaluate((el) => (el.scrollLeft = 0));
    await focusQuietly(page, next.first());
    await grid.evaluate((el) => (el.scrollLeft = 0));
    const hidden = await place(prev.last(), "head", 0.8, false);
    expect(forced(hidden), `the previous row's last slot put ${pct(hidden)} under the header rows (70-90%)`).toBe(true);
    await page.keyboard.press("Shift+Tab");
    await expect(prev.last()).toBeFocused();
    await settled(page);
    await expectClear(prev.last(), "up a row, the previous row's last slot");
  });
}

/**
 * True when a slot and its ring are well inside the visible part of the grid
 * (6px beyond the ring on every side, more than the air kept by the
 * correction) and inside the grid's scroll padding: neither the browser nor
 * anything else has a reason to scroll when it takes focus.
 */
function wellInView(c: Awaited<ReturnType<typeof clearance>>): boolean {
  return Math.min(c.times, c.head, c.right, c.bottom) >= 6 && c.padding.left >= 0 && c.padding.top >= 0;
}

for (const size of [
  { width: 2560, height: 1080 },
  { width: 3440, height: 1440 },
]) {
  test(`UI-02: on a large display at ${size.width} (the page zoomed) a focused slot moves the grid only as far as it must`, async ({
    page,
  }) => {
    const grid = await dayGrid(page, size);
    const zoom = await page.evaluate(() => Number(getComputedStyle(document.documentElement).zoom));
    expect(zoom, "the page is zoomed at this width").toBeGreaterThan(1);
    // A smaller grid box, so that it scrolls both ways whatever the number of
    // doctors and slots, and fits in the window.
    await grid.evaluate((el) => {
      el.style.width = "720px";
      el.style.maxHeight = "520px";
    });
    expect(
      await grid.evaluate((el) => [el.scrollWidth > el.clientWidth, el.scrollHeight > el.clientHeight]),
      "the grid scrolls both ways"
    ).toEqual([true, true]);
    const rows = grid.locator("tbody tr[data-slot]");
    const total = await rows.count();
    const row = rows.nth(3).locator("td :is(a, button)");
    const n = await row.count();

    // A slot already well in view, ring included, takes focus where it is:
    // each slot along a row with Tab, and slot 3 of each row down the grid,
    // with the grid at its start. Those near the right and bottom edges too.
    const still = { along: 0, alongNearEdge: 0, down: 0, downNearEdge: 0 };
    for (let i = 1; i < n; i++) {
      await focusQuietly(page, row.nth(i - 1));
      await grid.evaluate((el) => el.scrollTo(0, 0));
      const c = await clearance(row.nth(i));
      if (!wellInView(c)) continue;
      const before = await scrollOf(grid);
      await page.keyboard.press("Tab");
      await expect(row.nth(i)).toBeFocused();
      await settled(page);
      expect(await scrollOf(grid), `slot ${i + 1} of ${n}, ${c.right.toFixed(1)}px inside the right edge, leaves the grid where it is`).toEqual(
        before
      );
      still.along++;
      if (c.right < c.size.width / 6) still.alongNearEdge++;
    }
    for (let r = 0; r < total; r++) {
      const slots = rows.nth(r).locator("td :is(a, button)");
      await focusQuietly(page, slots.nth(1));
      await grid.evaluate((el) => el.scrollTo(0, 0));
      const c = await clearance(slots.nth(2));
      if (c.bottom < 0) break; // this row and the rest are below the grid's edge
      if (!wellInView(c)) continue;
      const before = await scrollOf(grid);
      await page.keyboard.press("Tab");
      await expect(slots.nth(2)).toBeFocused();
      await settled(page);
      expect(await scrollOf(grid), `row ${r + 1}, ${c.bottom.toFixed(1)}px above the bottom edge, leaves the grid where it is`).toEqual(before);
      still.down++;
      if (c.bottom < c.size.height / 6) still.downNearEdge++;
    }
    expect(still.along, "slots along the row focused in place").toBeGreaterThan(2);
    expect(still.alongNearEdge, "one of them in the last sixth of the grid's width").toBeGreaterThan(0);
    expect(still.down, "rows focused in place").toBeGreaterThan(2);
    expect(still.downNearEdge, "one of them in the last sixth of the grid's height").toBeGreaterThan(0);

    // A slot 80% hidden past the right edge, under the slot times or below
    // the bottom edge ends just clear of it (its ring and a little air), not
    // scrolled on past where it needs to be.
    for (const [side, slots, i] of [
      ["right", row, n - 1],
      ["times", row, 2],
      ["bottom", rows.nth(total - 6).locator("td :is(a, button)"), 2],
    ] as const) {
      const at = await focusPartlyHidden(page, slots, i, await slots.count(), [side]);
      const what = `slot ${i + 1} put ${pct(at.hidden)} ${side === "times" ? "under the slot times" : `past the ${side} edge`}`;
      expect(forced(at.hidden), `${what} (70-90%)`).toBe(true);
      await expectClear(slots.nth(i), what);
      const c = await clearance(slots.nth(i));
      expect(c[side], `${what} ends ${c[side].toFixed(1)}px clear, no further than it must`).toBeLessThanOrEqual(8);
    }
  });
}

for (const size of [
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
]) {
  test(`UI-02: at ${size.width} coming back to the window leaves the grid where it was scrolled`, async ({ page }) => {
    const grid = await dayGrid(page, size);
    const slots = grid.locator("tbody tr[data-slot]").nth(3).locator("td :is(a, button)");
    const n = await slots.count();
    const i = 2;

    // A slot taken from the keyboard, then the grid scrolled away from it (a
    // wheel or touch scroll does not move focus) until 80% of it is under the
    // slot times.
    await focusQuietly(page, slots.nth(i + 1));
    await page.keyboard.press("Shift+Tab");
    await expect(slots.nth(i)).toBeFocused();
    await settled(page);
    const hidden = await place(slots.nth(i), "times", 0.8);
    expect(forced(hidden), `the focused slot scrolled ${pct(hidden)} under the slot times (70-90%)`).toBe(true);
    await settled(page);
    const away = await scrollOf(grid);

    // Another window or tab, then back. Chromium sends blur and focusout to
    // the focused element and blur to the window as it loses focus, and on
    // the way back focus to the window, then focus and focusin again to the
    // element that still has focus. Headless Chromium never loses focus, so
    // those events are sent here, in that order.
    await slots.nth(i).evaluate((el) => {
      el.dispatchEvent(new FocusEvent("blur"));
      el.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
      window.dispatchEvent(new FocusEvent("blur"));
    });
    await settled(page);
    await slots.nth(i).evaluate((el) => {
      window.dispatchEvent(new FocusEvent("focus"));
      el.dispatchEvent(new FocusEvent("focus"));
      el.dispatchEvent(new FocusEvent("focusin", { bubbles: true, composed: true }));
    });
    await settled(page);
    await expect(slots.nth(i)).toBeFocused();
    expect(await scrollOf(grid), "the grid stays where it was scrolled").toEqual(away);

    // Keyboard focus after that is kept clear as before.
    const at = await focusPartlyHidden(page, slots, i - 1, n, ["times"]);
    expect(forced(at.hidden), `slot ${i} put ${pct(at.hidden)} under the slot times (70-90%)`).toBe(true);
    await expectClear(slots.nth(i - 1), `after coming back, slot ${i} focused ${pct(at.hidden)} under the slot times`);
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
