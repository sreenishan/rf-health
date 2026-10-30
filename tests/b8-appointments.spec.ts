import { expect, test, type Page } from "@playwright/test";
import { SIDEBAR_COOKIE } from "../src/lib/shell";
import { daysFromNow, isoDay, signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Batch 8, Appointments (owner-approved):
 *
 *  - A1. The Consulting Day has a department filter, the booking form's chips
 *    ("All departments" and one per department), driven by `?dept=`. With no
 *    filter the board is unchanged; a department narrows the timetable to its
 *    consultants, and a department whose columns fit the card does not scroll
 *    sideways, even at 1024 with the labelled rail kept open. Today, previous,
 *    next and Go keep the department.
 *  - A2. The Week view is a timetable only in a card wide enough for its seven
 *    days beside a classic scrollbar with 12px to spare; in a narrower card
 *    (768, 1024 with the rail kept open, a phone) it is the day-by-day agenda,
 *    and nothing scrolls or is clipped sideways, the card included (the 4px
 *    clip box at 390).
 *
 * READ ONLY: sign-ins and page views.
 */

const QUIET = isoDay(daysFromNow(45));
const HEIGHT = 900;
/** The timetable's slot-time column and a doctor's narrowest column (day-grid.tsx TIME_COL, COL_MIN). */
const TIME_COL = 62;
const COL_MIN = 128;

/** Keeps the labelled rail open (the saved choice "expanded"), the narrowest card a laptop gives. */
async function railOpen(page: Page) {
  await page.context().addCookies([{ name: SIDEBAR_COOKIE, value: "0", url: new URL(page.url()).origin }]);
}

const sideways = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => ({
    hidden: el.scrollWidth - el.clientWidth,
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));

test("A1: the Consulting Day's department chips narrow the board and keep their place", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.setViewportSize({ width: 1440, height: HEIGHT });
  await page.goto(`/appointments?date=${QUIET}`);

  const filter = page.getByRole("navigation", { name: "Department" });
  const chips = filter.getByRole("link");
  test.skip((await chips.count()) < 3, "the demo data has one department");

  // No filter: "All departments" is the current chip and the board has every consultant.
  const all = filter.getByRole("link", { name: "All departments", exact: true });
  await expect(all).toHaveAttribute("aria-current", "true");
  expect(await all.getAttribute("href")).toBe(`/appointments?date=${QUIET}`);
  const columns = page.locator('[data-day-grid] thead th[scope="col"]');
  const everyone = await columns.count();

  // A department: its chip links to the same day with ?dept=, and the board shows only its consultants.
  const chip = chips.nth(1);
  const dept = (await chip.getAttribute("aria-label")) ?? "";
  expect(await chip.getAttribute("href")).toBe(`/appointments?${new URLSearchParams({ date: QUIET, dept })}`);
  await chip.click();
  await page.waitForURL((u) => u.searchParams.get("dept") === dept && u.searchParams.get("date") === QUIET);
  await expect(filter.getByRole("link", { name: dept, exact: true })).toHaveAttribute("aria-current", "true");
  const titles = await columns.evaluateAll((ths) => ths.map((th) => th.getAttribute("title") ?? ""));
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.length).toBeLessThan(everyone);
  for (const t of titles) expect(t).toContain(` · ${dept}`);

  // Previous, next, Today and Go keep the department.
  for (const name of ["Previous day", "Next day"]) {
    const href = await page.getByRole("link", { name }).getAttribute("href");
    expect(new URL(href!, page.url()).searchParams.get("dept"), name).toBe(dept);
  }
  const today = await page.getByRole("link", { name: "Today", exact: true }).getAttribute("href");
  expect(new URL(today!, page.url()).searchParams.get("dept")).toBe(dept);
  const next = isoDay(daysFromNow(46));
  await page.getByLabel("Schedule date").fill(next);
  await page.getByRole("button", { name: "Go", exact: true }).click();
  await page.waitForURL((u) => u.searchParams.get("date") === next && u.searchParams.get("dept") === dept);

  // An unknown department shows the whole board, as with no filter.
  await page.goto(`/appointments?date=${QUIET}&dept=No+such+department`);
  await expect(filter.getByRole("link", { name: "All departments", exact: true })).toHaveAttribute("aria-current", "true");
  expect(await columns.count()).toBe(everyone);
});

test("A1: a department whose consultants fit the card does not scroll sideways (1024 with the rail open, 1280)", async ({ page }) => {
  await signInAs(page, "front_desk");
  const problems: string[] = [];
  let checked = 0;
  for (const [width, open] of [
    [1024, true],
    [1280, false],
  ] as const) {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto(`/appointments?date=${QUIET}`);
    await page.context().clearCookies({ name: SIDEBAR_COOKIE });
    if (open) await railOpen(page);
    await page.reload();
    await pageShown(page);
    const hrefs = await page
      .getByRole("navigation", { name: "Department" })
      .getByRole("link")
      .evaluateAll((as) => as.slice(1).map((a) => a.getAttribute("href") ?? ""));
    for (const href of hrefs) {
      await page.goto(href);
      await pageShown(page);
      const n = await page.locator('[data-day-grid] thead th[scope="col"]').count();
      const box = await page.locator("[data-day-grid]").evaluate((g) => g.clientWidth);
      const r = await sideways(page, "[data-day-grid]");
      if (r.page > 1) problems.push(`${href} at ${width}: the page scrolls sideways by ${r.page}px`);
      // Only a department whose narrowest columns fit, with 12px to spare, is held to no sideways scroll.
      if (TIME_COL + n * COL_MIN + 12 > box) continue;
      checked += 1;
      if (r.hidden > 1) problems.push(`${href} at ${width}${open ? " (rail open)" : ""}: ${n} consultants scroll sideways by ${r.hidden}px`);
    }
  }
  test.skip(checked === 0, "no department in the demo data fits the card");
  expect(problems).toEqual([]);
});

test("A2: the Week view is the agenda below its timetable width, the timetable from 1024; nothing sideways", async ({ page }) => {
  await signInAs(page, "front_desk");
  const card = 'section[aria-label^="Week of"]';
  const problems: string[] = [];
  for (const [width, open, table] of [
    [390, false, false],
    [768, false, false],
    [1024, true, false],
    [1024, false, true],
    [1280, true, true],
    [1440, false, true],
  ] as const) {
    await page.setViewportSize({ width, height: HEIGHT });
    await page.goto("/appointments?view=week");
    await page.context().clearCookies({ name: SIDEBAR_COOKIE });
    if (open) await railOpen(page);
    await page.reload();
    await pageShown(page);
    const at = `${width}${open ? " (rail open)" : ""}`;
    if (table) {
      await expect(page.locator("[data-week-grid]"), `the timetable at ${at}`).toBeVisible();
      await expect(page.locator(`${card} > ol`), `no agenda at ${at}`).toBeHidden();
      const r = await sideways(page, "[data-week-grid]");
      if (r.hidden > 1) problems.push(`week at ${at}: the timetable scrolls sideways by ${r.hidden}px`);
    } else {
      await expect(page.locator("[data-week-grid]"), `no timetable at ${at}`).toBeHidden();
      await expect(page.locator(`${card} > ol`), `the agenda at ${at}`).toBeVisible();
    }
    const c = await sideways(page, card);
    if (c.hidden > 0) problems.push(`week at ${at}: the card clips ${c.hidden}px sideways`);
    if (c.page > 1) problems.push(`week at ${at}: the page scrolls sideways by ${c.page}px`);
  }
  expect(problems).toEqual([]);
});
