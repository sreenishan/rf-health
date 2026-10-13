import { expect, test, type Page } from "@playwright/test";
import { fillField, loginAs, rowFor, selectField } from "./support/ui";

/**
 * Booking and same-day visit rules (owner decisions):
 *
 * - a cancelled appointment gives its slot up: the same consultant and time can
 *   be booked again, for another patient;
 * - slots whose time has passed are not offered;
 * - a second walk-in OPD visit with the same consultant on the same day is
 *   refused while the first is open;
 * - a second visit in another department is booked only after the desk confirms
 *   a warning that names the open one;
 * - an appointment that arrives while a walk-in visit with the same consultant
 *   is open joins that visit: one encounter, not two.
 *
 * Each run registers two new patients (a fresh mobile number per run, so the
 * duplicate-patient warning does not fire) and works only with them, so it does
 * not depend on the seeded queue and can be re-run. WRITES DATA (two patients,
 * three OPD visits, three appointments per run): reset the demo afterwards.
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

  await page.goto(confirmUrl);
  await expect(warning).toBeVisible();
  await page.getByRole("button", { name: "Book second visit" }).click();
  await page.waitForURL(/\/opd$/);
  await expect(page.getByText(/Second OPD visit booked/)).toBeVisible();
  await expect(rowFor(page, a.uhid)).toHaveCount(2);
});

test("an appointment arriving while a walk-in with the same consultant is open joins that visit", async ({ page }) => {
  const [, b] = registered;
  await asFrontDesk(page);

  // A walk-in visit with the first department's first consultant.
  await page.goto(`/patients/${b.id}/book-opd`);
  const walkIn = await chosenConsultant(page);
  await page.getByRole("button", { name: "Book OPD Visit" }).click();
  await page.waitForURL(/\/opd$/);
  await expect(rowFor(page, b.uhid)).toHaveCount(1);

  // An appointment with the same consultant: today when a slot is still ahead,
  // otherwise the first later day with a free slot.
  let bookedFor = "";
  for (let n = 0; n < 14 && !bookedFor; n++) {
    const date = iso(daysFromNow(n));
    await page.goto(`/appointments/new?date=${date}&consultantId=${walkIn.id}&patientId=${b.id}`);
    if ((await page.locator('input[name="slot"]:checked').count()) > 0) bookedFor = date;
  }
  expect(bookedFor, "a free slot with the walk-in consultant").not.toBe("");
  await page.locator('input[name="reason"]').fill("Follow-up of persistent cough and fever");
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const appointmentId = new URL(page.url()).searchParams.get("booked") ?? "";
  expect(appointmentId).not.toBe("");

  if (bookedFor === iso(new Date())) {
    // Today's appointment is offered on the OPD booking screen, with its arrival.
    await page.goto(`/patients/${b.id}/book-opd`);
    await expect(page.getByText("Appointment today")).toBeVisible();
    await page.getByRole("button", { name: /^Mark arrived for the .* appointment with / }).click();
    await page.waitForURL(new RegExp(`/appointments/${appointmentId}$`));
  } else {
    await page.goto(`/appointments/${appointmentId}`);
    await expect(page.getByText(/Marking arrival links this appointment to that visit/)).toBeVisible();
    await page.getByRole("button", { name: "Mark Arrived", exact: true }).click();
    await page.waitForURL(new RegExp(`/appointments/${appointmentId}$`));
  }

  await expect(page.getByText(/Arrival recorded and linked to the visit already open today/)).toBeVisible();
  await expect(page.getByText("Status", { exact: true }).locator("..")).toContainText("Arrived");
  await expect(page.getByRole("heading", { name: "OPD Encounter" })).toBeVisible();

  // One encounter for the patient today: the walk-in, now carrying the appointment.
  await page.goto("/opd");
  await expect(rowFor(page, b.uhid)).toHaveCount(1);
});
