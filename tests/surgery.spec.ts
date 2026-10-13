import { expect, test, type Page } from "@playwright/test";

/**
 * Surgery / OT scheduling.
 *
 * A doctor plans a surgery from a patient's record and schedules it; a second
 * surgery booked into the same theatre at an overlapping time is refused and
 * the refusal names the clash; completing before the start is refused; a
 * reschedule is kept on the record with its reason; cancelling needs a reason;
 * the front desk reads the OT list and the record without any action.
 *
 * WRITES DATA, like the demo journey: reset the demo afterwards. Each run books
 * a random day months ahead and ends by cancelling what it scheduled, so runs
 * never collide with each other's bookings.
 */

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, who: string, landsOn: RegExp) {
  await page.goto("/login");
  await page.getByRole("button", { name: who }).click();
  await page.waitForURL(landsOn);
}
const asDoctor = (page: Page) => signIn(page, "Dr. Ramesh Varma, Doctor", /\/doctor$/);
const asFrontDesk = (page: Page) => signIn(page, "Sujatha Kumari, Front Desk", /\/opd$/);

const pad = (n: number) => String(n).padStart(2, "0");
const DAY_AHEAD = 60 + Math.floor(Math.random() * 240);
const HOUR = 8 + Math.floor(Math.random() * 5);
const day = (() => {
  const d = new Date();
  d.setDate(d.getDate() + DAY_AHEAD);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
})();
/** A datetime-local value on this run's day. */
const at = (hour: number, minute = 0) => `${day}T${pad(hour)}:${pad(minute)}`;

const FIRST = "Laparoscopic cholecystectomy";
const SECOND = "Open reduction and internal fixation, right distal radius";
let firstUrl = "";
let secondUrl = "";

function panel(page: Page, title: string) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: title, exact: true }) }).first();
}

test("a doctor plans a surgery from the patient record and schedules it", async ({ page }) => {
  await asDoctor(page);
  await page.goto("/patients/3");
  await page.getByRole("link", { name: "Plan Surgery" }).first().click();
  await page.waitForURL(/\/surgeries\/new\?patientId=3$/);

  await page.getByLabel("Procedure").fill(FIRST);
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  firstUrl = new URL(page.url()).pathname;
  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
  await expect(page.getByText("Surgery planned.").first()).toBeVisible();

  await page.getByLabel("Start").fill(at(HOUR));
  await page.getByLabel("Theatre").selectOption("OT 2");
  await page.getByLabel("Duration (minutes)").fill("90");
  await page.getByRole("button", { name: "Schedule Surgery" }).click();
  await expect(page.getByText(/^Surgery scheduled in OT 2/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" })).toBeVisible();
  await expect(panel(page, "Status History")).toContainText("Scheduled");
});

test("a second surgery in the same theatre at an overlapping time is refused", async ({ page }) => {
  await asDoctor(page);
  await page.goto("/surgeries/new?patientId=4");
  await page.getByLabel("Procedure").fill(SECOND);
  await page.getByLabel("Surgeon").selectOption({ label: "Dr. Srinivas Rao · Orthopaedics" });
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  secondUrl = new URL(page.url()).pathname;
  expect(secondUrl).not.toBe(firstUrl);

  // 30 minutes into the first surgery's 90, same theatre, another surgeon.
  await page.getByLabel("Start").fill(at(HOUR, 30));
  await page.getByLabel("Theatre").selectOption("OT 2");
  await page.getByLabel("Duration (minutes)").fill("60");
  await page.getByRole("button", { name: "Schedule Surgery" }).click();

  const refusal = page.getByRole("alert").filter({ hasText: "OT 2 is already booked at that time" });
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText(FIRST);
  await expect(refusal).toContainText("Dr. Ramesh Varma");
  // Nothing changed: still planned, and the form keeps what was typed.
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toBeVisible();
  await expect(page.getByLabel("Theatre")).toHaveValue("OT 2");
  await expect(page.getByLabel("Start")).toHaveValue(at(HOUR, 30));
});

test("completing a surgery before its start time is refused", async ({ page }) => {
  await asDoctor(page);
  await page.goto(firstUrl);
  await page.getByRole("button", { name: "Mark Completed" }).click();
  await expect(page.getByText(/^Not recorded\. This surgery is scheduled to start on/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" })).toBeVisible();
  await expect(panel(page, "Status History")).not.toContainText("Completed");
});

test("rescheduling needs a reason and is kept on the record", async ({ page }) => {
  await asDoctor(page);
  await page.goto(firstUrl);
  await page.getByLabel("Start").fill(at(HOUR + 3));
  const reason = "Surgeon requested a later start on the same day";
  await page.getByLabel("Reason for rescheduling").fill(reason);
  await page.getByRole("button", { name: "Reschedule Surgery" }).click();
  await expect(page.getByText(/^Surgery moved to/).first()).toBeVisible();
  const history = panel(page, "Reschedules");
  await expect(history).toContainText("Rescheduled");
  await expect(history).toContainText(reason);
  await expect(panel(page, "Status History")).toContainText(reason);
});

test("the front desk reads the OT list and the record, with no actions", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto(firstUrl);
  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
  for (const name of ["Schedule Surgery", "Mark Completed", "Reschedule Surgery", "Cancel Surgery"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByText("Doctors schedule, reschedule, complete or cancel surgeries.")).toBeVisible();

  await page.goto(`/surgeries?tab=upcoming&from=${day}&to=${day}`);
  await expect(page.getByRole("row").filter({ hasText: FIRST })).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan Surgery" })).toHaveCount(0);

  await page.goto("/patients/3?tab=surgeries");
  await expect(page.getByRole("row").filter({ hasText: FIRST }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan Surgery" })).toHaveCount(0);

  await page.goto("/surgeries/new?patientId=3");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
});

test("the surgery screens fit a phone and carry no em dashes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await asDoctor(page);
  for (const path of [`/surgeries?tab=upcoming&from=${day}&to=${day}`, "/surgeries", firstUrl, "/surgeries/new", "/surgeries/new?patientId=3", "/patients/3?tab=surgeries"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const { scrollWidth, clientWidth, text } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      text: [document.body.innerText, ...Array.from(document.querySelectorAll("option"), (o) => o.textContent ?? "")].join("\n"),
    }));
    expect(scrollWidth, `${path} has no horizontal page overflow`).toBeLessThanOrEqual(clientWidth + 1);
    expect(text.includes(String.fromCharCode(0x2014)), `${path} contains no em dashes`).toBe(false);
  }
});

test("cancelling requires a reason", async ({ page }) => {
  await asDoctor(page);
  await page.goto(secondUrl);
  // Blank after trimming: passes the browser's required check, refused by the server.
  await page.getByLabel("Reason for cancelling").fill("   ");
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await expect(page.getByText(/^Not cancelled\./).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toBeVisible();

  const reason = "Patient chose to have the procedure at another hospital";
  await page.getByLabel("Reason for cancelling").fill(reason);
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await expect(page.getByText("Surgery cancelled.", { exact: true }).first()).toBeVisible();
  await expect(panel(page, "Surgery Cancelled")).toContainText(reason);
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toHaveCount(0);

  // Leave nothing scheduled behind: the first surgery is cancelled too.
  await page.goto(firstUrl);
  await page.getByLabel("Reason for cancelling").fill("Patient asked to postpone the surgery");
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await expect(page.getByText(/^Surgery cancelled\. OT 2 is free at that time again\./).first()).toBeVisible();
});
