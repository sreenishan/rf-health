import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * UI-35, the half that waited for Waves 2 and 3 together (release step 2:
 * "the banner scroll offset"). From 1024px Wave 2's PatientHeader pins the
 * banner, in a collar of the page ground, under the app header. Then:
 *
 *  1. The page's scroll padding clears the pinned collar (its top, its height
 *     and a 16px gap), so an anchor jump or a focused field never lands under
 *     the banner. The ward chart's two anchors drop their fixed 220px guess.
 *  2. A consultation's or chart's sticky note bands stick where the collar
 *     ends (NoteBandOffset now reads the collar, which is the sticky piece
 *     since Wave 2; before, it read the card and the bands slid under it).
 *  3. Banner-scoped: below 1024px (the banner scrolls with the page) and on a
 *     screen without the banner, no scroll padding is set, so the day grid's
 *     and the dashboard's own scroll targets are unchanged.
 *
 * READ ONLY: sign-ins and page views of the seeded inpatients.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");

/** The pinned collar's bottom edge as the page sees it: its sticky top plus its height. */
async function collarBottom(page: Page): Promise<number> {
  return page.locator("[data-patient-banner]").evaluate((el) => {
    const collar = el.parentElement!;
    return parseFloat(getComputedStyle(collar).top) + collar.offsetHeight;
  });
}

const scrollPadding = (page: Page) => page.evaluate(() => document.documentElement.style.scrollPaddingTop);

async function openFirst(page: Page, list: string, link: string, chart: RegExp): Promise<void> {
  await page.goto(list);
  await pageShown(page);
  const open = page.getByRole("link", { name: link }).first();
  await expect(open, "an admitted patient in the demo data").toBeVisible();
  await open.click();
  await page.waitForURL(chart);
  await pageShown(page);
}

test("the doctor's chart at 1440: the scroll padding and the note bands clear the pinned banner", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "doctor");
  await openFirst(page, "/doctor/inpatients", "Open Chart", /\/doctor\/inpatients\/\d+$/);

  await expect.poll(() => scrollPadding(page)).not.toBe("");
  const bottom = await collarBottom(page);
  expect(bottom, "pinned under the 61px app header").toBeGreaterThan(61);
  expect(await scrollPadding(page)).toBe(`${Math.round(bottom + 16)}px`);

  // The round note's bands stick where the collar ends, not under it.
  const bands = page.locator('[style*="--note-band-top"]');
  await expect(bands.first()).toBeAttached();
  const bandTop = await bands.first().evaluate((el) => (el as HTMLElement).style.getPropertyValue("--note-band-top"));
  expect(parseFloat(bandTop)).toBeCloseTo(bottom, 0);

  // Leaving for a screen without the banner (a client navigation) takes the padding away.
  await page.locator("#main-content").getByRole("link", { name: "Back to Inpatients", exact: true }).click();
  await page.waitForURL(/\/doctor\/inpatients$/);
  await pageShown(page);
  await expect.poll(() => scrollPadding(page)).toBe("");
});

test("the ward chart at 1440: a jump to Record Vitals lands below the pinned banner", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAs(page, "nurse");
  await openFirst(page, "/nurse/inpatients", "Ward Chart", /\/nurse\/inpatients\/\d+$/);
  await expect.poll(() => scrollPadding(page)).not.toBe("");
  const bottom = await collarBottom(page);

  const target = page.locator("#vitals-form");
  await expect(target).toBeAttached();
  await target.evaluate((el) => el.scrollIntoView({ block: "start", behavior: "instant" }));
  const { top, atEnd } = await target.evaluate((el) => ({
    top: el.getBoundingClientRect().top,
    atEnd: window.scrollY >= document.documentElement.scrollHeight - window.innerHeight - 1,
  }));
  expect(top, "the form's top is clear of the banner").toBeGreaterThanOrEqual(bottom);
  // Unless the page ran out of room to scroll, it sits just under it (the 16px gap).
  if (!atEnd) expect(top, "and not far below it").toBeLessThanOrEqual(bottom + 24);
});

test("below 1024px the banner scrolls with the page and no scroll padding is set", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAs(page, "doctor");
  await openFirst(page, "/doctor/inpatients", "Open Chart", /\/doctor\/inpatients\/\d+$/);
  await expect(page.locator("[data-patient-banner]")).toBeVisible();
  const position = await page.locator("[data-patient-banner]").evaluate((el) => getComputedStyle(el.parentElement!).position);
  expect(position).not.toBe("sticky");
  expect(await scrollPadding(page)).toBe("");
});

test("the source: one clearance in the banner's collar, the bands read the collar, no fixed guesses", () => {
  const header = read("src/components/patient-header.tsx");
  expect(header).toMatch(
    /<div className="mb-\[20px\] lg:sticky lg:top-\[61px\][^"]*">\s*<PinnedBannerClearance \/>\s*<div data-patient-banner/
  );
  const clearance = read("src/components/pinned-banner-clearance.tsx");
  expect(clearance).toMatch(/^"use client";/);
  expect(clearance).toContain('root.style.setProperty("scroll-padding-top"');
  expect(clearance).toContain('root.style.removeProperty("scroll-padding-top");');
  // No page-wide rule: globals.css still sets no scroll-padding-top (DESIGN-SYSTEM 2.8).
  expect(read("src/app/globals.css")).not.toMatch(/scroll-padding-top/);

  const offset = read("src/app/(app)/doctor/_lib/note-band-offset.tsx");
  expect(offset).toContain("[banner, banner.parentElement]");

  const ward = read("src/app/(app)/nurse/inpatients/[admissionId]/page.tsx");
  expect(ward).toContain('<div id="note-form" className="scroll-mt-[80px] lg:scroll-mt-0">');
  expect(ward).toContain('<div id="vitals-form" className="scroll-mt-[80px] lg:scroll-mt-0">');
  expect(ward).not.toContain("scroll-mt-[220px]");
});
