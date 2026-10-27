import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { LIST_QUERY_MAX, listMatches, listQuery } from "../src/lib/list-search";
import { RUN, signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * UI-37 (Ready, Wave 5): a search on Released Reports. A plain GET filter: the
 * query travels as `?q=` (Enter in the field searches; Back and a shared link
 * keep it), and it narrows the list the page has already read by the
 * patient's name, UHID, investigation or sample number, every word of the
 * query in one of them. No server action, no new database read, nothing
 * written; the figures still count the whole archive.
 *
 * The query and match rules are the shared ones (src/lib/list-search.ts, also
 * used by the dispensing worklist and Reported Studies), read here with the
 * report's facts; the bar is the shared ListSearch.
 *
 * The rules run without a browser; the last test searches the demo's released
 * reports as the laboratory (read only).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/lab/reports/page.tsx";

type Report = { patientName: string; uhid: string; testName: string; sampleNo: string | null };
const REPORT: Report = { patientName: "Meena Raghavan", uhid: "RF-2026-000412", testName: "Complete Blood Count", sampleNo: "LAB/2026/00087" };
const reportQuery = listQuery;
/** The page's call: the facts a released report's row shows. */
const reportMatches = (r: Report, q: string) => listMatches([r.patientName, r.uhid, r.testName, r.sampleNo], q);

test("UI-37: the query is the first q, spacing collapsed and trimmed, and never longer than the field allows", () => {
  expect(reportQuery(undefined)).toBe("");
  expect(reportQuery("")).toBe("");
  expect(reportQuery("   ")).toBe("");
  expect(reportQuery("  Meena   cbc ")).toBe("Meena cbc");
  expect(reportQuery(["meena", "ravi"])).toBe("meena");
  expect(reportQuery("x".repeat(LIST_QUERY_MAX + 40))).toHaveLength(LIST_QUERY_MAX);
});

test("UI-37: a report matches when every word is in its name, UHID, investigation or sample number", () => {
  expect(reportMatches(REPORT, ""), "no query lists everything").toBe(true);
  expect(reportMatches(REPORT, "meena")).toBe(true);
  expect(reportMatches(REPORT, "MEENA RAGHAVAN")).toBe(true);
  expect(reportMatches(REPORT, "RF-2026-000412")).toBe(true);
  expect(reportMatches(REPORT, "000412")).toBe(true);
  expect(reportMatches(REPORT, "blood count")).toBe(true);
  expect(reportMatches(REPORT, "LAB/2026/00087")).toBe(true);
  expect(reportMatches(REPORT, "meena blood"), "words from two facts").toBe(true);
  expect(reportMatches(REPORT, "meena lipid"), "every word must be found").toBe(false);
  expect(reportMatches(REPORT, "ravi")).toBe(false);
  // A word never runs from one fact into the next.
  expect(reportMatches(REPORT, "raghavanrf")).toBe(false);
  expect(reportMatches({ ...REPORT, sampleNo: null }, "LAB/2026")).toBe(false);
  expect(reportMatches({ ...REPORT, sampleNo: null }, "meena")).toBe(true);
});

test("UI-37: the search is a GET form over the rows already read: no server action, no second read", () => {
  const src = fs.readFileSync(path.join(REPO, PAGE), "utf8");
  // The shared bar: a GET form to the page's own address, role search, the field named q.
  const bar = fs.readFileSync(path.join(REPO, "src/components/list-search.tsx"), "utf8");
  const form = bar.match(/<form[\s\S]*?>/)?.[0] ?? "";
  expect(form, "the search form").toContain('method="get"');
  expect(form).toContain("action={action}");
  expect(form).toContain('role="search"');
  expect(bar).toMatch(/<Input\s[^>]*name="q"/);
  expect(bar, "no server action in the bar").not.toMatch(/@\/app\/actions|"use server"|"use client"/);
  expect(src).toMatch(/<ListSearch\s+action="\/lab\/reports"/);
  expect(src, "no server action on the page").not.toMatch(/@\/app\/actions|"use server"/);
  expect(src.match(/\blabRows\(/g) ?? [], "the list is read once").toHaveLength(1);
  expect(src).toMatch(/listMatches\(\[r\.patient\.name, r\.patient\.uhid, r\.order\.testName, r\.sample\?\.sampleNo\], query\)/);
});

/** The value cell of a figure on the summary card, by its label. */
function figure(page: Page, label: string) {
  return page.locator(".microlabel").filter({ hasText: new RegExp(`^${label}$`) }).locator("xpath=..");
}

test("UI-37 on a running server: searching by a sample number lists that report, Enter searches, and Clear Search lists all", async ({
  page,
}) => {
  await signInAs(page, "lab");
  await page.goto("/lab/reports");
  await pageShown(page);
  const list = panel(page, "Released Reports");
  const rows = list.getByRole("row").filter({ has: page.locator('a[href^="/print/lab-report/"]') });
  await expect(rows.first(), "the demo seeds released reports").toBeVisible();
  const all = await rows.count();
  // As toHaveText reads it (textContent): innerText would add the caption's capitals and a line break.
  const onFile = (await figure(page, "Reports on File").textContent()) ?? "";
  // The sample number, the investigation's second line.
  const sampleNo = (await rows.first().locator("[data-sample-no]").innerText()).trim();
  expect(sampleNo).toMatch(/^LAB\/\d{4}\/\d{5,}$/);

  // Typed and sent with Enter: a GET, so the query is in the address.
  const box = list.getByRole("searchbox", { name: "Search released reports" });
  await box.fill(sampleNo);
  await box.press("Enter");
  await page.waitForURL((u) => u.pathname === "/lab/reports" && u.searchParams.get("q") === sampleNo);
  await pageShown(page);
  await expect(rows.first()).toBeVisible();
  const found = await rows.count();
  expect(found).toBeGreaterThan(0);
  expect(found).toBeLessThanOrEqual(all);
  for (let i = 0; i < found; i++) {
    await expect(rows.nth(i).locator("[data-sample-no]")).toHaveText(sampleNo);
  }
  await expect(list).toContainText(new RegExp(`${found} of ${all} reports?`));
  await expect(box).toHaveValue(sampleNo);
  // The figures count the whole archive, whatever is searched.
  await expect(figure(page, "Reports on File")).toHaveText(onFile);

  // Nothing matches: the list says so and offers the way back.
  await page.goto(`/lab/reports?q=${encodeURIComponent(`no-such-report-${RUN}`)}`);
  await pageShown(page);
  await expect(rows).toHaveCount(0);
  await expect(list).toContainText(`No released report matches “no-such-report-${RUN}”`);

  await list.getByRole("link", { name: "Clear Search" }).first().click();
  await page.waitForURL((u) => u.pathname === "/lab/reports" && !u.search);
  await pageShown(page);
  await expect(rows).toHaveCount(all);
  await expect(list.getByRole("link", { name: "Clear Search" })).toHaveCount(0);
});
