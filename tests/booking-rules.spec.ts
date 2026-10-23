import { expect, test, type Page } from "@playwright/test";
import { fillField, loginAs, rowFor, rx, selectField } from "./support/ui";
import { chooseArrivalPayer } from "./support/journey";

/**
 * Booking and same-day visit rules (owner decisions):
 *
 * - a cancelled appointment gives its slot up: the same consultant and time can
 *   be booked again, for another patient;
 * - slots whose time has passed are not offered;
 * - a second walk-in OPD visit with the same consultant on the same day is
 *   refused while the first is open;
 * - a second visit in another department is booked only after the desk confirms
 *   a warning that names the open one, and a confirmation given before another
 *   visit opened brings the warning back instead of booking;
 * - a walk-in with the consultant the patient has an appointment with today is
 *   refused: the appointment is marked arrived instead;
 * - an appointment for another day is not linked to today's open visit with
 *   the same consultant;
 * - today's appointment that arrives while a walk-in visit with the same
 *   consultant is open joins that visit: one encounter, not two.
 *
 * The two cases that need a slot later today are skipped when the consultant
 * has none left (a run late in the evening).
 *
 * Each run registers two new patients (a fresh mobile number per run, so the
 * duplicate-patient warning does not fire) and works only with them, so it does
 * not depend on the seeded queue and can be re-run. WRITES DATA (two patients,
 * up to five OPD visits and five appointments per run): reset the demo
 * afterwards.
 */

test.describe.configure({ mode: "serial" });

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysFromNow = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return d;
};

/** Eight digits that change every run: the tail of each patient's mobile number. */
const RUN = String(Date.now()).slice(-8);

const PATIENTS = [
  {
    name: "Kavitha Raghunathan",
    age: "46",
    sex: "Female",
    phone: `98${RUN}`,
    address: "Flat 12, Lakshmi Towers, Aundh Road, Pune",
  },
  {
    name: "Suresh Babu Nallamothu",
    age: "52",
    sex: "Male",
    phone: `97${RUN}`,
    address: "House No. 88, Shastri Nagar, Pune",
  },
];

type Registered = { id: string; uhid: string; name: string };
const registered: Registered[] = [];

async function asFrontDesk(page: Page) {
  await loginAs(page, /, Front Desk$/, /\/opd$/);
}

async function register(page: Page, p: (typeof PATIENTS)[number]): Promise<Registered> {
  await page.goto("/patients/new");
  const form = page.locator("form");
  await fillField(form, /^Full Name/, p.name);
  await fillField(form, /^Age/, p.age);
  await selectField(form, /^Sex/, p.sex);
  await fillField(form, /^Mobile Number/, p.phone);
  await fillField(form, /^Address/, p.address);
  await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    await page.getByRole("button", { name: "Register as a new patient" }).click();
  }
  await page.waitForURL(/\/patients\/\d+$/);
  const id = page.url().match(/\/patients\/(\d+)$/)?.[1] ?? "";
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  expect(id).not.toBe("");
  expect(uhid).toMatch(/^RFH\/\d{4}\/\d{5}$/);
  return { id, uhid, name: p.name };
}

/** The department links on the book-OPD screen, in the order shown. */
async function departments(page: Page): Promise<string[]> {
  const links = page.locator('a[href*="/book-opd?department="]');
  return (await links.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))).filter(Boolean);
}

/** The consultant row whose radio is selected on the book-OPD screen: its name and id. */
async function chosenConsultant(page: Page): Promise<{ name: string; id: string }> {
  const row = page.getByRole("row").filter({ has: page.locator('input[name="consultantId"]:checked') });
  const name = (await row.locator("label").first().innerText()).split("\n")[0].trim();
  const id = await row.locator('input[name="consultantId"]').inputValue();
  expect(name).not.toBe("");
  return { name, id };
}

/**
 * On the book-OPD screen, choose an enabled consultant other than `exclude`,
 * looking through the departments in order: its name and id, or null.
 */
async function chooseOtherConsultant(page: Page, patientId: string, exclude: string[]) {
  await page.goto(`/patients/${patientId}/book-opd`);
  for (const dept of await departments(page)) {
    await page.goto(`/patients/${patientId}/book-opd?department=${encodeURIComponent(dept)}`);
    const values = await page
      .locator('input[name="consultantId"]:not([disabled])')
      .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
    const value = values.find((v) => !exclude.includes(v));
    if (value) {
      await page.locator(`input[name="consultantId"][value="${value}"]`).check();
      return { ...(await chosenConsultant(page)), department: dept };
    }
  }
  return null;
}

/**
 * Book `patientId` with `consultantId` on `date`, in the day's latest free slot
 * (the latest, so a slot due in a minute cannot pass while the form is sent).
 * The new appointment's id, or "" when the day has no free slot left.
 */
async function bookLatestFreeSlot(page: Page, date: string, consultantId: string, patientId: string, reason: string) {
  await page.goto(`/appointments/new?date=${date}&consultantId=${consultantId}&patientId=${patientId}`);
  const free = page.locator('input[name="slot"]:not([disabled])');
  if ((await free.count()) === 0) return "";
  await free.last().locator("xpath=..").click();
  await page.locator('input[name="reason"]').fill(reason);
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const id = new URL(page.url()).searchParams.get("booked") ?? "";
  expect(id).not.toBe("");
  return id;
}

/** The consultants the first patient has visits open with, from the walk-in test. */
let openWithA: string[] = [];
/** The walk-in consultant of the second patient, shared by the last two tests. */
let walkIn: { name: string; id: string } | undefined;

test("register two patients for this run", async ({ page }) => {
  await asFrontDesk(page);
  for (const p of PATIENTS) registered.push(await register(page, p));
});

test("a cancelled slot is free again: the same consultant and time book for another patient", async ({ page }) => {
  const [a, b] = registered;
  expect(b, "patients registered by the first test").toBeTruthy();
  await asFrontDesk(page);

  // Three weeks ahead, so every slot of the day is still in the future.
  const date = iso(daysFromNow(21));
  await page.goto(`/appointments/new?date=${date}&patientId=${a.id}`);
  const consultantId = await page.locator('input[name="consultantId"]').inputValue();
  const slot = await page.locator('input[name="slot"]:checked').inputValue();
  await page.locator('input[name="reason"]').fill("Knee pain on climbing stairs for a month");
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const cancelledId = new URL(page.url()).searchParams.get("booked") ?? "";
  expect(cancelledId).not.toBe("");

  await page.goto(`/appointments/${cancelledId}`);
  // No reason is chosen for the clerk (UI-14): pick one.
  await page.locator('select[name="cancelReason"]').selectOption("Patient requested cancellation");
  await page.getByRole("button", { name: "Cancel Appointment" }).click();
  await expect(page.getByText("Appointment cancelled. The slot is free to book again.")).toBeVisible();

  // The same consultant and time for the other patient: offered as free and
  // chosen as asked, not swapped for another slot.
  await page.goto(`/appointments/new?date=${date}&consultantId=${consultantId}&slot=${slot}&patientId=${b.id}`);
  const radio = page.locator(`input[name="slot"][value="${slot}"]`);
  await expect(radio).toBeEnabled();
  await expect(radio).toBeChecked();
  await expect(page.getByText(/is not available\./)).toHaveCount(0);
  await page.locator('input[name="reason"]').fill("Review of thyroid function test reports");
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const rebookedId = new URL(page.url()).searchParams.get("booked") ?? "";
  expect(rebookedId).not.toBe("");
  expect(rebookedId).not.toBe(cancelledId);

  await page.goto(`/appointments/${rebookedId}`);
  await expect(page.getByRole("heading", { name: b.name })).toBeVisible();
  await expect(page.getByText("Status", { exact: true }).locator("..")).toContainText("Booked");
});

test("slots whose time has passed are not offered", async ({ page }) => {
  const [a] = registered;
  await asFrontDesk(page);
  await page.goto(`/appointments/new?date=${iso(daysFromNow(-1))}&patientId=${a.id}`);
  await expect(page.locator('input[name="slot"]')).not.toHaveCount(0);
  await expect(page.locator('input[name="slot"]:not([disabled])')).toHaveCount(0);
  await expect(page.getByText(/has passed\. Move to today or a later day\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Book Slot" })).toBeDisabled();
});

test("a second walk-in with the same consultant is refused; another department needs confirming", async ({ page }) => {
  const [a] = registered;
  await asFrontDesk(page);

  // First visit: the first department's first consultant.
  await page.goto(`/patients/${a.id}/book-opd`);
  const [firstDept, secondDept] = await departments(page);
  expect(secondDept, "at least two bookable departments").toBeTruthy();
  const first = await chosenConsultant(page);
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/opd$/);
  await expect(rowFor(page, a.uhid)).toHaveCount(1);

  // The same consultant again: refused on the form, nothing booked.
  await page.goto(`/patients/${a.id}/book-opd`);
  await page.locator(`input[name="consultantId"][value="${first.id}"]`).check();
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/book-opd\?.*openVisit=\d+/);
  const refusal = page.getByRole("alert").filter({ hasText: "Not booked" });
  await expect(refusal).toContainText(first.name);
  await expect(refusal).toContainText(firstDept);
  await page.goto("/opd");
  await expect(rowFor(page, a.uhid)).toHaveCount(1);

  // Another department: held back with a warning naming the open visit, the
  // choices kept; booked only on the explicit confirmation.
  await page.goto(`/patients/${a.id}/book-opd?department=${encodeURIComponent(secondDept)}`);
  const second = await chosenConsultant(page);
  const payer = page.locator('select[name="payerId"]').last();
  const payerValue = await payer.locator("option").last().getAttribute("value");
  await payer.selectOption(payerValue!);
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/book-opd\?.*confirmSecond=1/);
  const confirmUrl = page.url();
  const warning = page.getByRole("alert").filter({ hasText: "already has an open visit today" });
  await expect(warning).toContainText(firstDept);
  await expect(warning).toContainText(first.name);
  await expect(page.getByRole("link", { name: secondDept, exact: true })).toHaveAttribute("aria-current", "true");
  await expect(page.locator(`input[name="consultantId"][value="${second.id}"]`)).toBeChecked();
  await expect(page.locator('select[name="payerId"]').last()).toHaveValue(payerValue!);
  await page.goto("/opd");
  await expect(rowFor(page, a.uhid), "nothing booked before confirming").toHaveCount(1);

  // The warning is on screen, naming only the first visit. Before the desk
  // confirms it, another visit opens for the same patient (another tab).
  await page.goto(confirmUrl);
  await expect(warning).toBeVisible();
  const other = await page.context().newPage();
  const third = await chooseOtherConsultant(other, a.id, [first.id, second.id]);
  expect(third, "a third consultant to book with").toBeTruthy();
  await other.getByRole("button", { name: "Book OPD Visit" }).click();
  await other.waitForURL(/\/book-opd\?.*confirmSecond=1/);
  await other.getByRole("button", { name: "Book second visit" }).click();
  await other.waitForURL(/\/opd$/);
  await other.close();

  // Confirming the stale warning books nothing: it comes back naming the new
  // visit too.
  await page.getByRole("button", { name: "Book second visit" }).click();
  await expect(warning).toContainText(third!.name);
  await expect(warning).toContainText(first.name);
  await page.goto("/opd");
  await expect(rowFor(page, a.uhid), "nothing booked on a stale confirmation").toHaveCount(2);

  await page.goto(confirmUrl);
  await expect(warning).toContainText(third!.name);
  await page.getByRole("button", { name: "Book second visit" }).click();
  await page.waitForURL(/\/opd$/);
  await expect(page.getByText(/Second OPD visit booked/)).toBeVisible();
  await expect(rowFor(page, a.uhid)).toHaveCount(3);
  openWithA = [first.id, second.id, third!.id];
});

test("a walk-in with the consultant of today's appointment is refused", async ({ page }) => {
  const [a] = registered;
  expect(openWithA.length, "the visits opened by the previous test").toBeGreaterThan(0);
  await asFrontDesk(page);

  // A consultant the patient has no open visit with, booked later today.
  const w = await chooseOtherConsultant(page, a.id, openWithA);
  expect(w, "a consultant the patient has no visit with").toBeTruthy();
  const appointmentId = await bookLatestFreeSlot(page, iso(new Date()), w!.id, a.id, "Review of home blood sugar readings");
  test.skip(!appointmentId, `${w!.name} has no free slot left today`);

  // The booking screen offers the appointment's arrival, and not a walk-in
  // with that consultant.
  await page.goto(`/patients/${a.id}/book-opd?department=${encodeURIComponent(w!.department)}`);
  await expect(page.getByText("Appointment today")).toBeVisible();
  const radio = page.locator(`input[name="consultantId"][value="${w!.id}"]`);
  await expect(radio).toBeDisabled();
  await expect(radio).not.toBeChecked();

  // The server refuses it as well, as it would for a page loaded before the
  // appointment was booked.
  await radio.evaluate((el) => {
    const r = el as HTMLInputElement;
    r.disabled = false;
    r.checked = true;
  });
  await page.locator("form").filter({ has: radio }).evaluate((f) => (f as HTMLFormElement).requestSubmit());
  await page.waitForURL(new RegExp(`/book-opd\?.*appointment=${appointmentId}`));
  const refusal = page.getByRole("alert").filter({ hasText: "Not booked" });
  await expect(refusal).toContainText(w!.name);
  await expect(refusal).toContainText("appointment");
  await page.goto("/opd");
  await expect(rowFor(page, a.uhid), "no walk-in beside the appointment").toHaveCount(openWithA.length);
});

test("an appointment for another day is not linked to today's open visit with the same consultant", async ({ page }) => {
  const [, b] = registered;
  await asFrontDesk(page);

  // A walk-in visit with the first department's first consultant.
  await page.goto(`/patients/${b.id}/book-opd`);
  walkIn = await chosenConsultant(page);
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/opd$/);
  await expect(rowFor(page, b.uhid)).toHaveCount(1);

  // An appointment with the same consultant on a later day.
  let appointmentId = "";
  for (let n = 1; n < 14 && !appointmentId; n++) {
    appointmentId = await bookLatestFreeSlot(page, iso(daysFromNow(n)), walkIn.id, b.id, "Review of chest X-ray report");
  }
  expect(appointmentId, "a free slot with the walk-in consultant").not.toBe("");

  // Arrival is not offered: it would close the appointment against today's
  // unrelated visit.
  await page.goto(`/appointments/${appointmentId}`);
  await expect(page.getByText(/so it is not marked arrived or linked to that visit/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Arrived", exact: true })).toHaveCount(0);
  await expect(page.getByText("Status", { exact: true }).locator("..")).toContainText("Booked");
});

test("today's appointment arriving while a walk-in with the same consultant is open joins that visit", async ({ page }) => {
  const [, b] = registered;
  expect(walkIn, "the walk-in booked by the previous test").toBeTruthy();
  await asFrontDesk(page);

  const appointmentId = await bookLatestFreeSlot(page, iso(new Date()), walkIn!.id, b.id, "Follow-up of persistent cough and fever");
  test.skip(!appointmentId, `${walkIn!.name} has no free slot left today`);

  // Today's appointment is offered on the OPD booking screen with its arrival,
  // and its consultant is not offered for a walk-in.
  await page.goto(`/patients/${b.id}/book-opd`);
  await expect(page.getByText("Appointment today")).toBeVisible();
  await expect(page.locator(`input[name="consultantId"][value="${walkIn!.id}"]`)).toBeDisabled();
  const markArrived = page.getByRole("button", {
    name: new RegExp(`^Mark arrived for the .* appointment with ${rx(walkIn!.name)}$`),
  });
  // Nothing is chosen for the clerk (UI-B2-PREFILL): the arrival's payer is picked.
  await chooseArrivalPayer(page.locator("form").filter({ has: markArrived }));
  await markArrived.click();
  await page.waitForURL(new RegExp(`/appointments/${appointmentId}$`));

  await expect(page.getByText(/Arrival recorded and linked to the visit already open today/)).toBeVisible();
  await expect(page.getByText("Status", { exact: true }).locator("..")).toContainText("Arrived");
  await expect(page.getByRole("heading", { name: "OPD Encounter" })).toBeVisible();

  // One encounter for the patient today: the walk-in, now carrying the appointment.
  await page.goto("/opd");
  await expect(rowFor(page, b.uhid)).toHaveCount(1);
});
