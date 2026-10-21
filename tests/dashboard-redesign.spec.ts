import { expect, test, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";

/**
 * The redesigned dashboard keeps its behaviour (Oct 2026 redesign).
 *
 * Read-only: it signs in with the one-click cards and only GETs pages.
 *
 *   - every link on the dashboard opens a screen (no 404, no error page);
 *   - the Right now cards open the screens they did before;
 *   - each period preset and the custom From/To form set the period in the
 *     URL and mark the matching preset as current;
 *   - "Show the N longest" opens and closes from the keyboard;
 *   - no page-level horizontal scroll from a phone to a 4K screen;
 *   - roles without the dashboard still do not get it, and keep their header.
 */

async function signIn(page: Page, role: string) {
  await page.goto("/login");
  await page.getByRole("button", { name: new RegExp(`, ${role}$`) }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

const period = (page: Page) => page.getByRole("navigation", { name: "Period" });

test("every link on the dashboard opens a screen", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, "Administrator");
  await page.goto("/dashboard");
  await pageShown(page);
  const hrefs = await page
    .locator("main a[href^='/']")
    .evaluateAll((as) => [...new Set(as.map((a) => (a as HTMLAnchorElement).getAttribute("href")!))]);
  expect(hrefs.length).toBeGreaterThan(15);
  for (const href of hrefs) {
    const res = await page.request.get(href);
    expect(res.status(), href).toBeLessThan(400);
  }
});

test("the Right now cards and the welcome actions open the same screens as before", async ({ page }) => {
  await signIn(page, "Administrator");
  await page.goto("/dashboard");
  await pageShown(page);
  const expected: Record<string, RegExp> = {
    "beds-occupied": /^\/beds$/,
    "beds-free": /^\/beds$/,
    "admission-requests": /^\/admissions$/,
    "opd-waiting": /^\/opd$/,
    "theatre-today": /^\/surgeries\?tab=scheduled&from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
    "casualty-waiting": /^\/emergency$/,
  };
  for (const [figure, href] of Object.entries(expected)) {
    await expect(page.locator(`a[data-figure="${figure}"]`), figure).toHaveAttribute("href", href);
  }
  const main = page.locator("main");
  await expect(main.getByRole("link", { name: "Register Patient" }).first()).toHaveAttribute("href", "/patients/new");
  await expect(main.getByRole("link", { name: "Reports & MIS" }).first()).toHaveAttribute(
    "href",
    /^\/reports\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/
  );
});

test("each period preset sets the period and is marked current", async ({ page }) => {
  await signIn(page, "Administrator");
  await page.goto("/dashboard");
  await pageShown(page);
  for (const label of ["Yesterday", "7 days", "30 days", "Today"]) {
    const link = period(page).getByRole("link", { name: label });
    const href = (await link.getAttribute("href")) ?? "";
    await link.click();
    await page.waitForURL((u) => `${u.pathname}${u.search}${u.hash}` === href);
    await expect(period(page).getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
    await expect(period(page).locator("[aria-current]")).toHaveCount(1);
  }
});

test("the custom From/To form applies a period", async ({ page }) => {
  await signIn(page, "Administrator");
  await page.goto("/dashboard");
  await pageShown(page);
  const week = new URL((await period(page).getByRole("link", { name: "7 days" }).getAttribute("href")) ?? "", "http://x");
  const from = week.searchParams.get("from")!;
  const to = week.searchParams.get("to")!;
  const form = page.getByRole("form", { name: "Custom period" });
  await form.locator("input[name=from]").fill(from);
  await form.locator("input[name=to]").fill(to);
  await form.getByRole("button", { name: "Apply" }).click();
  await page.waitForURL((u) => u.searchParams.get("from") === from && u.searchParams.get("to") === to);
  await expect(period(page).getByRole("link", { name: "7 days" })).toHaveAttribute("aria-current", "page");
  await expect(page.locator("input[name=from]")).toHaveValue(from);
  await expect(page.locator("input[name=to]")).toHaveValue(to);
});

test("'Show the N longest' opens and closes from the keyboard", async ({ page }) => {
  await signIn(page, "Administrator");
  await page.goto("/dashboard");
  await pageShown(page);
  const summary = page.locator("main details > summary").first();
  test.skip((await summary.count()) === 0, "no grouped alert with a list behind it in this data");
  const details = page.locator("main details").first();
  await expect(details).not.toHaveAttribute("open", "");
  await expect(summary).toHaveText(/^(Show the \d+ longest|Show who)$/, { useInnerText: true });
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(details).toHaveAttribute("open", "");
  await expect(summary).toHaveText(/^(Hide the \d+ longest|Hide who)$/, { useInnerText: true });
  const items = details.getByRole("link");
  expect(await items.count()).toBeGreaterThan(0);
  await expect(items.first()).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(items.first()).toBeFocused();
  await summary.focus();
  await page.keyboard.press("Space");
  await expect(details).not.toHaveAttribute("open", "");
  await expect(items.first()).toBeHidden();
});

const WIDTHS: [number, number][] = [
  [390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080], [2560, 1440], [3840, 2160],
];

test("the dashboard never scrolls sideways, from a phone to 4K", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, "Administrator");
  for (const [width, height] of WIDTHS) {
    await page.setViewportSize({ width, height });
    await page.goto("/dashboard");
    await pageShown(page);
    const { sw, cw } = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sw, `${width}px`).toBeLessThanOrEqual(cw + 1);
    // The page title is never squeezed by the welcome actions.
    const h1 = await page.getByRole("heading", { level: 1 }).boundingBox();
    expect(h1?.width ?? 0, `${width}px title`).toBeGreaterThan(200);
  }
});

for (const role of ["Front Desk", "Doctor"]) {
  test(`${role}: no dashboard, and the header still carries notifications, help and the account menu`, async ({ page }) => {
    await signIn(page, role);
    const landing = new URL(page.url()).pathname;
    expect(landing).not.toBe("/dashboard");
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Right now", exact: true })).toHaveCount(0);
    await page.goto(landing);
    await pageShown(page);
    const header = page.locator("header").first();
    await expect(header.getByRole("button", { name: /^Notifications/ })).toBeVisible();
    await expect(header.getByRole("button", { name: "Help" })).toBeVisible();
    await expect(header.getByRole("button", { name: /Account menu$/ })).toBeVisible();
    for (const [width, height] of [[390, 844], [1440, 900]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(landing);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${role} ${width}px`).toBeLessThanOrEqual(1);
    }
  });
}
