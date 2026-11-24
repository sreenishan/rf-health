import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { pageShown, panel } from "./support/ui";
import { RUN, signInAs } from "./support/journey";
import { formatUhid, istYear } from "../src/lib/numbering";
import { T5_PLANTED } from "./disposable/planted";

/**
 * T5 of the 19 Oct UHID review (d4-uhid.md; D4-04 (a), (b), done in G-04): a
 * record written outside the sequence (a restore, an import) holds the id that
 * `nextval` hands out next, with another year's UHID for that serial. This
 * year's UHID for the serial is free, so only the id clashes. Before D4-04 the
 * registration checked the UHID alone, inserted at that id, hit patient_pkey
 * and showed the error page, losing what was typed. Now:
 *
 *  - Register Patient's expected number passes over the serial (the walk in
 *    expectedSerialQuery, run by Postgres) and shows the next one;
 *  - registering passes over it too (the action's `uhid = $1 or id = $2`), with
 *    no error page: the record is saved with exactly the number shown, its
 *    serial is its id, and what was typed is kept;
 *  - the planted record is untouched.
 *
 * NEEDS A SETUP NO SCREEN CAN MAKE. Immediately before this file, with
 * nothing registering in between:
 *   MIG_SCHEMA=<the served schema> npx tsx --env-file=<.env.local> tests/disposable/setup.ts t5-plant
 * and after it (read-only: the sequence handed out the serial, consent saved):
 *   ... tests/disposable/setup.ts t5-check
 * Without the planted record this file is skipped.
 *
 * WRITES DATA (one patient): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });

const PERSON = {
  name: "Bhuvaneswari Thangaraj",
  age: "34",
  sex: "Female",
  phone: `87${RUN}`,
  address: "No. 42, Periyar Nagar, Erode 638001",
} as const;

const UHID = /^RFH\/\d{4}\/\d{5,}$/;
const expectedNumber = (page: Page) => panel(page, /^UHID Allocation$/).getByText(UHID);

/** The newest planted record's id, from the patient register, or null when the setup was not run. */
async function plantedId(page: Page): Promise<number | null> {
  await page.goto(`/patients?q=${T5_PLANTED.phone}`);
  await pageShown(page);
  const link = page.getByRole("link", { name: T5_PLANTED.name, exact: true });
  if ((await link.count()) === 0) return null;
  const href = (await link.first().getAttribute("href")) ?? "";
  const id = Number(href.match(/^\/patients\/(\d+)$/)?.[1]);
  expect(Number.isSafeInteger(id) && id > 0, `the planted record's link (${href})`).toBe(true);
  return id;
}

async function uhidOn(page: Page, id: number): Promise<string> {
  await page.goto(`/patients/${id}`);
  // The record page has no level-1 heading (the name is the banner's h2), so
  // pageShown would wait out its timeout; wait for the banner instead.
  await expect(page.locator("[data-patient-banner]")).toBeVisible();
  return (await page.getByText(UHID).first().innerText()).trim();
}

test("T5: a serial whose id another year's record holds is passed over; the record is saved with the number shown, as typed", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await plantedId(page);
  test.skip(p === null, "needs tests/disposable/setup.ts t5-plant against the served schema, immediately before this file");
  const planted = p!;

  const now = new Date();
  const lastYear = new Date(Date.UTC(istYear(now) - 1, 5, 15));
  const plantedUhid = await uhidOn(page, planted);
  expect(plantedUhid, "the planted record carries another year's UHID for its own serial").toBe(formatUhid(planted, lastYear));

  await page.goto("/patients/new");
  await expect(expectedNumber(page)).toBeVisible();
  const expected = (await expectedNumber(page).innerText()).trim();
  expect(
    expected,
    "the expected number passes over the planted id (a larger number: something registered after the setup; plant again right before this file)"
  ).toBe(formatUhid(planted + 1, now));

  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(PERSON.name);
  await form.locator('input[name="age"]').fill(PERSON.age);
  await form.locator('select[name="sex"]').selectOption({ label: PERSON.sex });
  await form.locator('input[name="phone"]').fill(PERSON.phone);
  await form.locator('textarea[name="address"]').fill(PERSON.address);
  // Required, and unique across patients: a fresh number per registration.
  const aadhaar = testAadhaar();
  await form.locator('input[name="aadhaar"]').fill(aadhaar);
  await form.locator('input[name="consent"]').check();
  await page.getByRole("button", { name: "Register Patient" }).click();

  // Saved, not the error page the old allocation led to (patient_pkey).
  await page.waitForURL(/\/patients\/\d+$/);
  await expect(page.getByText("Unable to load this page")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: PERSON.name })).toBeVisible();
  const id = Number(page.url().match(/\/patients\/(\d+)$/)![1]);
  const saved = (await page.getByText(UHID).first().innerText()).trim();
  expect(saved, `the number shown before saving (${expected}) is the saved record's UHID`).toBe(expected);
  expect(id, "the saved record's id is the serial after the planted one").toBe(planted + 1);
  expect(Number(saved.split("/")[2]), "the UHID's serial is the record's id").toBe(id);

  // What was typed is kept.
  await expect(page.getByText(PERSON.phone, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(PERSON.address, { exact: true }).first()).toBeVisible();
  await expect(page.locator("[data-consent-status]")).toContainText("Consent recorded:");

  // The planted record is untouched.
  expect(await uhidOn(page, planted), "the planted record keeps its UHID").toBe(plantedUhid);
  await expect(page.getByRole("heading", { name: T5_PLANTED.name })).toBeVisible();
});
