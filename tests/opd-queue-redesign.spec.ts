import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type NewPatient, type Registered } from "./support/journey";
import { pageShown, rowFor } from "./support/ui";

/**
 * The OPD Queue redesign (/doctor) is presentation only. This locks what it
 * must not change:
 *
 *  1. The heading's Inpatients link (D-42: it was "My Inpatients") goes to
 *     /doctor/inpatients.
 *  2. Each row's patient link and Open Consultation open that visit's
 *     consultation (/doctor/consult/<id>); a role that may not consult (the
 *     administrator) gets a View Visit link to the same place.
 *  3. Close visit still asks for a reason before it closes (the fold-out with
 *     a required reason and its own Close Visit button), and still closes.
 *  4. The summary's figures are the rows' own counts, as before: Booked today
 *     (visits started today), Ready to see (Vitals Done), Awaiting vitals
 *     (Waiting) and Seen (everything past consultation).
 *  5. Triage and status read as words, not only colour.
 *  6. No page-level horizontal scroll at 390, 768, 1024, 1440 and 1920 px, and
 *     every row's actions are visible, unclipped and on one line.
 *
 * WRITES DATA (two patients, two walk-in visits, one consultation opened, one
 * visit closed Left Without Being Seen): run it on a disposable copy.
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

const person = (name: string, sex: "Male" | "Female", age: string, prefix: string): NewPatient => ({
  name,
  age,
  sex,
  phone: `${prefix}${RUN}`,
  address: "12, Station Road, Shivajinagar, Pune 411005",
});

let first: Registered;
let second: Registered;

/** The visit rows of the queue (header row excluded). */
function visitRows(page: Page): Locator {
  return page.locator("table tbody tr");
}

/** A summary figure: the `.microlabel` holding the label, and its cell. */
function figure(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${label}$`, "i") })
    .first()
    .locator("xpath=..");
}

async function figureValue(page: Page, label: string): Promise<number> {
  const text = await figure(page, label).innerText();
  const n = text.match(/\b\d+\b/)?.[0];
  expect(n, `${label} shows a number`).toBeTruthy();
  return Number(n);
}

/** The row's status word: the queue's status badge text, matched exactly. */
async function statusOf(row: Locator): Promise<string> {
  for (const s of STATUS_WORDS) {
    if (await row.getByText(s, { exact: true }).count()) return s;
  }
  return "";
}

test("set up: two walk-in visits on today's queue", async ({ page }) => {
  await signInAs(page, "front_desk");
  first = await registerPatient(page, person("Meenakshi Sundaram Iyer", "Female", "54", "81"));
  await bookWalkIn(page, first.id, DEPARTMENT);
  second = await registerPatient(page, person("Ravindra Kumar Deshpande", "Male", "61", "82"));
  await bookWalkIn(page, second.id, DEPARTMENT);
});

test("Inpatients, the patient link and Open Consultation keep their targets", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "OPD Queue" })).toBeVisible();

  const inpatients = page.locator("#main-content").getByRole("link", { name: "Inpatients", exact: true });
  await expect(inpatients).toBeVisible();
  await expect(inpatients).toHaveAttribute("href", "/doctor/inpatients");

  const row = rowFor(page, first.uhid);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(DEPARTMENT);
  const id = (await row.locator("[data-close-visit]").getAttribute("data-close-visit")) ?? "";
  expect(id).toMatch(/^\d+$/);
  await expect(row.getByRole("link").first()).toHaveAttribute("href", `/doctor/consult/${id}`);
  await expect(row.getByRole("link").first()).toHaveText(first.name);

  const open = row.getByRole("button", { name: "Open Consultation" });
  await expect(open).toBeVisible();
  await open.click();
  await page.waitForURL(new RegExp(`/doctor/consult/${id}$`));

  await page.goto("/doctor");
  await expect(rowFor(page, first.uhid)).toContainText("In Consultation");

  await page.locator("#main-content").getByRole("link", { name: "Inpatients", exact: true }).click();
  await page.waitForURL(/\/doctor\/inpatients$/);
});

test("the administrator reads the visit through View Visit, without Open Consultation", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/doctor");
  await pageShown(page);
  const row = rowFor(page, second.uhid);
  await expect(row).toHaveCount(1);
  await expect(row.getByRole("button", { name: "Open Consultation" })).toHaveCount(0);
  const view = row.getByRole("link", { name: /^View (Visit|Note)$/ });
  await expect(view).toHaveAttribute("href", /^\/doctor\/consult\/\d+$/);
  const patientHref = await row.getByRole("link").first().getAttribute("href");
  await expect(view).toHaveAttribute("href", patientHref!);
});

test("summary figures equal the rows' own counts", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  const rows = visitRows(page);
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);

  const statuses: string[] = [];
  let carried = 0;
  for (let i = 0; i < n; i++) {
    const row = rows.nth(i);
    const s = await statusOf(row);
    expect(s, `row ${i + 1} shows its status in words`).not.toBe("");
    statuses.push(s);
    // A visit from an earlier day shows its date under the time.
    if (/\d{4}/.test(await row.locator('td[data-label="Time"]').innerText())) carried += 1;
  }
  const count = (s: string) => statuses.filter((x) => x === s).length;

  expect(await figureValue(page, "Booked today")).toBe(n - carried);
  expect(await figureValue(page, "Ready to see")).toBe(count("Vitals Done"));
  expect(await figureValue(page, "Awaiting vitals")).toBe(count("Waiting"));
  expect(await figureValue(page, "Seen")).toBe(statuses.filter((s) => !PENDING.includes(s)).length);
  await expect(page.getByText(`${n - carried} booked today`)).toBeVisible();
});

test("triage and status read as words", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  await expect(rowFor(page, second.uhid).getByText("Waiting", { exact: true })).toBeVisible();
  for (const badge of await page.locator("table tbody tr [data-acuity]").all()) {
    await expect(badge).toContainText(/^(Red: immediate|Amber: urgent|Green: standard)/);
    await expect(badge).toContainText("Casualty");
  }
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
    await signInAs(page, "doctor");
    await page.goto("/doctor");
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
      const action = row.getByRole("button", { name: /^(Open Consultation|View Note)$/ });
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

// The queue card clips its overflow (rounded corners), so an action that leaves the
// card is cut off even when it is inside the viewport: check against the card itself.
for (const w of [1280, 1440, 1920]) {
  test(`every row's actions sit inside the queue card at ${w}px`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await signInAs(page, "doctor");
    await page.goto("/doctor");
    await pageShown(page);
    const out = await page.evaluate(() => {
      const card = document.querySelector("table")!.parentElement!;
      const cs = getComputedStyle(card);
      const c = card.getBoundingClientRect();
      const left = c.left + parseFloat(cs.borderLeftWidth);
      const right = c.right - parseFloat(cs.borderRightWidth);
      const bad: string[] = [];
      let checked = 0;
      for (const [i, tr] of [...document.querySelectorAll("table tbody tr")].entries()) {
        const td = tr.lastElementChild!;
        for (const el of [td.querySelector("form button, a"), td.querySelector("[data-close-visit] > summary")]) {
          if (!el) continue;
          checked += 1;
          const r = el.getBoundingClientRect();
          if (r.left < left - 0.5 || r.right > right + 0.5 || el.scrollWidth > el.clientWidth + 0.5)
            bad.push(`row ${i + 1} "${el.textContent?.trim()}" [${r.left.toFixed(1)}..${r.right.toFixed(1)}] card [${left.toFixed(1)}..${right.toFixed(1)}]`);
        }
      }
      return { checked, bad };
    });
    expect(out.checked, "rows with actions to check").toBeGreaterThan(0);
    expect(out.bad, "actions inside the queue card, text whole").toEqual([]);
  });
}

test("Close visit still asks for a reason, then closes the visit", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto("/doctor");
  await pageShown(page);
  const row = rowFor(page, second.uhid);
  const control = row.locator("[data-close-visit]");
  await expect(control.locator("summary")).toHaveText(/Close visit/);
  // Folded shut: nothing closes from the row in one click.
  await expect(control.getByRole("button", { name: "Close Visit", exact: true })).toBeHidden();

  await control.locator("summary").click();
  const confirm = control.getByRole("button", { name: "Close Visit", exact: true });
  await expect(confirm).toBeVisible();
  // No reason chosen: the form is not sent and the visit stays.
  await confirm.click();
  await expect(page).toHaveURL(/\/doctor$/);
  await expect(rowFor(page, second.uhid)).toHaveCount(1);

  await control.getByRole("combobox", { name: "Reason for closing the visit" }).selectOption({
    label: "Left before being called in",
  });
  await confirm.click();
  await page.waitForURL(/\/doctor$/);
  await expect(
    page.getByText("Visit closed as Left Without Being Seen. It has left the queues.", { exact: true }).first()
  ).toBeVisible();
  await expect(rowFor(page, second.uhid)).toHaveCount(0);
});
