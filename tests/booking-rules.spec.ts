import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { fillField, loginAs, rowFor, selectField } from "./support/ui";

/**
 * Same-day visit rules (owner decisions):
 *
 * - a second walk-in OPD visit with the same consultant on the same day is
 *   refused while the first is open;
 * - a second visit in another department is booked only after the desk confirms
 *   a warning that names the open one, and a confirmation given before another
 *   visit opened brings the warning back instead of booking.
 *
 * The appointment rules that were here (a cancelled slot freed, past slots not
 * offered, a walk-in refused beside today's appointment, an appointment's
 * arrival joining an open visit) went with patient appointment booking,
 * retired on 17 Nov 2026 (hospital feedback step 2); their tests were removed
 * with it.
 *
 * Each run registers two new patients (a fresh mobile number per run, so the
 * duplicate-patient warning does not fire) and works only with them, so it does
 * not depend on the seeded queue and can be re-run. WRITES DATA (two patients
 * and three OPD visits per run): reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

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
  // Required, and unique across patients: a fresh number per registration.
  const aadhaar = testAadhaar();
  await fillField(form, /^Aadhaar Number/, aadhaar);
  await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    // The warning brings the form back without the Aadhaar number: type it again.
    await fillField(form, /^Aadhaar Number/, aadhaar);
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

test("register two patients for this run", async ({ page }) => {
  await asFrontDesk(page);
  for (const p of PATIENTS) registered.push(await register(page, p));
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
});
