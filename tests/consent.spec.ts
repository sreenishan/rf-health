import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { pickProfile } from "./support/ui";

/**
 * Patient consent at registration.
 *
 * The registration form carries a required, unticked consent box. Without it
 * the save is refused (by the browser, and by the server for anything that
 * gets past the browser) and no patient is written; with it, the patient and
 * the consent row commit together and the record shows who recorded the
 * consent, when, and under which wording version.
 *
 * WRITES DATA: registers one patient per run (a new mobile number each time,
 * so runs never trip the duplicate warning on each other). Reset the demo
 * afterwards if a clean register matters.
 */

test.describe.configure({ mode: "serial" });

const CONSENT = /I confirm that the patient has provided consent to create and maintain their patient account/;
const VERSION = "registration-v1";

/** Realistic details (docs/CONVENTIONS.md); the mobile number is unique per run. */
const PATIENT = {
  name: "Kavitha Ramachandran Pillai",
  age: "38",
  sex: "Female",
  phone: `98${String(Date.now()).slice(-8)}`,
  address: "House 14, Ganga Nagar 2nd Cross, Mill Road, Pune 411001",
};

async function asFrontDesk(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Front Desk$/);
  await page.waitForURL(/\/opd$/);
}

/** The registration form (the shell has other forms; this one holds the consent box). */
function registrationForm(page: Page) {
  return page.locator('form:has(input[name="consent"])');
}

async function fillRegistration(page: Page) {
  const form = registrationForm(page);
  await form.locator('input[name="name"]').fill(PATIENT.name);
  await form.locator('input[name="age"]').fill(PATIENT.age);
  await form.locator('select[name="sex"]').selectOption({ label: PATIENT.sex });
  await form.locator('input[name="phone"]').fill(PATIENT.phone);
  await form.locator('textarea[name="address"]').fill(PATIENT.address);
  // Required, and unique across patients: a fresh number for every form.
  await form.locator('input[name="aadhaar"]').fill(testAadhaar());
}

test("registration without the consent box is refused and creates no patient", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto("/patients/new");
  await fillRegistration(page);

  const form = registrationForm(page);
  const consent = form.getByRole("checkbox", { name: CONSENT });
  await expect(consent).toBeVisible();
  await expect(consent).not.toBeChecked();

  // The browser stops an unticked save: the box is required.
  await page.getByRole("button", { name: "Register Patient" }).click();
  await expect(page).toHaveURL(/\/patients\/new$/);
  expect(await consent.evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);

  // Past the browser's check, the server refuses on its own, keeps what was
  // typed (from a cookie, not the URL) and leaves the box unticked.
  await form.evaluate((el) => {
    (el as HTMLFormElement).noValidate = true;
  });
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/new\?consent=required$/);
  await expect(page.getByRole("alert").filter({ hasText: "The patient was not registered" })).toBeVisible();
  await expect(form.locator('input[name="name"]')).toHaveValue(PATIENT.name);
  await expect(form.locator('input[name="phone"]')).toHaveValue(PATIENT.phone);
  await expect(form.getByRole("checkbox", { name: CONSENT })).not.toBeChecked();
  expect(page.url()).not.toContain(PATIENT.phone);

  // Nothing was written: the register has no one with this mobile number.
  await page.goto("/patients");
  const search = page.getByRole("searchbox", { name: "Search the patient register" });
  await search.fill(PATIENT.phone);
  await search.press("Enter");
  await page.waitForURL(/\/patients\?q=/);
  await expect(page.getByRole("searchbox", { name: "Search the patient register" })).toHaveValue(PATIENT.phone);
  await expect(page.getByText(PATIENT.name)).toHaveCount(0);
});

test("with the consent box ticked the patient is saved and the record shows the consent", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto("/patients/new");
  await fillRegistration(page);

  const consent = registrationForm(page).getByRole("checkbox", { name: CONSENT });
  await expect(consent).not.toBeChecked();
  await consent.check();
  await page.getByRole("button", { name: "Register Patient" }).click();

  // Straight to the new record: no duplicate warning, so the refused attempt
  // above really wrote no patient with this name and mobile number.
  await page.waitForURL(/\/patients\/\d+$/);
  await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();
  const status = page.locator("[data-consent-status]");
  await expect(status).toContainText("Consent recorded:");
  await expect(status).toContainText("by Sujatha Kumari");
  await expect(status).toContainText(`version ${VERSION}`);
  await expect(status).not.toContainText("Consent not recorded");
});

test("the duplicate warning puts back the clerk's own tick; a fresh form is never ticked", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto("/patients/new");
  await fillRegistration(page);
  await registrationForm(page).getByRole("checkbox", { name: CONSENT }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();

  // Same name and mobile as the patient just registered: the counter is asked
  // first, and nothing is written unless the clerk confirms (this test does not).
  await page.waitForURL(/\/patients\/new\?duplicate=\d+$/);
  await expect(page.getByRole("alert").filter({ hasText: "may already be registered" })).toBeVisible();
  await expect(registrationForm(page).getByRole("checkbox", { name: CONSENT })).toBeChecked();

  await page.goto("/patients/new");
  await expect(registrationForm(page).getByRole("checkbox", { name: CONSENT })).not.toBeChecked();
});

// The demo seed records a registration consent for its patients too (richer demo data), so a seeded
// patient now shows it, recorded by a front desk login, like a patient registered on the screen. The
// seed (src/lib/seed/patient-details.ts) takes the first active front desk login it reads, without an
// order, and since more front desk logins were seeded (src/lib/seed/index.ts) that is not always
// Sujatha Kumari: any of the seeded front desk logins is the recorder.
const SEEDED_FRONT_DESK = /by (Sujatha Kumari|Anjali Deshpande|Harish Kamath), version registration-v1/;
test("a seeded patient shows its registration consent", async ({ page }) => {
  await asFrontDesk(page);
  await page.goto("/patients/1");
  await expect(page.locator("[data-consent-status]")).toContainText("Consent recorded");
  await expect(page.locator("[data-consent-status]")).toContainText(SEEDED_FRONT_DESK);
});
