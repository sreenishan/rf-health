import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { LIST_QUERY_MAX, listMatches, listQuery } from "../src/lib/list-search";
import { RUN, signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * UI-37 (Ready, Wave 5): a search on the dispensing worklist (/pharmacy), for
 * the walk-up patient at the counter. A plain GET filter: the query travels as
 * `?q=` (Enter in the field searches; Back and a shared link keep it), and it
 * narrows the encounters the page has already read by the patient's name or
 * UHID, every word of the query in one of them. No server action, no new
 * database read, nothing written, and no patient the worklist did not already
 * list; the figures still count the whole worklist, and the table's footer
 * totals the rows shown.
 *
 * The query and match rules are the shared ones (src/lib/list-search.ts, also
 * used by Released Reports and Reported Studies), read here with the row's
 * facts; the bar is the shared ListSearch.
 *
 * The rules run without a browser; the last test searches the demo's worklist
 * as the pharmacist (read only).
 */

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/pharmacy/page.tsx";

type Row = { patientName: string; uhid: string };
const ROW: Row = { patientName: "Meena Raghavan", uhid: "RFH/2026/00412" };
const worklistQuery = listQuery;
/** The page's call: the facts a worklist row shows of the patient. */
const worklistMatches = (r: Row, q: string) => listMatches([r.patientName, r.uhid], q);

test("UI-37: the query is the first q, spacing collapsed and trimmed, and never longer than the field allows", () => {
  expect(worklistQuery(undefined)).toBe("");
  expect(worklistQuery("")).toBe("");
  expect(worklistQuery("   ")).toBe("");
  expect(worklistQuery("  Meena   00412 ")).toBe("Meena 00412");
  expect(worklistQuery(["meena", "ravi"])).toBe("meena");
  expect(worklistQuery("x".repeat(LIST_QUERY_MAX + 40))).toHaveLength(LIST_QUERY_MAX);
});

test("UI-37: an encounter matches when every word is in the patient's name or UHID", () => {
  expect(worklistMatches(ROW, ""), "no query lists everything").toBe(true);
  expect(worklistMatches(ROW, "meena")).toBe(true);
  expect(worklistMatches(ROW, "MEENA RAGHAVAN")).toBe(true);
  expect(worklistMatches(ROW, "RFH/2026/00412")).toBe(true);
  expect(worklistMatches(ROW, "00412")).toBe(true);
  expect(worklistMatches(ROW, "meena 00412"), "words from both facts").toBe(true);
  expect(worklistMatches(ROW, "meena ravi"), "every word must be found").toBe(false);
  expect(worklistMatches(ROW, "ravi")).toBe(false);
  // A word never runs from one fact into the next.
  expect(worklistMatches(ROW, "raghavanrfh")).toBe(false);
});

test("UI-37: the search is a GET form over the rows already read: no server action, no second read", () => {
  const src = fs.readFileSync(path.join(REPO, PAGE), "utf8");
  // The shared bar (src/components/list-search.tsx, its GET form locked in lab-report-search.spec.ts).
  expect(src).toMatch(/<ListSearch\s+action="\/pharmacy"/);
  expect(src, "no server action on the page").not.toMatch(/@\/app\/actions|"use server"/);
  expect(src.match(/\bgetDispensingWorklist\(/g) ?? [], "the worklist is read once").toHaveLength(1);
  expect(src).toMatch(/listMatches\(\[r\.patientName, r\.uhid\], query\)/);
  // The figures count the whole worklist; the footer totals what is shown.
  expect(src).toMatch(/label: "Encounters waiting", value: rows\.length/);
  expect(src).toMatch(/Outstanding across \{shown\.length\} encounter/);
});

/** The value cell of a figure on the summary card, by its label. */
function figure(page: Page, label: string) {
  return page.locator(".microlabel").filter({ hasText: new RegExp(`^${label}$`, "i") }).locator("xpath=..");
}

test("UI-37 on a running server: searching by a UHID lists that encounter, Enter searches, and Clear Search lists all", async ({
  page,
}) => {
  await signInAs(page, "pharmacy");
  await page.goto("/pharmacy");
  await pageShown(page);
  const list = panel(page, "Awaiting Issue");
  const rows = list.getByRole("row").filter({ has: page.locator("[data-patient-cell]") });
  const all = await rows.count();
  test.skip(all === 0, "nothing is waiting at the counter in the current demo data");
  // As toHaveText reads it (textContent): innerText would add the caption's capitals and a line break.
  const waiting = (await figure(page, "Encounters waiting").textContent()) ?? "";

  // The first row's UHID, from its identity cell (the mono line under the name).
  const uhid = (await rows.first().locator("[data-patient-cell] .font-mono").first().innerText()).trim();
  expect(uhid).toMatch(/^RFH\/\d{4}\/\d{5}$/);

  // Typed and sent with Enter: a GET, so the query is in the address.
  const box = list.getByRole("searchbox", { name: "Search the dispensing worklist" });
  await box.fill(uhid);
  await box.press("Enter");
  await page.waitForURL((u) => u.pathname === "/pharmacy" && u.searchParams.get("q") === uhid);
  await pageShown(page);
  await expect(rows.first()).toBeVisible();
  const found = await rows.count();
  expect(found).toBeGreaterThan(0);
  expect(found).toBeLessThanOrEqual(all);
  for (let i = 0; i < found; i++) await expect(rows.nth(i)).toContainText(uhid);
  await expect(list).toContainText(new RegExp(`${found} of ${all} encounters?`));
  await expect(list).toContainText(`Outstanding across ${found} encounter`);
  await expect(box).toHaveValue(uhid);
  // The figures count the whole worklist, whatever is searched.
  await expect(figure(page, "Encounters waiting")).toHaveText(waiting);

  // Nothing matches: the list says so and offers the way back.
  await page.goto(`/pharmacy?q=${encodeURIComponent(`no-such-patient-${RUN}`)}`);
  await pageShown(page);
  await expect(rows).toHaveCount(0);
  await expect(list).toContainText(`No encounter matches “no-such-patient-${RUN}”`);

  await list.getByRole("link", { name: "Clear Search" }).first().click();
  await page.waitForURL((u) => u.pathname === "/pharmacy" && !u.search);
  await pageShown(page);
  await expect(rows).toHaveCount(all);
  await expect(list.getByRole("link", { name: "Clear Search" })).toHaveCount(0);
});
