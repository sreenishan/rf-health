import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { RUN, bookWalkIn, openConsultation, signInAs, type NewPatient, type Registered } from "./support/journey";

/**
 * The red Allergies banner (P0-3: HMIS-003), in the browser.
 *
 * Allergy text counts as "no known allergy" only when the whole value is a
 * none-phrase (src/lib/allergy.ts). A recorded allergy written after a
 * none-phrase ("NKDA but penicillin rash") used to hide the banner on every
 * clinical screen; it must show on the record, the consultation, the nurse's
 * vitals screen, the pharmacy dispensing sheet and the printed prescription.
 * An exact none-value ("Nil known") shows no banner and prints plainly.
 *
 * The pure half (the helper over many phrasings) is tests/allergy.spec.ts.
 *
 * WRITES DATA (three patients, two OPD visits per run): reset the demo
 * afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

const MIXED = "NKDA but penicillin rash";
const MIXED_2 = "No known food allergy; Penicillin - anaphylaxis";
const NONE = "Nil known";

type WithAllergy = NewPatient & { allergies: string };

const PATIENTS: WithAllergy[] = [
  { name: `Lalitha Venkatesan ${RUN}`, age: "58", sex: "Female", phone: `91${RUN}`, address: "12, Second Main Road, Adyar, Chennai", allergies: MIXED },
  { name: `Ganesh Ramaswamy ${RUN}`, age: "44", sex: "Male", phone: `92${RUN}`, address: "4, North Mada Street, Mylapore, Chennai", allergies: MIXED_2 },
  { name: `Shobana Krishnan ${RUN}`, age: "36", sex: "Female", phone: `90${RUN}`, address: "21, Lake View Road, Guindy, Chennai", allergies: NONE },
];

const registered: Registered[] = [];
let department = "";
/** OPD encounter ids of the first (mixed) and last (none) patient. */
const visits: { mixed?: string; none?: string } = {};

/** Register as the front desk with the allergy text typed in, consent ticked. */
async function register(page: Page, p: WithAllergy): Promise<Registered> {
  await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(p.name);
  await form.locator('input[name="age"]').fill(p.age);
  await form.locator('select[name="sex"]').selectOption({ label: p.sex });
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('textarea[name="address"]').fill(p.address);
  // Required, and unique across patients: a fresh number per registration.
  const aadhaar = testAadhaar();
  await form.locator('input[name="aadhaar"]').fill(aadhaar);
  await form.locator('[name="allergies"]').fill(p.allergies);
  await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    // The warning brings the form back without the Aadhaar number: type it again.
    await form.locator('input[name="aadhaar"]').fill(aadhaar);
    await page.getByRole("button", { name: "Register as a new patient" }).click();
    await page.waitForURL(/\/patients\/\d+$/);
  }
  const id = page.url().match(/\/patients\/(\d+)$/)?.[1] ?? "";
  expect(id).not.toBe("");
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  return { id, uhid, name: p.name };
}

/** The red line in the patient banner: present, and reading the recorded text. */
async function expectBanner(page: Page, text: string) {
  const banner = page.locator("[data-patient-banner] [data-allergy-banner]");
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("Allergies");
  await expect(banner).toContainText(text);
}

async function expectNoBanner(page: Page) {
  await expect(page.locator("[data-patient-banner]")).toBeVisible();
  await expect(page.locator("[data-patient-banner] [data-allergy-banner]")).toHaveCount(0);
}

test("front desk registers three patients and books two visits", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const p of PATIENTS) registered.push(await register(page, p));

  await page.goto(`/patients/${registered[0].id}/book-opd`);
  department = (await page.locator('a[href*="/book-opd?department="]').first().getAttribute("aria-label")) ?? "";
  expect(department).not.toBe("");
  await bookWalkIn(page, registered[0].id, department);
  await bookWalkIn(page, registered[2].id, department);
});

test("the record shows the banner for mixed phrasings, and none for an exact none-value", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const [i, text] of [MIXED, MIXED_2].entries()) {
    await page.goto(`/patients/${registered[i].id}`);
    await expectBanner(page, text);
    await expect(page.locator('[data-allergy="recorded"]').first()).toContainText(text);
  }
  await page.goto(`/patients/${registered[2].id}`);
  await expectNoBanner(page);
  await expect(page.locator('[data-allergy="none-known"]')).toHaveText(NONE);
});

test("the consultation shows the banner for the mixed phrasing, and none for the none-value", async ({ page }) => {
  await signInAs(page, "doctor");
  visits.mixed = await openConsultation(page, registered[0].uhid, department);
  await expectBanner(page, MIXED);
  visits.none = await openConsultation(page, registered[2].uhid, department);
  await expectNoBanner(page);
});

test("the nurse's vitals screen shows it too", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/nurse/vitals/${visits.mixed}`);
  await expectBanner(page, MIXED);
  await page.goto(`/nurse/vitals/${visits.none}`);
  await expectNoBanner(page);
});

test("the pharmacy dispensing sheet shows it too", async ({ page }) => {
  await signInAs(page, "pharmacy");
  await page.goto(`/pharmacy/${visits.mixed}`);
  await expectBanner(page, MIXED);
  await page.goto(`/pharmacy/${visits.none}`);
  await expectNoBanner(page);
});

test("the printed prescription prints the allergy in red, and the none-value plainly", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/print/prescription/${visits.mixed}`);
  await expect(page.locator('[data-allergy="recorded"]')).toHaveText(`KNOWN ALLERGIES: ${MIXED}`);
  await page.goto(`/print/prescription/${visits.none}`);
  await expect(page.locator('[data-allergy="recorded"]')).toHaveCount(0);
  await expect(page.locator('[data-allergy="none-known"]')).toContainText(NONE);
});
