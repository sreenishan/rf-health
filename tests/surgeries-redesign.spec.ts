import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { Role } from "../src/lib/access";
import { signInAs } from "./support/journey";
import { pageShown, rx } from "./support/ui";

/**
 * Wave 4 (inpatient flow and theatre), track 3: the surgery list (/surgeries)
 * and Plan Surgery (/surgeries/new) on the shared design system, plus the
 * owner-approved item that lives on them.
 *
 *  D-53   (UI-47, approved A) Nurses and the front desk open Surgeries on
 *         Scheduled; doctors and the administrator still open on Awaiting
 *         review. The chip of a role's opening list is plain /surgeries, the
 *         others name their list (a nurse's Awaiting review is
 *         ?tab=awaiting), and the filter form keeps the list it is on.
 *  UI-47  The surgeon filter offers the consultants a surgery can be planned
 *         with (a specialty that performs surgery: the Plan Surgery list),
 *         not every consultant.
 *  The redesign  What the new look must keep: the lists are the shared
 *         FilterChips under the same name ("Surgery lists"), with no local
 *         chip copy left; neither screen draws a page breadcrumb (the
 *         header's is the one breadcrumb navigation); Plan Surgery keeps its
 *         way back to the list (the header action) and its plan form.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (nothing is planned or changed). The pure
 * rules of D-53 are tests/surgeries-list-rules.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const LIST = "src/app/(app)/surgeries/page.tsx";
const PLAN = "src/app/(app)/surgeries/new/page.tsx";

const lists = (page: Page) => page.getByRole("navigation", { name: "Surgery lists" });
const chip = (page: Page, label: RegExp) => lists(page).getByRole("link", { name: label });

/* ── The source ──────────────────────────────────────────────────────────── */

test("the source: shared filter chips, the role's opening list, the planners as the surgeon filter, no page breadcrumb", () => {
  const list = read(LIST);
  expect(list).toContain('from "@/components/ui/filter-chips"');
  expect(list).toContain('label="Surgery lists"');
  // The local chip copy (WAVE-PLAN section 12) is gone.
  expect(list).not.toContain('<nav aria-label="Surgery lists"');
  expect(list).not.toMatch(/rounded-full border px-\[12px\]/);
  // D-53: the opening list comes from the role, never a fixed "awaiting".
  expect(list).toContain("defaultListTab(user.role)");
  expect(list).not.toContain(': "awaiting";');
  expect(list).toContain("tab !== opensOn");
  // UI-47: no query over every consultant; the filter is plannableSurgeons().
  expect(list).not.toMatch(/from\(consultant\)/);
  expect(list).toMatch(/Promise\.all\(\[\s*plannableSurgeons\(\),/);
  for (const [file, src] of [
    [LIST, list],
    [PLAN, read(PLAN)],
  ]) {
    expect(src, `${file} draws no page breadcrumb`).not.toContain("breadcrumb=");
  }
  // D8 (D-50): Plan Surgery's way back to the list is a button, in Title Case.
  expect(read(PLAN)).toContain("Back to Surgery List");
  expect(read(PLAN)).not.toContain("Back to surgery list");
  // D-50: the screens' other buttons read in Title Case too (D1's words where
  // Wave 2 has the same button: Back to Patient Record, Change Patient, Clear Filters).
  for (const [file, src, words] of [
    [PLAN, read(PLAN), ["Back to Patient Record", "Change Patient", "Open Patient Register", "Show Recent Patients", "Open the Surgery List"]],
    [LIST, list, ["Clear Filters", "See Cases Awaiting Review", "See Scheduled Surgeries"]],
  ] as const) {
    for (const w of words) {
      expect(src, `${file}: "${w}"`).toContain(w);
      // The sentence-case form is gone (first word kept, the rest lower case).
      expect(src, `${file}: no sentence-case "${w}"`).not.toContain(w.charAt(0) + w.slice(1).toLowerCase());
    }
  }
});

test("the source: a scheduled case past its start says so on a line of its own, so the When column stays narrow", () => {
  // On the time's line (nowrap in the table) "started, not closed" widened When by about 120px: at 1024 the
  // Scheduled list then ran 20px past its card and Open went behind a sideways scroll.
  const ui = read("src/app/(app)/surgeries/_lib/ui.tsx");
  expect(ui).toContain('<span className="block font-medium text-warn">Started, not closed</span>');
  expect(ui).not.toContain("· started, not closed");
});

/* ── D-53: the list each role opens on ───────────────────────────────────── */

for (const role of ["front_desk", "nurse"] as Role[]) {
  test(`D-53: ${role} opens Surgeries on Scheduled, and every other list names itself`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/surgeries");
    await pageShown(page);
    await expect(page).toHaveURL(/\/surgeries$/);

    const scheduled = chip(page, /^Scheduled/);
    await expect(scheduled).toHaveAttribute("aria-current", "page");
    await expect(lists(page).locator('a[aria-current="page"]')).toHaveCount(1);
    await expect(scheduled).toHaveAttribute("href", "/surgeries");
    // On the opening list the filter form sends no tab (plain /surgeries is Scheduled).
    await expect(page.locator('form[action="/surgeries"] input[name="tab"]')).toHaveCount(0);

    const awaiting = chip(page, /^Awaiting review/);
    await expect(awaiting).toHaveAttribute("href", "/surgeries?tab=awaiting");
    await awaiting.click();
    await page.waitForURL(/\/surgeries\?tab=awaiting$/);
    await pageShown(page);
    await expect(chip(page, /^Awaiting review/)).toHaveAttribute("aria-current", "page");
    await expect(chip(page, /^Scheduled/)).not.toHaveAttribute("aria-current", "page");
    // Applying a filter here stays on Awaiting review.
    await expect(page.locator('form[action="/surgeries"] input[type="hidden"][name="tab"]')).toHaveValue("awaiting");

    // A link that names its list (the dashboard's, a shared URL) opens that list.
    await page.goto("/surgeries?tab=ready");
    await pageShown(page);
    await expect(chip(page, /^Ready to schedule/)).toHaveAttribute("aria-current", "page");

    // Still a reader: nothing offers planning.
    await expect(page.locator('a[href^="/surgeries/new"]')).toHaveCount(0);
  });
}

for (const role of ["doctor", "admin"] as Role[]) {
  test(`D-53: ${role} still opens Surgeries on Awaiting review`, async ({ page }) => {
    await signInAs(page, role);
    await page.goto("/surgeries");
    await pageShown(page);
    const awaiting = chip(page, /^Awaiting review/);
    await expect(awaiting).toHaveAttribute("aria-current", "page");
    await expect(awaiting).toHaveAttribute("href", "/surgeries");
    await expect(chip(page, /^Scheduled/)).toHaveAttribute("href", "/surgeries?tab=scheduled");
    await expect(page.locator('form[action="/surgeries"] input[name="tab"]')).toHaveCount(0);
  });
}

/* ── UI-47: the surgeon filter ───────────────────────────────────────────── */

test("UI-47: the surgeon filter offers exactly the surgeons Plan Surgery offers", async ({ page }) => {
  await signInAs(page, "doctor");
  // The plan form's list: open the form for the first patient the search offers.
  await page.goto("/surgeries/new");
  await pageShown(page);
  test.skip(
    (await page.getByRole("heading", { name: "No specialty performs surgery" }).count()) > 0,
    "no specialty performs surgery on this server"
  );
  const first = page.locator('main table a[href^="/surgeries/new?patientId="]').first();
  test.skip((await first.count()) === 0, "no patient registered on this server");
  await first.click();
  await page.waitForURL(/\/surgeries\/new\?patientId=\d+/);
  await pageShown(page);
  const planSelect = page.locator('select[name="surgeonId"]');
  await expect(planSelect).toHaveCount(1);
  const planned = await planSelect
    .locator('option:not([value=""])')
    .evaluateAll((os) => os.map((o) => (o.textContent ?? "").replace(/\s+/g, " ").trim()));
  expect(planned.length, "a consultant in a specialty that performs surgery").toBeGreaterThan(0);

  await page.goto("/surgeries");
  await pageShown(page);
  const filter = page.locator('form[action="/surgeries"] select[name="surgeon"]');
  await expect(filter.locator("option").first()).toHaveText("All surgeons");
  const offered = await filter
    .locator('option:not([value=""])')
    .evaluateAll((os) => os.map((o) => (o.textContent ?? "").replace(/\s+/g, " ").trim()));
  expect(offered).toEqual(planned);
  // General Medicine performs no surgery in the demo (tests/surgery.spec.ts): not offered.
  expect(offered.some((o) => o.endsWith("· General Medicine"))).toBe(false);
});

/* ── The redesign ────────────────────────────────────────────────────────── */

test("the list: shared chips with counts, one breadcrumb navigation, the filter bar's words", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/surgeries");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Surgeries", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  // nav > ul > li > a: six lists, each its label then its count (inside the link).
  await expect(lists(page).locator("ul > li > a")).toHaveCount(6);
  for (const label of [
    "Awaiting review",
    "Decisions pending follow-up",
    "Ready to schedule",
    "Scheduled",
    "Completed",
    "Cancelled / Not fit",
  ]) {
    await expect(chip(page, new RegExp(`^${rx(label)}\\s*[\\d,]+$`))).toHaveCount(1);
  }
  const form = page.locator('form[action="/surgeries"]');
  for (const label of ["Surgeon", "From", "To"]) {
    await expect(form.locator("label").filter({ hasText: new RegExp(`^${label}`) })).toHaveCount(1);
    // The shared Label names its control (htmlFor).
    await expect(form.getByLabel(label, { exact: true })).toHaveCount(1);
  }
  await expect(form.getByRole("button", { name: "Apply" })).toBeVisible();
  await expect(form).toContainText("Range: date planned");
  await expect(page.getByRole("link", { name: "Plan Surgery" }).first()).toHaveAttribute("href", "/surgeries/new");
});

test("Plan Surgery: no page breadcrumb; the way back to the list is the header action", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/surgeries/new");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Plan Surgery", exact: true })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  const main = page.getByRole("main");
  const back = main.getByRole("link", { name: "Back to Surgery List", exact: true });
  // With no specialty performing surgery the empty state offers the list instead.
  if ((await main.getByRole("heading", { name: "No specialty performs surgery" }).count()) === 0) {
    await expect(back).toHaveAttribute("href", "/surgeries");
    await expect(page.getByRole("search")).toBeVisible();
    await expect(page.getByRole("textbox", { name: "Search patients by name, UHID or phone" })).toBeVisible();
  }
});
