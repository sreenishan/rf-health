import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";
import { signInAs } from "./support/journey";
import { ENCOUNTER_STATUS } from "../src/lib/constants";
import { ENDED_VISIT_NO_ADMISSION } from "../src/lib/void-reopen";
import { ENDED_ADVISED_PLANTED } from "./disposable/planted";

/**
 * CR-D1 (owner decision D-06, option A): admitPatient never admits a visit that
 * has ended, even one already advised for admission. Since this change no
 * screen can produce such a visit (no Advise Admission on an ended visit,
 * void-billing-only.spec.ts), so the setup writes one: an OPD visit advised
 * for admission, its end time set as a final bill sets it, a bed reserved for
 * it. The admit page still renders its form for that visit (it reads neither
 * the status nor the end time), so the post here is the page's own:
 *
 *  - Confirm Admission into the bed held for the visit is refused with "This
 *    visit has ended (billed or voided); advise admission on a new visit.";
 *  - so is Confirm Admission into another vacant bed;
 *  - afterwards the visit is still Admission Advised, no stay was opened (the
 *    admit page still shows its form; a visit with a stay is sent to the
 *    board), the held bed is still reserved for it, the other still vacant.
 *
 * NEEDS A SETUP NO SCREEN CAN MAKE. Before this file:
 *   MIG_SCHEMA=<the served schema> npx tsx --env-file=<.env.local> tests/disposable/setup.ts ended-advised
 * and after it (read-only: still advised and OPD, no admission or bed_occupancy
 * row, the bed still reserved for it):
 *   ... tests/disposable/setup.ts ended-advised-check
 * Without the planted visit this file is skipped. The planted request stays
 * on Admission Requests, holding its bed: run it after the full suite, or on
 * a fresh clone.
 *
 * Not here: OD-5's "the same on a voided IPD bill" (orders, prescriptions,
 * imaging and follow-ups refused, pharmacy issue and billing allowed, on an
 * IPD visit whose final bill was voided). It is reachable through the screens
 * (admit, discharge, final bill, void) and is listed for its own spec.
 *
 * WRITES NOTHING when the app is right: both confirmations are refused.
 */

test.describe.configure({ mode: "serial" });

const ATTENDANT = { name: "Murugan Veerappan", phone: "9842051736" };

const admitForm = (page: Page): Locator =>
  page.locator("form").filter({ has: page.getByRole("button", { name: "Confirm Admission" }) });

const bedChoice = (form: Locator, bedId: string): Locator => form.locator(`input[name="bedId"][value="${bedId}"]`);

/** Confirm Admission into `bedId` from the admit page, filled as the desk fills it; expect the ended-visit refusal. */
async function confirmIsRefused(page: Page, admitPath: string, bedId: string) {
  await page.goto(admitPath);
  await pageShown(page);
  const form = admitForm(page);
  await expect(form).toHaveCount(1);
  // The radios are visually hidden; their tiles (the label) take the click.
  await bedChoice(form, bedId).locator("xpath=..").click();
  await expect(bedChoice(form, bedId)).toBeChecked();
  await form.locator('input[name="attendantName"]').fill(ATTENDANT.name);
  await form.locator('input[name="attendantPhone"]').fill(ATTENDANT.phone);
  await form.locator('select[name="admissionType"]').selectOption("Emergency");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL((u) => u.pathname === "/admissions");
  await expect(page.getByText(ENDED_VISIT_NO_ADMISSION, { exact: true }).first()).toBeVisible();
}

test("an advised visit that has ended is not admitted, into its held bed or another, and no bed changes", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/admissions");
  await pageShown(page);
  const request = page.getByRole("row").filter({ hasText: ENDED_ADVISED_PLANTED.name });
  test.skip((await request.count()) === 0, "needs tests/disposable/setup.ts ended-advised against the served schema");
  await expect(request).toHaveCount(1);
  await expect(request.getByText(ENCOUNTER_STATUS.admission_advised, { exact: true })).toBeVisible();
  const href = (await request.locator('a[href$="/admit"]').first().getAttribute("href")) ?? "";
  const encounterId = href.match(/^\/admissions\/(\d+)\/admit$/)?.[1] ?? "";
  expect(encounterId, `the request's admit link (${href})`).not.toBe("");
  const admitPath = `/admissions/${encounterId}/admit`;

  // The bed the setup held for this visit is selected; another vacant one is offered.
  await page.goto(admitPath);
  await pageShown(page);
  await expect(page.getByText(/ is reserved for this patient and is selected below\.$/)).toBeVisible();
  const held = admitForm(page).locator('input[name="bedId"]:checked');
  await expect(held, "one bed held for this visit").toHaveCount(1);
  const heldBed = (await held.getAttribute("value")) ?? "";
  const otherBed = (await admitForm(page).locator('input[name="bedId"]:not(:checked)').first().getAttribute("value")) ?? "";
  expect(heldBed).not.toBe("");
  expect(otherBed, "another vacant bed on the board").not.toBe("");

  await test.step("into the bed held for it: refused", () => confirmIsRefused(page, admitPath, heldBed));
  await test.step("into another vacant bed: refused", () => confirmIsRefused(page, admitPath, otherBed));

  await test.step("the visit is still awaiting admission, with no stay opened", async () => {
    await page.goto("/admissions");
    await pageShown(page);
    const row = page.getByRole("row").filter({ hasText: ENDED_ADVISED_PLANTED.name });
    await expect(row.getByText(ENCOUNTER_STATUS.admission_advised, { exact: true })).toBeVisible();
    // A visit with a stay is sent from its admit page to the board; this one still gets the form.
    await page.goto(admitPath);
    await pageShown(page);
    expect(new URL(page.url()).pathname).toBe(admitPath);
    await expect(admitForm(page)).toHaveCount(1);
    await expect(bedChoice(admitForm(page), heldBed), "the held bed is still held for it").toBeChecked();
    await expect(bedChoice(admitForm(page), otherBed), "the other bed is still offered").toHaveCount(1);
  });

  await test.step("on the bed board: the held bed still reserved for this patient, the other still vacant", async () => {
    await page.goto(`/beds/${heldBed}`);
    await pageShown(page);
    await expect(page.locator("p").filter({ hasText: /^Held for / })).toContainText(ENDED_ADVISED_PLANTED.name);
    await page.goto(`/beds/${otherBed}`);
    await pageShown(page);
    await expect(page.getByRole("heading", { name: "Reserve for an admission" })).toBeVisible();
  });
});
