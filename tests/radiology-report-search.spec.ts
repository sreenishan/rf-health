import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { listMatches, listQuery } from "../src/lib/list-search";
import { RUN, signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * UI-37 (Ready, Wave 5) on Reported Studies (/radiology/reports), the third
 * screen ui-batch23 names beside Released Reports and the dispensing worklist,
 * built the same way: a plain GET filter. The query travels as `?q=` (Enter in
 * the field searches; Back and a shared link keep it), and it narrows the
 * studies the page has already read by the patient's name, UHID, study or
 * modality, every word of the query in one of them. No server action, no new
 * database read, nothing written; the figures still count the whole archive.
 * The bar is the shared ListSearch, the rule the shared src/lib/list-search.ts.
 *
 * The rules run without a browser; the last test searches the demo's reported
 * studies as the radiology desk (read only).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/radiology/reports/page.tsx";

type Study = { patientName: string; uhid: string; studyName: string; modality: string };
const STUDY: Study = { patientName: "Meena Raghavan", uhid: "RFH/2026/00412", studyName: "Chest X-Ray PA View", modality: "XR" };
/** The page's call: the facts a reported study's row shows. */
const studyMatches = (s: Study, q: string) => listMatches([s.patientName, s.uhid, s.studyName, s.modality], q);

test("UI-37: a reported study matches when every word is in its patient's name, UHID, study or modality", () => {
  expect(listQuery("  meena   chest ")).toBe("meena chest");
  expect(studyMatches(STUDY, ""), "no query lists everything").toBe(true);
  expect(studyMatches(STUDY, "meena")).toBe(true);
  expect(studyMatches(STUDY, "RFH/2026/00412")).toBe(true);
  expect(studyMatches(STUDY, "00412")).toBe(true);
  expect(studyMatches(STUDY, "chest x-ray")).toBe(true);
  expect(studyMatches(STUDY, "xr")).toBe(true);
  expect(studyMatches(STUDY, "meena chest"), "words from two facts").toBe(true);
  expect(studyMatches(STUDY, "meena ultrasound"), "every word must be found").toBe(false);
  // A word never runs from one fact into the next.
  expect(studyMatches(STUDY, "viewxr")).toBe(false);
});

test("UI-37: the search is the shared GET bar over the rows already read: no server action, no second read", () => {
  const src = fs.readFileSync(path.join(REPO, PAGE), "utf8");
  expect(src).toMatch(/<ListSearch\s+action="\/radiology\/reports"/);
  expect(src).toMatch(/<ListSearchEmpty\s+action="\/radiology\/reports"/);
  expect(src, "no server action on the page").not.toMatch(/@\/app\/actions|"use server"/);
  expect(src.match(/\breportedRows\(/g) ?? [], "the list is read once").toHaveLength(1);
  expect(src).toMatch(
    /listMatches\(\[r\.patient\.name, r\.patient\.uhid, r\.order\.studyName, r\.order\.modality\], query\)/
  );
  // The figures count the whole archive: Reports on File is every row read.
  expect(src).toMatch(/label: "Reports on File", value: rows\.length/);
});

/** The value cell of a figure on the summary card, by its label. */
function figure(page: Page, label: string) {
  return page.locator(".microlabel").filter({ hasText: new RegExp(`^${label}$`) }).locator("xpath=..");
}

test("UI-37 on a running server: searching by a UHID lists that patient's studies, Enter searches, and Clear Search lists all", async ({
  page,
}) => {
  await signInAs(page, "radiology");
  await page.goto("/radiology/reports");
  await pageShown(page);
  const list = panel(page, "Signed Reports");
  const rows = list.getByRole("row").filter({ has: page.locator('a[href^="/print/radiology-report/"]') });
  const all = await rows.count();
  test.skip(all === 0, "no study has been reported in the current demo data");
  // As toHaveText reads it (textContent): innerText would add the caption's capitals and a line break.
  const onFile = (await figure(page, "Reports on File").textContent()) ?? "";

  // The first row's UHID, from its identity cell (the mono line under the name).
  const uhid = (await rows.first().locator("[data-patient-cell] .font-mono").first().innerText()).trim();
  expect(uhid).not.toBe("");

  // Typed and sent with Enter: a GET, so the query is in the address.
  const box = list.getByRole("searchbox", { name: "Search reported studies" });
  await box.fill(uhid);
  await box.press("Enter");
  await page.waitForURL((u) => u.pathname === "/radiology/reports" && u.searchParams.get("q") === uhid);
  await pageShown(page);
  await expect(rows.first()).toBeVisible();
  const found = await rows.count();
  expect(found).toBeGreaterThan(0);
  expect(found).toBeLessThanOrEqual(all);
  for (let i = 0; i < found; i++) await expect(rows.nth(i)).toContainText(uhid);
  await expect(list).toContainText(new RegExp(`${found} of ${all} stud(y|ies)`));
  await expect(box).toHaveValue(uhid);
  // The figures count the whole archive, whatever is searched.
  await expect(figure(page, "Reports on File")).toHaveText(onFile);

  // Nothing matches: the list says so and offers the way back.
  await page.goto(`/radiology/reports?q=${encodeURIComponent(`no-such-study-${RUN}`)}`);
  await pageShown(page);
  await expect(rows).toHaveCount(0);
  await expect(list).toContainText(`No reported study matches “no-such-study-${RUN}”`);

  await list.getByRole("link", { name: "Clear Search" }).first().click();
  await page.waitForURL((u) => u.pathname === "/radiology/reports" && !u.search);
  await pageShown(page);
  await expect(rows).toHaveCount(all);
  await expect(list.getByRole("link", { name: "Clear Search" })).toHaveCount(0);
});
