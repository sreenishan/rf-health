import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * Wave 5 (diagnostics), track 1: Pending Samples (/lab), Result Entry
 * (/lab/results, and its critical list ?flag=critical) and Released Reports
 * (/lab/reports) on the shared design system. Presentation only:
 *
 *  - the three local Figure strips are the wave's one figure card
 *    (src/components/figure-card.tsx: Card, StatCell, FigureValue), labels
 *    unchanged except D-39's Awaiting Release;
 *  - each worklist row's identity is one PatientCell (UI-06), and on Result
 *    Entry the name stays the row's one link to the order;
 *  - the lab's RailRow and RailList are the shared ui/rail-list.tsx;
 *  - no page breadcrumb (the critical list had one; the header's breadcrumb is
 *    the one, and Back to Result Entry is the way back).
 *
 * The rules over the source run without a browser; the rest are page views as
 * the laboratory (read only, nothing is collected or released).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const PAGES = {
  bench: "src/app/(app)/lab/page.tsx",
  results: "src/app/(app)/lab/results/page.tsx",
  reports: "src/app/(app)/lab/reports/page.tsx",
};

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

/** The labels of the summary card, in their order (textContent: `.microlabel` is set in capitals by CSS). */
async function summaryLabels(page: Page, name: string): Promise<string[]> {
  const card = page.getByRole("region", { name });
  await expect(card).toBeVisible();
  return (await card.locator(".microlabel").allTextContents()).map((t) => t.trim());
}

test("the three screens keep no local Figure, StatStrip or page breadcrumb, and use the shared figure card and PatientCell", () => {
  for (const [name, file] of Object.entries(PAGES)) {
    const src = read(file);
    expect(src, `${name}: no local Figure`).not.toMatch(/function Figure\b/);
    expect(src, `${name}: no StatStrip`).not.toMatch(/\bStatStrip\b/);
    expect(src, `${name}: no page breadcrumb`).not.toMatch(/\bbreadcrumb=/);
    expect(src, `${name}: the shared figure card`).toMatch(/<FigureCard\b/);
    expect(src, `${name}: one identity cell per row`).toMatch(/<PatientCell\b/);
  }
  // The lab keeps no figure card of its own: the wave's one (Card, StatCell, FigureValue).
  expect(fs.existsSync(path.join(REPO, "src/app/(app)/lab/_lib/summary.tsx"))).toBe(false);
  const card = read("src/components/figure-card.tsx");
  expect(card).toMatch(/from "@\/components\/ui\/stat"/);
  expect(card).toMatch(/from "@\/components\/ui\/card"/);
});

test("the lab's rail rows are the shared rail list, imported where they are used", () => {
  const ui = read("src/app/(app)/lab/_lib/ui.tsx");
  expect(ui).not.toMatch(/function Rail(Row|List)\b|export \{[^}]*Rail(Row|List)/);
  const order = read("src/app/(app)/lab/results/[labOrderId]/page.tsx");
  expect(order).toMatch(/import \{[^}]*\bRailList\b[^}]*\} from "@\/components\/ui\/rail-list";/);
});

test("the Collect form is as it was: the order, the way back, the named specimen and one Collect button", () => {
  const src = read(PAGES.bench);
  const form = src.match(/<form action=\{collectSample\}[\s\S]*?<\/form>/)?.[0] ?? "";
  expect(form, "the Collect form").not.toBe("");
  expect(form).toContain('<input type="hidden" name="labOrderId" value={r.order.id} />');
  expect(form).toContain('<input type="hidden" name="returnTo" value="/lab" />');
  expect(form).toMatch(/<label className="sr-only" htmlFor=\{`specimen-\$\{r\.order\.id\}`\}>\s*Specimen for \{r\.order\.testName\}/);
  expect(form).toMatch(/name="specimen"\s+defaultValue=\{templateFor\(r\.order\.testName\)\.specimen\}/);
  expect(form.match(/<SubmitButton\b/g) ?? []).toHaveLength(1);
  // Named for its row for a screen reader, the visible word first (as the coding worklist's Code is).
  expect(form).toMatch(
    /<SubmitButton\s+size="sm"\s+aria-label=\{`Collect \$\{r\.order\.testName\}, \$\{r\.patient\.name\}, \$\{r\.patient\.uhid\}`\}\s*>\s*Collect\s*<\/SubmitButton>/
  );
});

test("Pending Samples: the figure card, then the worklist with one identity cell and the Collect form per row", async ({ page }) => {
  await signInAs(page, "lab");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Pending Samples");
  const labels = await summaryLabels(page, "Bench summary");
  expect(labels.slice(0, 4)).toEqual(["Awaiting Collection", "Collected, No Result", "Awaiting Release", "Released"]);
  if (labels.length > 4) expect(labels[4]).toBe("Waiting Over 4 Hours");
  expect(await linksBeforeTitle(page, "/lab/results")).toBe(0);

  const rows = panel(page, "Awaiting Collection").getByRole("row").filter({ has: page.locator("[data-patient-cell]") });
  const n = await rows.count();
  for (let i = 0; i < Math.min(n, 5); i++) {
    const row = rows.nth(i);
    await expect(row.locator("[data-patient-cell]")).toHaveCount(1);
    await expect(row.locator("form:has(input[name='labOrderId'])")).toHaveCount(1);
    await expect(row.getByRole("button", { name: "Collect" })).toHaveCount(1);
  }
});

test("Result Entry: the figure card, both lists, and each row's one link to its order", async ({ page }) => {
  await signInAs(page, "lab");
  await page.goto("/lab/results");
  await pageShown(page);
  expect(await summaryLabels(page, "Result entry summary")).toEqual([
    "Samples on the Bench",
    "Awaiting Release",
    "Released Today",
  ]);
  for (const title of ["Awaiting Release", "Samples on the Bench"]) {
    const rows = panel(page, title).getByRole("row").filter({ has: page.locator("[data-patient-cell]") });
    const n = await rows.count();
    for (let i = 0; i < Math.min(n, 5); i++) {
      await expect(rows.nth(i).locator('a[href^="/lab/results/"]'), `${title}: one link per row`).toHaveCount(1);
    }
  }
});

test("Critical Results: no page breadcrumb; Back to Result Entry leads back", async ({ page }) => {
  await signInAs(page, "lab");
  await page.goto("/lab/results?flag=critical");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Critical Results");
  expect(await linksBeforeTitle(page, "/lab/results")).toBe(0);
  await expect(page.locator("#main-content").getByRole("link", { name: "Back to Result Entry" })).toHaveAttribute(
    "href",
    "/lab/results"
  );
  // The header keeps the one breadcrumb navigation.
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
});

test("Released Reports: the figure card and the columns in their order", async ({ page }) => {
  await signInAs(page, "lab");
  await page.goto("/lab/reports");
  await pageShown(page);
  const list = panel(page, "Released Reports");
  await expect(list).toBeVisible();
  if ((await list.locator('a[href^="/print/lab-report/"]').count()) === 0) return;
  expect(await summaryLabels(page, "Released reports summary")).toEqual([
    "Released Today",
    "Reports on File",
    "With Abnormal Values",
  ]);
  const heads = (await list.getByRole("columnheader").allTextContents()).map((t) => t.trim().toLowerCase());
  // The sample number is the investigation's second line, under one heading of two parts.
  expect(heads.slice(0, 5)).toEqual(["patient", "investigation / sample no.", "released", "released by", "abnormal"]);
});
