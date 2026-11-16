import { expect, test, type Page } from "@playwright/test";
import { panel } from "./support/ui";

/**
 * Surgery cases, the owner-approved workflow end to end:
 *
 *   a doctor plans a case for an Orthopaedics surgeon (a specialty that
 *   performs surgery) with a tentative date and preferred theatre, sends it for
 *   review, records "additional investigations", resumes the review, records
 *   "fit", and schedules it; a second case found fit and booked into the same
 *   theatre at an overlapping time is refused, naming the clash; before the
 *   start Mark Completed is disabled, and a completion sent anyway is refused
 *   (tests/surgery-mark-completed.spec.ts: enabled once the start has passed);
 *   the administrator is offered no move on the case, the decision included
 *   (D-09: surgery is a doctor's); with Orthopaedics' surgery capability turned
 *   off by the administrator, Orthopaedics surgeons are no longer offered to the
 *   doctor for planning while the existing case still shows and can still be
 *   cancelled (capability is turned back on in finally).
 *
 * Needs /surgeries in the doctor's, the front desk's and the nurse's menus
 * (NAV_BY_ROLE in src/lib/access.ts) and migration 0008 applied.
 *
 * WRITES DATA, like the demo journey: reset the demo afterwards. Each run books
 * a random day months ahead and ends by cancelling what it planned, so runs
 * never collide with each other's bookings.
 */

test.describe.configure({ mode: "serial" });

async function signIn(page: Page, who: RegExp, landsOn: RegExp) {
  await page.goto("/login");
  await page.getByRole("button", { name: who }).click();
  await page.waitForURL(landsOn);
}
const asDoctor = (page: Page) => signIn(page, /Dr\. Ramesh Varma, Doctor/, /\/doctor\/dashboard$/);
const asAdmin = (page: Page) => signIn(page, /, Administrator$/, /\/dashboard/);
const asFrontDesk = (page: Page) => signIn(page, /, Front Desk$/, /\/opd$/);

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

const ORTHO_SURGEON = "Dr. Srinivas Rao · Orthopaedics";
const OBG_SURGEON = "Dr. Padmaja Nair · Obstetrics & Gynaecology";
const FIRST = "Total knee replacement, left knee";
const SECOND = "Total abdominal hysterectomy";
const INVESTIGATIONS_LIST = "2D echocardiography and HbA1c before anaesthesia clearance";
const INVESTIGATIONS_NOTES = "Exertional breathlessness reported at review; cardiac status to be confirmed first.";
const FIT_NOTES = "Echocardiography normal, HbA1c 6.4%. Fit for surgery under spinal anaesthesia.";
let firstUrl = "";
let secondUrl = "";

/** Turn Orthopaedics' "Performs surgery" on or off in Masters, Specialties (as the administrator). */
async function setOrthopaedicsSurgery(page: Page, on: boolean) {
  await page.goto("/masters/specialties");
  await page.getByRole("link", { name: "Edit Orthopaedics", exact: true }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
  const form = panel(page, "Edit Orthopaedics").locator("form");
  const box = form.getByLabel(/^Performs surgery/);
  if (on) await box.check();
  else await box.uncheck();
  await form.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(/\/masters\/specialties$/);
}

/** The decision form: choose an outcome, write the notes. */
async function decide(page: Page, outcome: RegExp, notes: string) {
  const form = panel(page, "Record Decision");
  await form.getByRole("radio", { name: outcome }).check();
  await form.getByLabel("Decision notes").fill(notes);
  return form;
}

test("a doctor plans a case for an Orthopaedics surgeon and sends it for review", async ({ page }) => {
  // Whatever an earlier, interrupted run left behind: Orthopaedics performs surgery.
  await asAdmin(page);
  await setOrthopaedicsSurgery(page, true);

  await asDoctor(page);
  await page.goto("/patients/3");
  await page.getByRole("link", { name: "Plan Surgery" }).first().click();
  await page.waitForURL(/\/surgeries\/new\?patientId=3$/);

  // Only surgery-capable specialties are offered, and nobody is preselected for
  // a doctor who is not a surgeon.
  const surgeon = page.getByLabel("Surgeon");
  await expect(surgeon).toHaveValue("");
  await expect(surgeon.locator("option", { hasText: "General Medicine" })).toHaveCount(0);

  await page.getByLabel("Procedure").fill(FIRST);
  await surgeon.selectOption({ label: ORTHO_SURGEON });
  await page.getByLabel("Planned anaesthesia").fill("Spinal with adductor canal block");
  await page.getByLabel("Tentative date").fill(day);
  await page.getByLabel("Preferred theatre").selectOption("OT 2");
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  firstUrl = new URL(page.url()).pathname;

  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
  await expect(page.getByText(/^Surgery planned as tentative\./).first()).toBeVisible();
  await expect(panel(page, "Status History")).toContainText("Tentative");
  // A tentative date reserves nothing: there is no Schedule form yet.
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toHaveCount(0);

  await page.getByRole("button", { name: "Send for Review" }).click();
  await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
  await expect(panel(page, "Status History")).toContainText("Under review");
  await expect(page.getByRole("button", { name: "Record Decision" })).toBeVisible();
});

test("investigations, then a resumed review, then fit, then scheduled", async ({ page }) => {
  await asDoctor(page);
  await page.goto(firstUrl);

  // Blank-after-trim notes pass the browser's required check and are refused by the server.
  const form = await decide(page, /^Additional investigations/, "   ");
  await form.getByLabel("Investigations required").fill(INVESTIGATIONS_LIST);
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Not recorded\. Write the decision notes/).first()).toBeVisible();
  await expect(panel(page, "Status History")).not.toContainText("Investigations needed");

  // The investigations decision needs the list; notes alone are refused.
  await decide(page, /^Additional investigations/, INVESTIGATIONS_NOTES);
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Not recorded\. List the additional investigations required/).first()).toBeVisible();

  const again = await decide(page, /^Additional investigations/, INVESTIGATIONS_NOTES);
  await again.getByLabel("Investigations required").fill(INVESTIGATIONS_LIST);
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Recorded: additional investigations needed\./).first()).toBeVisible();

  const decision = panel(page, "Fitness Decision");
  await expect(decision).toContainText("Additional investigations");
  await expect(decision).toContainText("Dr. Ramesh Varma");
  await expect(decision).toContainText(INVESTIGATIONS_NOTES);
  await expect(decision).toContainText(INVESTIGATIONS_LIST);
  await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toHaveCount(0);

  await page.getByRole("button", { name: "Resume Review" }).click();
  await expect(page.getByText(/^Review resumed\./).first()).toBeVisible();
  await expect(panel(page, "Last Decision")).toContainText("Review resumed on");

  await decide(page, /^Fit for surgery/, FIT_NOTES);
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Recorded: fit for surgery\./).first()).toBeVisible();
  await expect(panel(page, "Fitness Decision")).toContainText(FIT_NOTES);

  // Both decisions stay in the history, with their notes.
  const history = panel(page, "Status History");
  await expect(history).toContainText(INVESTIGATIONS_NOTES);
  await expect(history).toContainText(INVESTIGATIONS_LIST);
  await expect(history).toContainText(FIT_NOTES);

  // The preferred theatre is offered first; the slot is the doctor's choice.
  await expect(page.locator('select[name="theatre"]')).toHaveValue("OT 2");
  await page.getByLabel("Start").fill(at(HOUR));
  await page.getByLabel("Duration (minutes)").fill("90");
  await page.getByRole("button", { name: "Schedule Surgery" }).click();
  await expect(page.getByText(/^Surgery scheduled in OT 2/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" })).toBeVisible();
  await expect(panel(page, "Status History")).toContainText("Scheduled");
});

test("a second case is planned for an Obstetrics & Gynaecology surgeon and sent for review", async ({ page }) => {
  await asDoctor(page);
  await page.goto("/surgeries/new?patientId=4");
  await page.getByLabel("Procedure").fill(SECOND);
  await page.getByLabel("Surgeon").selectOption({ label: OBG_SURGEON });
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  secondUrl = new URL(page.url()).pathname;
  expect(secondUrl).not.toBe(firstUrl);
  await page.getByRole("button", { name: "Send for Review" }).click();
  await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
});

test("the administrator is not offered the decision form, nor any other move on the case", async ({ page }) => {
  await asAdmin(page);
  await page.goto(secondUrl);
  await expect(page.getByRole("heading", { name: SECOND })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(page.getByLabel("Decision notes")).toHaveCount(0);
  // D-09: every surgery action is clinical; the case is shown for reference.
  for (const name of ["Send for Review", "Resume Review", "Schedule Surgery", "Mark Completed", "Reschedule Surgery", "Cancel Surgery"]) {
    await expect(page.getByRole("button", { name }), name).toHaveCount(0);
  }
  await expect(page.getByText("Doctors review, schedule, complete or cancel surgery cases.")).toBeVisible();
});

test("a second case in the same theatre at an overlapping time is refused", async ({ page }) => {
  await asDoctor(page);
  await page.goto(secondUrl);
  await decide(page, /^Fit for surgery/, "Fit for surgery after pre-anaesthetic review; haemoglobin 11.8 g/dL.");
  await page.getByRole("button", { name: "Record Decision" }).click();
  await expect(page.getByText(/^Recorded: fit for surgery\./).first()).toBeVisible();

  // 30 minutes into the first case's 90, same theatre, another surgeon.
  await page.getByLabel("Start").fill(at(HOUR, 30));
  await page.locator('select[name="theatre"]').selectOption("OT 2");
  await page.getByLabel("Duration (minutes)").fill("60");
  await page.getByRole("button", { name: "Schedule Surgery" }).click();

  const refusal = page.getByRole("alert").filter({ hasText: "OT 2 is already booked at that time" });
  await expect(refusal).toBeVisible();
  await expect(refusal).toContainText(FIRST);
  await expect(refusal).toContainText("Dr. Srinivas Rao");
  // Nothing changed: still fit, and the form keeps what was typed.
  await expect(page.getByRole("button", { name: "Schedule Surgery" })).toBeVisible();
  await expect(page.locator('select[name="theatre"]')).toHaveValue("OT 2");
  await expect(page.getByLabel("Start")).toHaveValue(at(HOUR, 30));
  await expect(panel(page, "Status History")).not.toContainText("Fit for surgery to");
});

test("before its start time Mark Completed is disabled, and completing is still refused", async ({ page }) => {
  await asDoctor(page);
  await page.goto(firstUrl);
  // CD-6 (go-ahead G-10): disabled until the start, with the reason and the reload hint beside it.
  const button = page.getByRole("button", { name: "Mark Completed" });
  await expect(button).toBeDisabled();
  await expect(
    page.getByText(/^Scheduled to start on .+\. Mark Completed becomes available once it has started; if this page is still open then, reload it\.$/)
  ).toBeVisible();
  // The server rule is unchanged: the same form, sent anyway, is refused.
  await button.evaluate((b) => (b as HTMLButtonElement).form!.requestSubmit());
  await expect(page.getByText(/^Not recorded\. This surgery is scheduled to start on/).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" })).toBeDisabled();
  await expect(panel(page, "Status History")).not.toContainText("Completed");
});

test("the front desk reads the case and the list, with no actions", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto(firstUrl);
  await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
  for (const name of ["Send for Review", "Record Decision", "Resume Review", "Schedule Surgery", "Mark Completed", "Reschedule Surgery", "Cancel Surgery"]) {
    await expect(page.getByRole("button", { name })).toHaveCount(0);
  }
  await expect(page.getByText("Doctors review, schedule, complete or cancel surgery cases.")).toBeVisible();

  await page.goto(`/surgeries?tab=scheduled&from=${day}&to=${day}`);
  await expect(page.getByRole("row").filter({ hasText: FIRST })).toBeVisible();
  await expect(page.getByRole("link", { name: "Plan Surgery" })).toHaveCount(0);

  await page.goto("/surgeries/new?patientId=3");
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
});

test("with Orthopaedics' surgery capability off, its surgeons are not offered and the case still shows", async ({ page }) => {
  await asAdmin(page);
  try {
    await setOrthopaedicsSurgery(page, false);

    // Planning and cancelling are the doctor's (D-09), with the setting the administrator changed.
    await asDoctor(page);
    // Planning: Orthopaedics surgeons are gone; Obstetrics & Gynaecology still performs surgery.
    await page.goto("/surgeries/new?patientId=3");
    const surgeon = page.getByLabel("Surgeon");
    await expect(surgeon.locator("option", { hasText: "Orthopaedics" })).toHaveCount(0);
    await expect(surgeon.locator("option", { hasText: OBG_SURGEON })).toHaveCount(1);

    // The existing case is untouched: it still shows, under the specialty it was planned in.
    await page.goto(firstUrl);
    await expect(page.getByRole("heading", { name: FIRST })).toBeVisible();
    await expect(page.getByText(/Orthopaedics is not currently set up to perform surgery/).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Reschedule Surgery" })).toHaveCount(0);
    await page.goto("/patients/3?tab=surgeries");
    await expect(page.getByRole("row").filter({ hasText: FIRST }).first()).toContainText("Orthopaedics");

    // And it can still be closed: cancelled here, which also cleans up this run.
    await page.goto(firstUrl);
    await page.getByLabel("Reason for cancelling").fill("Patient asked to postpone the surgery");
    await page.getByRole("button", { name: "Cancel Surgery" }).click();
    await expect(page.getByText(/^Surgery cancelled\. OT 2 is free at that time again\./).first()).toBeVisible();
  } finally {
    await asAdmin(page);
    await setOrthopaedicsSurgery(page, true);
  }
  await asDoctor(page);
  await page.goto("/surgeries/new?patientId=3");
  await expect(page.getByLabel("Surgeon").locator("option", { hasText: ORTHO_SURGEON })).toHaveCount(1);
});

test("the surgery screens fit a phone and carry no em dashes", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await asDoctor(page);
  for (const path of [
    `/surgeries?tab=scheduled&from=${day}&to=${day}`,
    "/surgeries",
    "/surgeries?tab=closed",
    firstUrl,
    secondUrl,
    "/surgeries/new",
    "/surgeries/new?patientId=3",
    "/patients/3?tab=surgeries",
  ]) {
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
});
