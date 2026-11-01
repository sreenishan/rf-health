import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";

/**
 * UI review Batch 1b, layout fixes at the target widths (presentation only):
 *
 *  UI-02  The Appointments day grid shows its first session band and the
 *         9:00 am row: the header rows stick to the top of the grid box (its
 *         own scroller) instead of being drawn over the first rows, and the
 *         slot times stay in view when the grid scrolls sideways; a slot that
 *         takes keyboard focus is scrolled clear of them. Department names
 *         stay on one line (cut short, full name kept), so the doctors' row
 *         never covers them and the grid never scrolls past the table.
 *         From the Appointments redesign (owner, 21 Oct 2026: "never
 *         squeezed unreadable columns" on a phone) the grid is drawn from
 *         768px; on a phone the day is the By consultant agenda, every free
 *         slot a link (tests/appointments-redesign.spec.ts). The 390 cases
 *         here are therefore taken at 768, the narrowest width with a grid.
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
  { width: 768, height: 1024 },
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
  { width: 768, height: 1024 },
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

/*
 * UI-02, the department row of the pinned header. The grid's header is two
 * pinned rows: row 1 the departments, one line (22px) high, and row 2 the
 * doctors, pinned where row 1 ends. A department's name stays on one line in
 * its cell, cut short with an ellipsis where its columns are too narrow for
 * it, with its full name as the cell's title and accessible name. Wrapped, it
 * made row 1 taller while row 2 stayed pinned 22px down, so once the grid was
 * scrolled down row 2 was drawn over the name's second line; and a one-word
 * name wider than its columns at the end of the row (CARDIOLOGY, a
 * one-doctor department) ran past the table, so the grid scrolled sideways
 * onto a blank strip.
 *
 * Checked as the page draws the grid (12 doctor columns on a fresh copy, 15
 * or more once the suite has added consultants); then, whatever the data,
 * with the doctor columns narrowed until every department's name is longer
 * than its columns, as enough doctors would make them (the grid box no wider
 * than the table); and with larger header text, as a browser's minimum font
 * size gives, where one line of row 1 is taller than 22px and row 2 must
 * still start where it ends.
 */

const HEADER_WIDTHS = [
  { width: 1440, height: 900 },
  { width: 1280, height: 800 },
  { width: 1024, height: 768 },
  { width: 768, height: 1024 },
];

/** Row 1's height at the default text size, in CSS px: one line of department names. */
const ROW_ONE = 22;

/**
 * The department row as drawn with the grid scrolled down (both header rows
 * pinned), in the grid's CSS px: each department cell's text, title, how many
 * lines its name takes, its height with one line of it, how far its content
 * runs past the cell and whether the name is cut short; row 1's height; how far row 1's bottom is below row 2's top
 * (`overlap`: positive when row 2 is drawn over row 1, negative for a gap);
 * and the grid's scroll width beside the table's width.
 */
async function departmentRow(grid: Locator) {
  return grid.evaluate((node) => {
    const el = node as HTMLElement;
    // Window px per CSS px of the grid (the page's zoom on large displays).
    const z = el.getBoundingClientRect().width / el.offsetWidth;
    const table = el.querySelector("table")!;
    const [one, two] = Array.from(el.querySelectorAll("thead tr"));
    el.scrollTop = Math.min(240, el.scrollHeight - el.clientHeight);
    const departments = Array.from(one.querySelectorAll<HTMLElement>('th[scope="colgroup"]'), (th) => {
      // The lines the name takes: the distinct tops of its text's boxes.
      const tops: number[] = [];
      const walk = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
      for (let t = walk.nextNode(); t; t = walk.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(t);
        for (const r of Array.from(range.getClientRects())) if (r.width > 0) tops.push(r.top / z);
      }
      tops.sort((a, b) => a - b);
      const label = (th.firstElementChild as HTMLElement | null) ?? th;
      const style = getComputedStyle(label);
      const cell = getComputedStyle(th);
      return {
        text: th.textContent?.trim() ?? "",
        title: th.getAttribute("title"),
        lines: tops.filter((top, i) => i === 0 || top - tops[i - 1] > 4).length,
        // The cell's height with one line of the name: its line, padding and borders.
        oneLine:
          (parseFloat(style.lineHeight) || 0) +
          parseFloat(cell.paddingTop) +
          parseFloat(cell.paddingBottom) +
          parseFloat(cell.borderTopWidth) +
          parseFloat(cell.borderBottomWidth),
        spill: th.scrollWidth - th.clientWidth,
        // Shown cut short: longer than its box, which ends it with an ellipsis.
        cut: label.scrollWidth > label.clientWidth && style.textOverflow === "ellipsis",
      };
    });
    const bottom = (row: Element) => Math.max(...Array.from(row.children, (c) => c.getBoundingClientRect().bottom));
    const top = (row: Element) => Math.min(...Array.from(row.children, (c) => c.getBoundingClientRect().top));
    return {
      columns: two.querySelectorAll('th[scope="col"]').length,
      scrolled: el.scrollTop,
      rowOne: one.getBoundingClientRect().height / z,
      overlap: (bottom(one) - top(two)) / z,
      scrollWidth: el.scrollWidth,
      tableWidth: table.getBoundingClientRect().width / z,
      departments,
    };
  });
}

const escapeRx = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every department name on one line in its cell, with its full name as the
 * cell's title and accessible name; row 2 starting where row 1 ends; nothing
 * past the table. Soft checks, so a failure reports every one that fails.
 */
async function expectDepartmentRow(grid: Locator, what: string) {
  const h = await departmentRow(grid);
  expect(h.scrolled, `${what}: the grid is scrolled down, both header rows pinned`).toBeGreaterThan(0);
  expect(h.departments.length, `${what}: a department row`).toBeGreaterThan(0);
  const cells = grid.locator("thead tr").first().locator('th[scope="colgroup"]');
  expect(await cells.count(), `${what}: every department cell keeps scope="colgroup"`).toBe(h.departments.length);
  const oneLine = Math.max(ROW_ONE, ...h.departments.map((d) => d.oneLine));
  expect.soft(h.rowOne, `${what}: row 1 is one line high (${oneLine}px)`).toBeLessThanOrEqual(oneLine + 0.5);
  expect.soft(h.overlap, `${what}: row 1's bottom is at or above row 2's top (row 2 never drawn over it)`).toBeLessThanOrEqual(0.5);
  expect.soft(h.overlap, `${what}: row 2 starts where row 1 ends (no gap between them)`).toBeGreaterThanOrEqual(-0.5);
  expect
    .soft(h.scrollWidth, `${what}: the grid scrolls no further than the table's ${h.tableWidth}px (no blank strip)`)
    .toBeLessThanOrEqual(h.tableWidth + 1);
  for (const [i, d] of h.departments.entries()) {
    expect(d.text, `${what}: department ${i + 1} has a name`).not.toBe("");
    expect.soft(d.lines, `${what}: ${d.text} takes one line`).toBe(1);
    expect.soft(d.spill, `${what}: ${d.text} stays inside its cell`).toBeLessThanOrEqual(1);
    expect.soft(d.title, `${what}: ${d.text}'s cell carries its full name as its title`).toBe(d.text);
    await expect
      .soft(cells.nth(i), `${what}: ${d.text}'s cell is named by its full name`)
      .toHaveAccessibleName(new RegExp(`^${escapeRx(d.text)}$`, "i"), { timeout: 2_000 });
  }
  return h;
}

for (const size of HEADER_WIDTHS) {
  test(`UI-02: at ${size.width} the department names stay on one line under the pinned header, inside the table`, async ({
    page,
  }) => {
    const grid = await dayGrid(page, size);
    const h = await expectDepartmentRow(grid, `as drawn at ${size.width}`);
    test.info().annotations.push({ type: "doctor columns", description: String(h.columns) });
  });

  test(`UI-02: at ${size.width} department names longer than their columns stay on one line, cut short, inside the table`, async ({
    page,
  }) => {
    const grid = await dayGrid(page, size);
    // The doctor columns narrowed to 1px less than the widest at which any
    // department's name, on one line from its cell's left border and padding,
    // ends inside its cell: every name is then longer than its columns (and
    // the last runs past the table unless it is cut short). The grid box is
    // made no wider than the table.
    const narrowed = await grid.evaluate((node) => {
      const el = node as HTMLElement;
      const table = el.querySelector("table")!;
      const [one, two] = Array.from(el.querySelectorAll("thead tr"));
      const slotColumn = (two.firstElementChild as HTMLElement).offsetWidth;
      const doctors = two.querySelectorAll('th[scope="col"]');
      const fits = Array.from(one.querySelectorAll<HTMLTableCellElement>('th[scope="colgroup"]'), (th) => {
        const probe = document.createElement("span");
        probe.textContent = th.textContent;
        probe.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
        th.appendChild(probe);
        const natural = probe.offsetWidth;
        probe.remove();
        return (natural + th.clientLeft + parseFloat(getComputedStyle(th).paddingLeft)) / th.colSpan;
      });
      const now = (doctors[0] as HTMLElement).offsetWidth;
      const column = Math.min(Math.floor(Math.min(...fits)) - 1, now);
      const width = slotColumn + doctors.length * column;
      table.style.minWidth = "0px";
      table.style.width = `${width}px`;
      if (el.clientWidth > width) el.style.width = `${width + el.offsetWidth - el.clientWidth}px`;
      return { column, doctors: doctors.length, width };
    });
    expect(narrowed.column, "a doctor column keeps some width").toBeGreaterThan(0);
    await settled(page);
    await settled(page);
    const what = `${narrowed.doctors} doctor columns ${narrowed.column}px wide (every name longer than its columns) at ${size.width}`;
    const h = await expectDepartmentRow(grid, what);
    for (const d of h.departments) expect.soft(d.cut, `${what}: ${d.text} is cut short with an ellipsis`).toBe(true);
  });
}

for (const size of [HEADER_WIDTHS[0], HEADER_WIDTHS[2], HEADER_WIDTHS[3]]) {
  test(`UI-02: at ${size.width} with larger header text, row 2 still starts where row 1's one line ends`, async ({ page }) => {
    const grid = await dayGrid(page, size);
    // As a browser's minimum font size of 20px would draw the header text.
    await page.addStyleTag({ content: "[data-day-grid] thead th, [data-day-grid] thead th * { font-size: 20px !important; }" });
    await settled(page);
    await settled(page);
    const h = await expectDepartmentRow(grid, `with 20px header text at ${size.width}`);
    expect(h.rowOne, "one line of the larger text makes row 1 taller than 22px").toBeGreaterThan(ROW_ONE + 2);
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
