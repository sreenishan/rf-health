import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { MAINTENANCE_REASONS } from "../src/lib/constants";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * Wave 4 (inpatient flow), track 1: the Bed Board (/beds) and a bed's page
 * (/beds/[bedId]) on the shared design system, plus the owner-approved items
 * that live on those screens.
 *
 *  UI-B2-PREFILL  A vacant bed's Take out of service form no longer arrives
 *                 with the first maintenance reason chosen: the reason opens on
 *                 a disabled "Choose a reason…" and stays required
 *                 (docs/CONVENTIONS.md, Choices start empty).
 *  UI-48          A bed's Vitals history takes the page's width under Stay
 *                 Details, and "Day N" is said only in the banner's location
 *                 chip and in Stay Details.
 *  Presentation   No page breadcrumb (the header's is the one Breadcrumb
 *                 navigation); the board's figures are the shared figure card
 *                 (no local Figure strip) and its meters the shared Progress;
 *                 every free tile says its state in words.
 *
 * D-45 (Fever and Low SpO₂ in the vitals history) is in
 * tests/bed-vitals-flags.spec.ts (it writes vitals).
 *
 * The rules over the source run without a browser; the rest are page views.
 * MAY WRITE DATA: when the board has no vacant bed, one bed in Cleaning is
 * turned round (Mark Clean & Ready), as housekeeping does; nothing else is
 * changed (the maintenance form is pressed with no reason, which the browser
 * refuses).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const BED_PAGE = "src/app/(app)/beds/[bedId]/page.tsx";
const BOARD_PAGE = "src/app/(app)/beds/page.tsx";
const BOARD_UI = "src/app/(app)/beds/board-ui.tsx";

/** The board's summary figures, in their order on the card. */
const SUMMARY_LABELS = [
  "Occupancy",
  "Total Beds",
  "Occupied",
  "Vacant",
  "Discharge Pending",
  "Reserved",
  "Cleaning",
  "Maintenance",
];

/** Links to the Bed Board inside the page's own content that come before its h1: a page breadcrumb. */
async function boardLinksBeforeTitle(page: Page): Promise<number> {
  return page.evaluate(() => {
    const main = document.querySelector("#main-content");
    const h1 = main?.querySelector("h1");
    if (!main || !h1) return -1;
    return [...main.querySelectorAll('a[href="/beds"]')].filter(
      (a) => (a.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ).length;
  });
}

/** A vacant bed's page, turning round a bed in Cleaning if none is vacant (front desk or nurse). */
async function vacantBedHref(page: Page): Promise<string> {
  for (let i = 0; i < 10; i++) {
    await page.goto("/beds");
    await pageShown(page);
    const vacant = page.locator('a[href^="/beds/"][title$=" · Vacant"]').first();
    if ((await vacant.count()) > 0) return (await vacant.getAttribute("href")) ?? "";
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    expect(await cleaning.count(), "a vacant bed, or one in Cleaning to turn round").toBeGreaterThan(0);
    await page.goto((await cleaning.getAttribute("href")) ?? "");
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
  }
  throw new Error("No vacant bed on the board");
}

/* ── UI-B2-PREFILL ───────────────────────────────────────────────────────── */

test.describe("UI-B2-PREFILL: the bed maintenance reason starts empty", () => {
  test("the source chooses no reason in advance: an empty, disabled first choice on a required select", () => {
    const src = read(BED_PAGE);
    const select = src.match(/<Select[^>]*name="reason"[^>]*>/)?.[0] ?? "";
    expect(select, "the maintenance reason select").not.toBe("");
    expect(select).toContain('defaultValue=""');
    expect(select).toMatch(/\brequired\b/);
    expect(src, "the first reason is no longer the default").not.toContain("defaultValue={MAINTENANCE_REASONS[0]}");
    expect(src).toMatch(/<option value="" disabled>\s*Choose a reason…\s*<\/option>\s*\{MAINTENANCE_REASONS\.map/);
  });

  test("in the browser: Take out of service opens on Choose a reason…, and pressing it with none chosen sends nothing", async ({
    page,
  }) => {
    await signInAs(page, "front_desk");
    const href = await vacantBedHref(page);
    expect(href, "a vacant bed's page").toMatch(/^\/beds\/\d+$/);
    await page.goto(href);
    await pageShown(page);

    const form = page.locator("form").filter({ has: page.locator('select[name="reason"]') });
    await expect(form.getByRole("heading", { name: "Take out of service" })).toBeVisible();
    const reason = form.locator('select[name="reason"]');
    await expect(reason, "nothing is chosen for the clerk").toHaveValue("");
    await expect(reason).toHaveAttribute("required", "");
    const prompt = reason.locator("option").first();
    await expect(prompt).toHaveText("Choose a reason…");
    await expect(prompt).toBeDisabled();
    // Every reason is still offered, in the same order.
    await expect(reason.locator("option:not([disabled])")).toHaveText([...MAINTENANCE_REASONS]);
    // The label names the select (Label htmlFor).
    await expect(form.getByRole("combobox", { name: "Reason" })).toHaveCount(1);

    // Pressed with no reason: the browser refuses it and the bed stays vacant.
    await form.getByRole("button", { name: "Send to Maintenance" }).click();
    expect(await reason.evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);
    expect(new URL(page.url()).pathname).toBe(href);
    await page.reload();
    await pageShown(page);
    await expect(page.getByRole("heading", { name: "Take out of service" })).toBeVisible();
  });
});

/* ── Presentation: the shared set, no page breadcrumb, UI-48 ─────────────── */

test.describe("Bed Board and a bed's page on the shared design system", () => {
  test("the source: no page breadcrumb, no local figure strip, meters on Progress, Day N not in the subtitle", () => {
    const board = read(BOARD_PAGE);
    const bed = read(BED_PAGE);
    const ui = read(BOARD_UI);
    for (const [name, src] of [
      ["Bed Board", board],
      ["a bed's page", bed],
    ] as const) {
      expect(src, `${name}: no page breadcrumb`).not.toMatch(/\bbreadcrumb=/);
      // Type on the tokens (UI-43): the tiles' sizes are text-label / text-caption / text-micro with their own leading.
      expect(src, `${name}: font sizes are type tokens`).not.toMatch(/\btext-\[\d+(\.\d+)?px\]/);
    }
    // The board's figures are the shared figure card (WAVE-PLAN section 12).
    expect(board).not.toMatch(/<Figure\b|<FigureRule\b|<StatStrip\b/);
    // One summary cell for the wave's figure cards: board-ui's SummaryFigure (StatCell + FigureValue), no local copy.
    expect(board).toContain("<SummaryFigure");
    expect(board).not.toMatch(/function Count\b/);
    expect(ui).toMatch(/export function SummaryFigure\([\s\S]*?<StatCell[\s\S]*?<FigureValue/);
    // board-ui keeps no figure of its own (no copy left behind), and the meter renders Progress.
    expect(ui).not.toMatch(/const FIGURE_TONE\b/);
    expect(ui).not.toMatch(/function Figure(Rule)?\b/);
    expect(ui).toMatch(/export function OccupancyMeter\([\s\S]*?<Progress/);
    // UI-48: the subtitle and the banner's right side no longer repeat the day of stay.
    expect(bed).not.toMatch(/Day \$\{day\} of stay/);
    expect(bed).not.toMatch(/<Badge tone="info">Day/);
  });

  test("the Bed Board: one breadcrumb, the summary card, the meters in words, the legend, and every free tile in words", async ({
    page,
  }) => {
    await signInAs(page, "admin");
    await page.goto("/beds");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    expect(await boardLinksBeforeTitle(page), "no page breadcrumb above the title").toBe(0);

    const summary = page.locator('section[aria-label="Bed summary"]');
    await expect(summary.locator(".microlabel")).toHaveText(SUMMARY_LABELS);
    await expect(summary.getByRole("img", { name: /^\d+ of \d+ beds occupied$/ })).toHaveCount(1);
    // One meter per ward as well, each said in words.
    expect(await page.getByRole("img", { name: /^\d+ of \d+ beds occupied$/ }).count()).toBeGreaterThan(1);

    const legend = summary.getByRole("list", { name: "Legend" });
    for (const word of ["Vacant", "Occupied", "Discharge pending", "Reserved", "Cleaning", "Maintenance"]) {
      await expect(legend.getByRole("listitem").filter({ hasText: new RegExp(`^${word}$`) })).toHaveCount(1);
    }
    await expect(page.locator('[data-legend="moved-in"]')).toHaveText("Moved in from another bed");

    // Every free tile says its state in words; an occupied one keeps it for screen readers.
    for (const state of ["Vacant", "Reserved", "Cleaning", "Maintenance"]) {
      const tiles = page.locator(`a[href^="/beds/"][title*=" · ${state}"]`);
      const n = await tiles.count();
      for (let i = 0; i < n; i++) await expect(tiles.nth(i)).toContainText(state);
    }
    const occupied = page.locator('a[href^="/beds/"][title*=" · Occupied · "]').first();
    if ((await occupied.count()) > 0) await expect(occupied).toContainText(/Occupied/);
  });

  test("a bed's page (UI-48): one breadcrumb, the rate in the subtitle, Day N twice, the vitals across the page", async ({
    page,
  }) => {
    await signInAs(page, "admin");
    await page.goto("/beds");
    await pageShown(page);
    const tile = page.locator('a[href^="/beds/"][title*=" · Occupied · "]').first();
    expect(await tile.count(), "an occupied bed on the board").toBeGreaterThan(0);
    await page.goto((await tile.getAttribute("href")) ?? "");
    await pageShown(page);

    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    expect(await boardLinksBeforeTitle(page), "no page breadcrumb above the title").toBe(0);
    // The way back is the header action, as on a free bed's page.
    await expect(
      page.locator("#main-content").getByRole("link", { name: "Back to Bed Board", exact: true })
    ).toHaveAttribute("href", "/beds");
    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveText(/^.+ · .+$/);
    const subtitle = h1.locator("xpath=following-sibling::*[1]");
    await expect(subtitle).toContainText(/₹[\d,]+ per day$/);
    await expect(subtitle).not.toContainText("Day ");

    // Day N: the banner's location chip and Stay Details, nowhere else.
    const banner = page.locator("[data-patient-banner]").first();
    await expect(banner).toContainText(/ · Day \d+/);
    await expect(banner.getByText(/^Day \d+$/)).toHaveCount(0);
    const stay = panel(page, /^Stay Details$/);
    await expect(stay.getByText(/^Day \d+$/)).toHaveCount(1);

    // The vitals history spans the page under Stay Details, every column in view.
    const vitals = panel(page, /^Vitals$/);
    const stayBox = await stay.boundingBox();
    const vitalsBox = await vitals.boundingBox();
    expect(stayBox && vitalsBox, "both panels on screen").toBeTruthy();
    expect(Math.abs(stayBox!.width - vitalsBox!.width), "Vitals as wide as Stay Details").toBeLessThanOrEqual(1);
    expect(vitalsBox!.y, "Vitals under Stay Details").toBeGreaterThan(stayBox!.y);
    const heads = vitals.locator("thead th");
    if ((await heads.count()) > 0) {
      await expect(heads).toHaveText(["Recorded", "BP", "Pulse", "Temp", "SpO₂", "Weight", "Recorded by"]);
      const right = vitalsBox!.x + vitalsBox!.width;
      for (const box of await heads.evaluateAll((ths) => ths.map((th) => th.getBoundingClientRect().right))) {
        expect(box, "no column cut off").toBeLessThanOrEqual(right + 1);
      }
    }
  });
});
