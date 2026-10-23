import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";

/**
 * Wave 7, track 3: Reports & MIS (/reports) on the shared design system, in
 * the browser. The source half (and the pure tick rules) is
 * tests/reports-rules.spec.ts.
 *
 * Read-only: it signs in with the one-click Administrator card and only GETs
 * pages, so it is safe against a database mid-walkthrough. Nothing here
 * depends on what the demo data holds: a panel that is empty draws its empty
 * state, and the checks below read only what is always drawn.
 *
 *   - UI-51: every daily chart is at least 64px tall (72 by design), keeps a
 *     hover title on each day's bar, and prints one tick per day for the
 *     default seven days (weekday names); a count's per-day values add up to
 *     its total; the caption under a chart is 11px.
 *   - The "as of now" readings sit in one card of six, stamped with the time;
 *     the period presets are one "Period" navigation with exactly one current
 *     link; no page breadcrumb (the header's is the only one).
 *   - At 1440 and 390px, for 7 and 90 days, the page never scrolls sideways.
 */

async function signInAsAdmin(page: Page) {
  await page.goto("/login");
  await page.getByRole("button", { name: /, Administrator$/ }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

/** Every daily chart on the screen: one image each, named "<total> across <n> days". */
const charts = (page: Page): Locator => page.getByRole("img", { name: /^-?\d+ across \d+ days$/ });

async function noSidewaysScroll(page: Page, what: string) {
  const { sw, cw } = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth,
    cw: document.documentElement.clientWidth,
  }));
  expect(sw, `${what}: no horizontal page overflow`).toBeLessThanOrEqual(cw + 1);
}

for (const vp of [
  { name: "desktop", width: 1440, height: 900 },
  { name: "phone", width: 390, height: 844 },
] as const) {
  test.describe(`Reports & MIS @ ${vp.name} ${vp.width}px`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test.beforeEach(async ({ page }) => {
      await signInAsAdmin(page);
    });

    test("UI-51: the daily charts are tall, titled per day, and ticked under every day", async ({ page }) => {
      await page.goto("/reports");
      await pageShown(page);

      // Census (admissions, discharges) and OPD footfall are always drawn; revenue, lab and radiology when they hold data.
      const all = charts(page);
      expect(await all.count()).toBeGreaterThanOrEqual(3);

      for (let i = 0; i < (await all.count()); i++) {
        const chart = all.nth(i);
        const name = (await chart.getAttribute("aria-label")) ?? "";
        const [, total, days] = name.match(/^(-?\d+) across (\d+) days$/) ?? [];
        expect(Number(days), name).toBe(7);

        const box = await chart.boundingBox();
        expect(box?.height ?? 0, `${name}: the chart is at least 64px tall`).toBeGreaterThanOrEqual(64);

        // Each day keeps its bar and its hover title.
        await expect(chart.locator(":scope > span[title]")).toHaveCount(7);

        // One tick per day under the chart, hidden from screen readers (they repeat the titles).
        const ticks = chart.locator("xpath=following-sibling::div[1]");
        await expect(ticks).toHaveAttribute("aria-hidden", "true");
        const columns = await ticks.evaluate((row) =>
          [...row.children].map((col) => [...col.children].map((c) => (c.textContent ?? "").trim()))
        );
        expect(columns, name).toHaveLength(7);
        const days7 = columns.map((c) => c[c.length - 1]);
        for (const d of days7) expect(d, `${name}: a weekday under each bar`).toMatch(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/);
        expect(new Set(days7).size, `${name}: seven different days`).toBe(7);

        // A count prints each day's value above its day, and they add up to the chart's total.
        // (Billed per day is an amount: its values stay in the titles.)
        if (columns.every((c) => c.length === 2)) {
          const sum = columns.reduce((a, c) => a + Number(c[0]), 0);
          expect(sum, `${name}: the printed values add up`).toBe(Number(total));
        }
      }

      // The caption under a chart is 11px (UI-51, from 10.5px).
      const caption = page.getByText(/^OPD visits per day · /);
      await expect(caption).toBeVisible();
      expect(await caption.evaluate((el) => getComputedStyle(el).fontSize)).toBe("11px");
    });

    test("one card of six readings as of now, one Period navigation, no page breadcrumb", async ({ page }) => {
      await page.goto("/reports");
      await pageShown(page);

      const now = page.getByRole("region", { name: "As of now" });
      await expect(now).toBeVisible();
      await expect(now.locator(".microlabel")).toHaveText([
        "Inpatients Now",
        "Occupancy",
        "Admissions Today",
        "Discharges Today",
        "Avg Length of Stay",
        "Current Stays",
      ]);
      await expect(now).toContainText(/As of \d{1,2}:\d{2}/);
      // Occupancy is announced in words, never by colour alone.
      await expect(now.getByRole("img")).toHaveAccessibleName(/^(nothing to show|.+ of \d+)$/);

      const period = page.getByRole("navigation", { name: "Period" });
      await expect(period.getByRole("link")).toHaveCount(4);
      await expect(period.locator('a[aria-current="page"]')).toHaveCount(1);
      await expect(period.getByRole("link", { name: "7 days" })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);

      // The custom dates stay a plain GET form with Apply.
      const form = page.locator('form[method="get"][action="/reports"]');
      await expect(form.locator('input[name="from"]')).toBeVisible();
      await expect(form.locator('input[name="to"]')).toBeVisible();
      await expect(form.getByRole("button", { name: "Apply" })).toBeVisible();

      await noSidewaysScroll(page, "/reports, 7 days");
    });

    test("90 days still fits: ticks thin out and the latest day is labelled", async ({ page }) => {
      await page.goto("/reports");
      await pageShown(page);
      const href = await page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "90 days" }).getAttribute("href");
      await page.goto(href ?? "/reports");
      await pageShown(page);
      await expect(page.getByRole("navigation", { name: "Period" }).getByRole("link", { name: "90 days" })).toHaveAttribute(
        "aria-current",
        "page"
      );

      const chart = charts(page).first();
      await expect(chart).toHaveAccessibleName(/ across 90 days$/);
      await expect(chart.locator(":scope > span[title]")).toHaveCount(90);
      const labels = await chart
        .locator("xpath=following-sibling::div[1]")
        .evaluate((row) => [...row.children].map((col) => (col.lastElementChild?.textContent ?? "").trim()));
      const shown = labels.filter((l) => /^\d+$/.test(l));
      expect(shown.length).toBeGreaterThanOrEqual(8);
      expect(shown.length).toBeLessThanOrEqual(11);
      expect(labels[labels.length - 1]).toMatch(/^\d+$/);

      await noSidewaysScroll(page, "/reports, 90 days");
    });
  });
}
