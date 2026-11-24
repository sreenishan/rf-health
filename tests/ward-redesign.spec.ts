import { expect, test, type Locator, type Page } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown, panel } from "./support/ui";

/**
 * Wave 3 T4: Ward Patients (/nurse/inpatients) and the Ward Chart
 * (/nurse/inpatients/<id>) on the shared design set, and the doctor's menu
 * names (D-42). Presentation only; this locks what must not change and the
 * approved presentation items:
 *
 *  1. Ward Patients: one row (role row) per patient in a bed, whose first
 *     link (the name) and "Ward Chart" both open that stay's chart; the
 *     "In a bed" figure equals the rows; one breadcrumb only (the header's).
 *  2. No page-level horizontal scroll at 390, 768, 1024, 1440 and 1920 px,
 *     and every Ward Chart button visible inside the viewport.
 *  3. Ward Chart: no page breadcrumb; the panels the other specs read keep
 *     their titles; the stay's figures keep their labels; the "last" stamps
 *     are dated unless today (UI-08: "4:35 pm", "Yesterday, 4:35 pm",
 *     "13 Oct, 7:15 am").
 *  4. The doctor's menu says "OPD Queue" and "Inpatients" (D-42).
 *
 * Read-only: it only opens pages (the demo data's inpatients). If no bed is
 * occupied, the list checks pass on the empty state and the chart checks skip.
 */

/** A stamp as fmtWhen prints it. */
const WHEN = /^(\d{1,2}:\d{2} [ap]m|Yesterday, \d{1,2}:\d{2} [ap]m|\d{2} [A-Z][a-z]{2}( \d{4})?, \d{1,2}:\d{2} [ap]m)$/;

/** The patient rows of the ward list (not the ward bands): each holds a chart link. */
function patientRows(page: Page): Locator {
  return page.getByRole("row").filter({ has: page.locator('a[href^="/nurse/inpatients/"]') });
}

/** A summary figure: the `.microlabel` holding the label, and its cell. */
function figure(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${label}$`, "i") })
    .first()
    .locator("xpath=..");
}

test("Ward Patients: rows open their chart by the name and by Ward Chart; the figures count the rows", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse/inpatients");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Ward Patients" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);

  const rows = patientRows(page);
  const n = await rows.count();
  if (n === 0) {
    await expect(page.getByText("No patients in the wards")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to OPD Queue" })).toHaveAttribute("href", "/nurse");
    return;
  }
  await expect(figure(page, "In a bed")).toContainText(String(n));
  for (const label of ["Wards", "Admitted today", "Longest stay"]) await expect(figure(page, label)).toBeVisible();

  for (let i = 0; i < Math.min(n, 10); i++) {
    const row = rows.nth(i);
    const first = row.getByRole("link").first();
    const href = (await first.getAttribute("href")) ?? "";
    expect(href).toMatch(/^\/nurse\/inpatients\/\d+$/);
    await expect(row.getByRole("link", { name: "Ward Chart" })).toHaveAttribute("href", href);
    await expect(row).toContainText(/RFH\/\d{4}\/\d{5}/);
    await expect(row).toContainText(/Day \d+/);
  }
});

for (const [w, h] of [
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`Ward Patients: no page-level horizontal scroll, Ward Chart in view at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await signInAs(page, "nurse");
    await page.goto("/nurse/inpatients");
    await pageShown(page);
    const sx = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sx.sw, "no page-level horizontal scroll").toBeLessThanOrEqual(sx.cw);

    const rows = patientRows(page);
    const n = Math.min(await rows.count(), 8);
    for (let i = 0; i < n; i++) {
      const action = rows.nth(i).getByRole("link", { name: "Ward Chart" });
      await action.scrollIntoViewIfNeeded();
      await expect(action).toBeVisible();
      const fit = await action.evaluate((e) => {
        const r = e.getBoundingClientRect();
        return { inside: r.left >= 0 && r.right <= document.documentElement.clientWidth, whole: e.scrollWidth <= e.clientWidth + 1 };
      });
      expect(fit.inside, `row ${i + 1}: Ward Chart inside the viewport`).toBe(true);
      expect(fit.whole, `row ${i + 1}: Ward Chart not clipped`).toBe(true);
    }
  });
}

test("Ward Chart: no page breadcrumb, the panels and figures keep their names, the stamps are dated", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse/inpatients");
  await pageShown(page);
  const first = patientRows(page).first();
  test.skip((await first.count()) === 0, "no patient in a bed in the demo data");
  await first.getByRole("link", { name: "Ward Chart" }).click();
  await page.waitForURL(/\/nurse\/inpatients\/\d+$/);
  await pageShown(page);

  await expect(page.getByRole("heading", { level: 1, name: "Ward Chart" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  await expect(page.locator("#main-content").getByRole("link", { name: "Ward Patients", exact: true })).toHaveCount(0);
  // The way back the old breadcrumb gave is the header action (Wave 3 integration).
  await expect(page.locator("#main-content").getByRole("link", { name: "Back to Ward Patients" })).toHaveAttribute(
    "href",
    "/nurse/inpatients"
  );

  // The Nursing Notes table became the ward round and nursing notes list (hospital feedback round 1, 1.4).
  for (const title of [/^Latest observations$/, /^Ward Round and Nursing Notes$/, /^Vitals Chart$/, /^Bed Moves and Consultant Changes$/]) {
    await expect(panel(page, title)).toBeVisible();
  }
  await expect(page.locator("#note-form")).toHaveCount(1);
  await expect(page.locator("#vitals-form")).toHaveCount(1);

  for (const label of ["Day of stay", "Bed", "Readings charted", "Notes charted", "Consultant", "Admitted", "Admission type", "Attendant"]) {
    await expect(page.locator(".microlabel").filter({ hasText: new RegExp(`^${label}$`, "i") }).first()).toBeVisible();
  }
  for (const label of ["Readings charted", "Notes charted"]) {
    const note = (await figure(page, label).locator("span").last().innerText()).trim();
    if (note !== "none yet") expect(note.replace(/^last /, ""), `${label}: ${note}`).toMatch(WHEN);
  }
});

test("the doctor's menu names its lists OPD Queue and Inpatients (D-42)", async ({ page }) => {
  await signInAs(page, "doctor");
  const menu = page.locator("[data-app-sidebar]");
  await expect(menu.getByRole("link", { name: "OPD Queue", exact: true })).toHaveAttribute("href", "/doctor");
  await expect(menu.getByRole("link", { name: "Inpatients", exact: true })).toHaveAttribute("href", "/doctor/inpatients");
  // No "My OPD Queue" or "My Inpatients". The only "My …" entries are the
  // self-service ones every login has since Step 5d/5e (SELF_SERVICE_NAV).
  await expect(menu.getByRole("link", { name: /^My / })).toHaveText(["My Leave", "My Requests"]);
});
