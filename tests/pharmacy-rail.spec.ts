import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * UI-30 (Ready, Wave 5) on Stock on Hand and Ward Indents: the rare action no
 * longer sits under long tables at a laptop width.
 *
 *  - Both screens put their rail (Receive Batch and Needs Attention; Raise an
 *    Indent) beside the content from xl (1280px), where it used to wait for
 *    2xl (1536px), so at 1440 the forms are in view beside the ledger and the
 *    open queue.
 *  - Ward Indents: Issued to Wards runs the full width under the queue and the
 *    rail.
 *  - Stock on Hand below xl: Needs Attention comes first, above the ledger;
 *    the copy in the rail is hidden there (and the first copy at xl and up),
 *    so it is shown once at every width.
 *
 * Not built (listed in the Wave 5 report): the review's "Receive Batch as a
 * header disclosure" below xl. It would hide the form (and its ids) in a
 * closed disclosure that the goods-inward, enter-guard and duplicate-submit
 * specs fill directly.
 *
 * The rules over the source run without a browser; the rest open the screens
 * as the pharmacist and the nurse (read only).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const STOCK = "src/app/(app)/pharmacy/stock/page.tsx";
const INDENTS = "src/app/(app)/pharmacy/indents/page.tsx";
const RAIL_FROM_XL = "xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]";

async function box(l: Locator) {
  await expect(l).toBeVisible();
  const b = await l.boundingBox();
  expect(b, "laid out").not.toBeNull();
  return b!;
}

async function open(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await pageShown(page);
}

test("UI-30 in the source: both rails from xl, Needs Attention first below xl, the indent log across the page", () => {
  const stock = read(STOCK);
  expect(stock).toContain(RAIL_FROM_XL);
  const first = stock.indexOf("data-attention-first");
  const ledger = stock.indexOf('title="Drug Master & Batches"');
  expect(first, "Needs Attention before the ledger").toBeGreaterThan(0);
  expect(first).toBeLessThan(ledger);
  expect(stock).toMatch(/data-attention-first className="min-w-0 xl:hidden"/);
  expect(stock).toMatch(/<div className="hidden xl:block">\s*<NeedsAttention/);
  expect(stock).toMatch(/<aside data-pharmacy-rail className="min-w-0 space-y-stack xl:sticky xl:top-\[68px\]">/);

  const indents = read(INDENTS);
  expect(indents).toContain(RAIL_FROM_XL);
  const aside = indents.indexOf("<aside data-pharmacy-rail");
  const log = indents.indexOf('title="Issued to Wards"');
  expect(aside).toBeGreaterThan(0);
  expect(log, "Issued to Wards after the rail").toBeGreaterThan(aside);
  expect(indents).toMatch(/className="min-w-0 xl:col-span-2"\s+title="Issued to Wards"/);
});

test("D10: below xl the rail stacks, so the empty queue's message points nowhere (no left or right)", () => {
  // The source without its comments: what the screen says, not how it is laid out.
  const said = read(INDENTS)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  expect(said).not.toMatch(/\b(on|to) the (left|right)\b/i);
  expect(said).toContain(
    'message="Wards raise an indent when ward stock runs low. A raised indent appears here for the store to issue against."'
  );
});

test("Stock on Hand at 1440: Receive Batch beside the ledger, Needs Attention once, in the rail", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await open(page, "/pharmacy/stock", 1440);
  const ledger = await box(panel(page, /Drug Master & Batches/));
  const receive = await box(panel(page, /^Receive Batch$/));
  expect(receive.x, "the rail is to the right of the ledger").toBeGreaterThanOrEqual(ledger.x + ledger.width);
  expect(Math.abs(receive.y - ledger.y), "and starts level with it").toBeLessThan(2);

  const attention = page.getByRole("heading", { name: "Needs Attention" });
  if ((await page.locator("[data-attention-first]").count()) > 0) {
    await expect(page.locator("[data-attention-first]")).toBeHidden();
    await expect(attention).toHaveCount(1);
    await expect(page.locator("[data-pharmacy-rail]").getByRole("heading", { name: "Needs Attention" })).toBeVisible();
  }
});

test("Stock on Hand at 1024: Needs Attention above the ledger, Receive Batch after it", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await open(page, "/pharmacy/stock", 1024);
  const ledger = await box(panel(page, /Drug Master & Batches/));
  const receive = await box(panel(page, /^Receive Batch$/));
  expect(receive.y, "the rail follows the ledger").toBeGreaterThanOrEqual(ledger.y + ledger.height);
  if ((await page.locator("[data-attention-first]").count()) > 0) {
    const first = await box(page.locator("[data-attention-first]"));
    expect(first.y + first.height, "Needs Attention ends above the ledger").toBeLessThanOrEqual(ledger.y);
    await expect(page.getByRole("heading", { name: "Needs Attention" })).toHaveCount(1);
    await expect(page.locator("[data-pharmacy-rail]").getByRole("heading", { name: "Needs Attention" })).toHaveCount(0);
  }
});

test("Ward Indents at 1440: Raise an Indent beside the open queue, Issued to Wards across both", async ({ page }) => {
  await signInAs(page, "nurse");
  await open(page, "/pharmacy/indents", 1440);
  const queue = await box(panel(page, /^Open Indents$/));
  const raise = await box(panel(page, /^Raise an Indent$/));
  const log = await box(panel(page, /^Issued to Wards$/));
  expect(raise.x, "the rail is to the right of the queue").toBeGreaterThanOrEqual(queue.x + queue.width);
  expect(Math.abs(raise.y - queue.y), "and starts level with it").toBeLessThan(2);
  expect(log.y, "the log is under both").toBeGreaterThanOrEqual(Math.max(queue.y + queue.height, raise.y + raise.height));
  expect(Math.abs(log.x - queue.x)).toBeLessThan(2);
  expect(Math.abs(log.x + log.width - (raise.x + raise.width)), "the log spans the queue and the rail").toBeLessThan(2);
});

test("Ward Indents at 1024: the queue, then Raise an Indent, then the log", async ({ page }) => {
  await signInAs(page, "nurse");
  await open(page, "/pharmacy/indents", 1024);
  const queue = await box(panel(page, /^Open Indents$/));
  const raise = await box(panel(page, /^Raise an Indent$/));
  const log = await box(panel(page, /^Issued to Wards$/));
  expect(raise.y).toBeGreaterThanOrEqual(queue.y + queue.height);
  expect(log.y).toBeGreaterThanOrEqual(raise.y + raise.height);
});
