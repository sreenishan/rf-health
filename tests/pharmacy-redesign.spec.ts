import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * Wave 5 (diagnostics and pharmacy), track 4: Dispensing (/pharmacy), the
 * dispensing sheet (/pharmacy/[encounterId]), Ward Indents (/pharmacy/indents)
 * and Stock on Hand (/pharmacy/stock) on the shared design system.
 * Presentation only:
 *
 *  - the local Figure strips are the wave's one figure card
 *    (src/components/figure-card.tsx: Card, StatCell and FigureValue, on the
 *    22px step here), labels, notes and tones unchanged; the sheet's counter
 *    figure is the shared StatValue;
 *  - the pharmacy's rails are the shared ui/rail-list.tsx (imported by name), and
 *    its Cap is the shared Label (UI-34, tests/field-captions.spec.ts);
 *  - each Dispensing row's identity is one PatientCell (UI-06);
 *  - the sheet has no page breadcrumb (the header's breadcrumb is the one);
 *  - the forms are as they were (guard, token, names, one submit each).
 * UI-30 and UI-37 are locked by tests/pharmacy-rail.spec.ts and
 * tests/pharmacy-worklist-search.spec.ts.
 *
 * The rules over the source run without a browser; the rest are page views as
 * the pharmacist and the nurse (read only: nothing is issued or received).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const PAGES = {
  dispensing: "src/app/(app)/pharmacy/page.tsx",
  sheet: "src/app/(app)/pharmacy/[encounterId]/page.tsx",
  indents: "src/app/(app)/pharmacy/indents/page.tsx",
  stock: "src/app/(app)/pharmacy/stock/page.tsx",
};
const UI = "src/app/(app)/pharmacy/_lib/ui.tsx";

/** Links to `href` inside the page's own content that come before its h1: a page breadcrumb. */
async function linksBeforeTitle(page: Page, href: string): Promise<number> {
  return page.evaluate((target) => {
    const main = document.querySelector("#main-content");
    const h1 = main?.querySelector("h1");
    if (!main || !h1) return -1;
    return [...main.querySelectorAll(`a[href="${target}"]`)].filter(
      (a) => (a.compareDocumentPosition(h1) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
    ).length;
  }, href);
}

/** The labels of a summary card, in their order (textContent: `.microlabel` is set in capitals by CSS). */
async function summaryLabels(page: Page, name: string): Promise<string[]> {
  const card = page.getByRole("region", { name });
  await expect(card).toBeVisible();
  return (await card.locator(".microlabel").allTextContents()).map((t) => t.trim());
}

/** A panel's column headings, lower-cased (an action column's heading is its screen-reader name). */
async function headings(page: Page, title: RegExp): Promise<string[]> {
  // The table's own column titles, whether it shows them or stacks its records where the card is too narrow
  // (stacked, the titles step aside and each fact carries its caption): read from the markup, not the view.
  return (await panel(page, title).locator("thead th").allTextContents()).map((t) => t.trim().toLowerCase());
}

test("the pharmacy screens keep no local Figure, StatStrip, rail copy, Cap or page breadcrumb", () => {
  for (const [name, file] of Object.entries(PAGES)) {
    const src = read(file);
    expect(src, `${name}: no local Figure`).not.toMatch(/\bFigure\b(?!Value|Tone)/);
    expect(src, `${name}: no StatStrip`).not.toMatch(/\bStatStrip\b/);
    expect(src, `${name}: no page breadcrumb`).not.toMatch(/\bbreadcrumb=/);
    expect(src, `${name}: no Cap`).not.toMatch(/<Cap\b/);
  }
  const ui = read(UI);
  expect(ui).not.toMatch(/function (Figure|RailRow|RailList|Cap)\b/);
  // The rails are the shared rail list, imported where they are used (as the lab and radiology do).
  expect(ui).not.toMatch(/export \{[^}]*Rail(Row|List)/);
  for (const file of [PAGES.sheet, PAGES.stock]) {
    expect(read(file)).toContain('import { RailList, RailRow } from "@/components/ui/rail-list";');
  }
  expect(ui, "no figure card of the pharmacy's own").not.toMatch(/function \w*Summary\b/);
  for (const file of [PAGES.dispensing, PAGES.indents, PAGES.stock]) {
    expect(read(file), `${file}: the shared figure card`).toMatch(/<FigureCard\b[^>]*size="md"/);
  }
  expect(read(PAGES.dispensing), "one identity cell per row").toMatch(/<PatientCell\b/);
  expect(read(PAGES.sheet), "the counter's figure").toMatch(/<StatValue\b/);
});

test("the forms are as they were: guard and token first, the same names, one submit each", () => {
  const sheet = read(PAGES.sheet);
  const issue = sheet.match(/<form action=\{dispenseLine\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(issue, "the Issue form").not.toBe("");
  expect(issue).toMatch(/^<form action=\{dispenseLine\}[^>]*>\s*<NoImplicitSubmit \/>\s*<SubmissionToken \/>/);
  expect(issue).toContain('<input type="hidden" name="encounterId" value={encounterId} />');
  expect(issue).toContain('<input type="hidden" name="prescriptionId" value={line.rx.id} />');
  expect(issue).toMatch(/name="batchId"/);
  expect(issue).toMatch(/name="qty"/);
  expect(issue.match(/<SubmitButton\b/g) ?? []).toHaveLength(1);
  expect(issue).toMatch(/<SubmitButton size="sm" className="shrink-0">\s*Issue\s*<\/SubmitButton>/);
  const map = sheet.match(/<form action=\{mapPrescriptionDrug\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(map).toMatch(/name="drugId"/);
  expect(map.match(/<SubmitButton\b/g) ?? []).toHaveLength(1);

  const indents = read(PAGES.indents);
  const toWard = indents.match(/<form action=\{issueIndent\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(toWard).toMatch(/^<form action=\{issueIndent\}[^>]*>\s*<NoImplicitSubmit \/>/);
  expect(toWard).toContain('<input type="hidden" name="indentId" value={r.id} />');
  expect(toWard.match(/<SubmitButton\b/g) ?? []).toHaveLength(1);
  const raise = indents.match(/<form action=\{raiseIndent\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(raise).toMatch(/^<form action=\{raiseIndent\}[^>]*>\s*<SubmissionToken \/>/);
  for (const n of ["wardId", "drugId", "qtyRequested"]) expect(raise).toContain(`name="${n}"`);

  const stock = read(PAGES.stock);
  const receive = stock.match(/<form action=\{receiveBatch\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(receive).toMatch(/^<form action=\{receiveBatch\}[^>]*>\s*<NoImplicitSubmit \/>\s*<SubmissionToken \/>/);
  for (const n of ["drugId", "batchNo", "qty", "expiryAt"]) expect(receive).toContain(`name="${n}"`);
  expect(receive.match(/<SubmitButton\b/g) ?? []).toHaveLength(1);
});

test("Dispensing: the figure card, then the worklist with one identity cell and one Dispense link per row", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dispensing");
  const rows = panel(page, /^Awaiting Issue$/).getByRole("row").filter({ has: page.locator("[data-patient-cell]") });
  const n = await rows.count();
  test.skip(n === 0, "nothing is waiting at the counter in the current demo data");
  expect(await summaryLabels(page, "Dispensing summary")).toEqual([
    "Encounters waiting",
    "Lines to issue",
    "Units to issue",
    "Value at unit rates",
    "Lines the shelf cannot cover",
    "Stock alerts",
  ]);
  expect(await headings(page, /^Awaiting Issue$/)).toEqual([
    "patient",
    "consultant",
    "prescribed",
    "lines",
    "units",
    "value",
    "shelf",
    "action",
  ]);
  for (let i = 0; i < Math.min(n, 5); i++) {
    const row = rows.nth(i);
    await expect(row.locator("[data-patient-cell]")).toHaveCount(1);
    await expect(row.locator('a[href^="/patients/"]')).toHaveCount(1);
    await expect(row.getByRole("link", { name: "Dispense", exact: true })).toHaveAttribute("href", /^\/pharmacy\/\d+$/);
  }
});

test("the dispensing sheet: no page breadcrumb, the panels by their headings, the columns in order", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy");
  await pageShown(page);
  const sheet = await page.getByRole("link", { name: "Dispense", exact: true }).first().getAttribute("href");
  test.skip(!sheet, "nothing is waiting at the counter in the current demo data");
  await page.goto(sheet!);
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Dispense Medicines");
  expect(await linksBeforeTitle(page, "/pharmacy")).toBe(0);
  // The way back is the header's first action (BackLink), where the page breadcrumb was.
  await expect(page.getByRole("link", { name: "Back to Dispensing", exact: true })).toHaveAttribute("href", "/pharmacy");
  // The header keeps the one breadcrumb navigation.
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  for (const title of [/^Prescription$/, /^Issued$/, /^Counter$/, /^Charge & Payer$/]) {
    await expect(panel(page, title)).toBeVisible();
  }
  expect(await headings(page, /^Prescription$/)).toEqual(["drug · dose, frequency, duration", "rx", "issued", "due", "issue from batch"]);
  const counter = panel(page, /^Counter$/);
  await expect(counter.locator(".microlabel").filter({ hasText: /^Units still to issue$/i })).toHaveCount(1);
  await expect(counter.locator("dl dt").first()).toHaveText("Units issued");
});

test("Stock on Hand: the figure card, the five-column ledger, Receive Batch on its labels", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy/stock");
  await pageShown(page);
  const labels = await summaryLabels(page, "Stock summary");
  expect(labels.slice(0, 4)).toEqual(["Stock items", "Units on hand", "Stock value", "Below reorder"]);
  expect(labels[4]).toMatch(/^Expiring ≤ \d+d$/);
  expect(labels[5]).toBe("Expired");
  expect(await headings(page, /Drug Master & Batches/)).toEqual(["drug / batch", "on hand", "reorder", "value", "state"]);
  const receive = panel(page, /^Receive Batch$/).locator("form");
  expect((await receive.locator("label").allTextContents()).map((t) => t.trim())).toEqual([
    "Drug",
    "Batch No.",
    "Quantity",
    "Expiry",
  ]);
});

test("Ward Indents: the figure card and the open queue's columns, for the nurse", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/pharmacy/indents");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ward Indents");
  const raise = panel(page, /^Raise an Indent$/).locator("form");
  expect((await raise.locator("label").allTextContents()).map((t) => t.trim())).toEqual(["Ward", "Drug", "Quantity"]);
  if ((await page.getByRole("region", { name: "Indent summary" }).count()) > 0) {
    expect(await summaryLabels(page, "Indent summary")).toEqual([
      "Open indents",
      "Units requested",
      "Short on the shelf",
      "Issued",
      "Issued value",
    ]);
  }
  const queue = panel(page, /^Open Indents$/);
  if ((await queue.getByRole("table").count()) > 0) {
    expect(await headings(page, /^Open Indents$/)).toEqual(["ward / raised", "drug", "requested", "on hand", "issue from"]);
    // The nurse raises indents; only the store issues them.
    await expect(queue.locator('form:has(input[name="indentId"])')).toHaveCount(0);
  }
});
