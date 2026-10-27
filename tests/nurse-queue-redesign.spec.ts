import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type NewPatient, type Registered } from "./support/journey";
import { pageShown, panel, rowFor } from "./support/ui";

/**
 * The nurse's OPD queue and Record Vitals redesign (Wave 3 T2) is
 * presentation only. This locks what it must not change, and the look it
 * takes from the OPD Queue (#22):
 *
 *  1. The heading: h1 "OPD Queue", the day and "N booked today" under it.
 *  2. The summary's figures are the rows' own counts, as before: Awaiting
 *     vitals (Waiting), Vitals recorded (rows with a reading), Seen by doctor
 *     (everything past consultation) and Booked today (visits started today);
 *     each `.microlabel` holds exactly its label and its cell holds the number.
 *  3. Status and triage read as words: each row's status pill shows its
 *     ENCOUNTER_STATUS word with one icon; a casualty row's `[data-acuity]`
 *     says "Red: immediate" / "Amber: urgent" / "Green: standard" and
 *     "Casualty" (D-41).
 *  4. The actions keep their targets: Record Vitals (a waiting visit) and
 *     View Vitals (the administrator, D-09) open /nurse/vitals/<id>; the
 *     administrator is offered no Record Vitals.
 *  5. No page-level horizontal scroll at 390, 768, 1024, 1440 and 1920 px,
 *     and every row's action is visible, unclipped and on one line.
 *  6. Record Vitals has no page breadcrumb of its own: the app header's is
 *     the one navigation named Breadcrumb; its h1, panels and form are there.
 *
 * WRITES DATA (one patient, one walk-in visit): run it on a disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const STATUS_WORDS = [
  "Waiting",
  "Vitals Done",
  "In Consultation",
  "Consulted",
  "Admission Advised",
  "Admitted",
  "Discharged",
  "Billed",
  "Entered in Error",
  "Left Without Being Seen",
];
const PENDING = ["Waiting", "Vitals Done", "In Consultation"];

const PERSON: NewPatient = {
  name: "Sivagami Ramasamy",
  age: "62",
  sex: "Female",
  phone: `70${RUN}`,
  address: "No. 11, Periyar Nagar, Erode 638009",
};

let walkIn: Registered;

/** The visit rows of the queue (header row excluded). */
function visitRows(page: Page): Locator {
  return page.locator("table tbody tr");
}

/** A summary figure: the `.microlabel` holding exactly the label, and its cell. */
function figure(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${label}$`) })
    .first()
    .locator("xpath=..");
}

async function figureValue(page: Page, label: string): Promise<number> {
  const text = await figure(page, label).innerText();
  const n = text.match(/\b\d+\b/)?.[0];
  expect(n, `${label} shows a number`).toBeTruthy();
  return Number(n);
}

/** The row's status word: the status pill's text, matched exactly. */
async function statusOf(row: Locator): Promise<string> {
  for (const s of STATUS_WORDS) {
    if (await row.getByText(s, { exact: true }).count()) return s;
  }
  return "";
}

test("set up: a walk-in visit on today's queue", async ({ page }) => {
  await signInAs(page, "front_desk");
  walkIn = await registerPatient(page, PERSON);
  await bookWalkIn(page, walkIn.id, DEPARTMENT);
});

test("the heading names the day and the visits booked today", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "OPD Queue" })).toBeVisible();
  const rows = visitRows(page);
  const n = await rows.count();
  let carried = 0;
  for (let i = 0; i < n; i++) {
    if (/\d{4}/.test(await rows.nth(i).locator('td[data-label="Booked"]').innerText())) carried += 1;
  }
  await expect(page.getByText(`${n - carried} booked today`, { exact: true })).toBeVisible();
});

test("summary figures equal the rows' own counts", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  const rows = visitRows(page);
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);

  const statuses: string[] = [];
  let carried = 0;
  let withReading = 0;
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const s = await statusOf(row);
    expect(s, `row ${i + 1} shows its status in words`).not.toBe("");
    statuses.push(s);
    if (/\d{4}/.test(await row.locator('td[data-label="Booked"]').innerText())) carried += 1;
    if (!(await row.locator('td[data-label="Vitals"]').innerText()).includes("Awaiting vitals")) withReading += 1;
  }
  const count = (s: string) => statuses.filter((x) => x === s).length;

  expect(await figureValue(page, "Awaiting vitals")).toBe(count("Waiting"));
  expect(await figureValue(page, "Vitals recorded")).toBe(withReading);
  expect(await figureValue(page, "Seen by doctor")).toBe(statuses.filter((s) => !PENDING.includes(s)).length);
  expect(await figureValue(page, "Booked today")).toBe(n - carried);
  // The figures are one card of cells, as on the OPD Queue.
  await expect(page.getByRole("region", { name: "Queue summary" })).toBeVisible();
});

test("status and triage read as words; the status pill carries one icon", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  const row = rowFor(page, walkIn.uhid);
  await expect(row).toHaveCount(1);
  const waiting = row.getByText("Waiting", { exact: true });
  await expect(waiting).toBeVisible();
  await expect(waiting.locator("svg")).toHaveCount(1);
  for (const badge of await page.locator("table tbody tr [data-acuity]").all()) {
    await expect(badge).toContainText(/^(Red: immediate|Amber: urgent|Green: standard)/);
    await expect(badge).toContainText("Casualty");
  }
});

test("Record Vitals and the administrator's View Vitals keep their targets", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  const record = rowFor(page, walkIn.uhid).getByRole("link", { name: "Record Vitals" });
  await expect(record).toBeVisible();
  const href = (await record.getAttribute("href")) ?? "";
  expect(href).toMatch(/^\/nurse\/vitals\/\d+$/);

  await signInAs(page, "admin");
  await page.goto("/nurse");
  await pageShown(page);
  const row = rowFor(page, walkIn.uhid);
  await expect(row.getByRole("link", { name: "Record Vitals" })).toHaveCount(0);
  await expect(row.getByRole("link", { name: "View Vitals" })).toHaveAttribute("href", href);
});

for (const [w, h] of [
  [390, 844],
  [768, 1024],
  [1024, 768],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`no page-level horizontal scroll and unclipped actions at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await signInAs(page, "nurse");
    await page.goto("/nurse");
    await pageShown(page);
    const sx = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      cw: document.documentElement.clientWidth,
    }));
    expect(sx.sw, "no page-level horizontal scroll").toBeLessThanOrEqual(sx.cw);

    const rows = visitRows(page);
    const n = Math.min(await rows.count(), 12);
    for (let i = 0; i < n; i++) {
      const row = rows.nth(i);
      const action = row.getByRole("link", { name: /^(Record Vitals|Repeat Reading)$/ });
      const close = row.locator("[data-close-visit] > summary");
      for (const el of [action, close]) {
        if (!(await el.count())) continue;
        await el.scrollIntoViewIfNeeded();
        await expect(el).toBeVisible();
        const fit = await el.evaluate((e) => {
          const r = e.getBoundingClientRect();
          const lh = parseFloat(getComputedStyle(e).lineHeight) || 20;
          return {
            unclipped: e.scrollWidth <= e.clientWidth + 1,
            inside: r.left >= 0 && r.right <= document.documentElement.clientWidth,
            oneLine: r.height < lh * 2 + 12,
          };
        });
        expect(fit.unclipped, `row ${i + 1} action text not clipped`).toBe(true);
        expect(fit.inside, `row ${i + 1} action inside the viewport`).toBe(true);
        expect(fit.oneLine, `row ${i + 1} action on one line`).toBe(true);
      }
    }
  });
}

test("Record Vitals draws no breadcrumb of its own; its title, panels and form are there", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  const href = (await rowFor(page, walkIn.uhid).getByRole("link", { name: "Record Vitals" }).getAttribute("href")) ?? "";
  await page.goto(href);
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Record Vitals" })).toBeVisible();
  // One breadcrumb only: the app header's (the page draws none of its own).
  await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
  await expect(page.locator("#main-content").getByRole("link", { name: "OPD Queue", exact: true })).toHaveCount(0);
  // The way back the old breadcrumb gave is the header action (Wave 3 integration).
  await expect(page.locator("#main-content").getByRole("link", { name: "Back to OPD Queue" })).toHaveAttribute("href", "/nurse");
  await expect(page.getByText(DEPARTMENT).first()).toBeVisible();
  await expect(panel(page, /^Observations$/).locator('input[name="bp"]')).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Vitals" })).toBeVisible();
});
