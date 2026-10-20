import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillRemainingRequired, pageShown, panel } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  noteForm,
  openConsultation,
  prescribe,
  registerPatient,
  signInAs,
  type NewPatient,
} from "./support/journey";
import { ENCOUNTER_STATUS } from "../src/lib/constants";
import { ENDED_VISIT_NO_ADMISSION, VOIDED_VISIT_NOTE } from "../src/lib/void-reopen";

/**
 * A voided bill reopens its OPD visit for billing only (owner decision D-06,
 * option A; CR-D1), in the browser:
 *
 *  - the doctor's consultation offers no Advise Admission on the voided visit
 *    (and no "Admission advised" badge), and the order and prescription pads
 *    say "This visit's bill was voided for correction; clinical work goes on a
 *    new visit." in place of their forms;
 *  - adviseAdmission posted for the voided visit anyway (a crafted post, its
 *    action field read off another patient's consultation that still offers
 *    it) is refused with "This visit has ended (billed or voided); advise
 *    admission on a new visit.", the status stays Consulted, and the visit
 *    never reaches Admission Requests;
 *  - the pharmacy still issues the prescribed quantity during the void, and it
 *    is charged to the revised bill (…-R1). Unchanged behaviour, checked.
 *
 * Not driven here: admitPatient's refusal of an encounter that is advised AND
 * ended. After this change no screen can produce one (that is the fix), so it
 * is admit-ended-visit.spec.ts, after a disposable-schema setup
 * (tests/disposable/setup.ts ended-advised). The rule and the WHERE are also
 * held in void-reopen-rules.spec.ts. The voided IPD stay's chart note is the
 * same helper, also held there; OD-5's "the same on a voided IPD bill" has no
 * spec yet.
 *
 * WRITES DATA (two patients, two OPD visits, signed notes, a prescription, a
 * bill voided and reissued, a dispense): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

const DEPARTMENT = "General Medicine";
const CETIRIZINE = "Tab. Cetirizine 10mg";

const PEOPLE: Record<"voided" | "control", NewPatient> = {
  voided: { name: "Anandhi Ramasubramanian", age: "41", sex: "Female", phone: `83${RUN}`, address: "No. 5, Kamarajar Salai, Madurai 625009" },
  control: { name: "Senthil Nathan Arumugam", age: "56", sex: "Male", phone: `84${RUN}`, address: "No. 27, East Main Street, Thanjavur 613009" },
};

let voidedVisit = "";
let controlVisit = "";
let voidedUhid = "";

/** Sign the consultation note on the open consultation screen. */
async function signNoteHere(page: Page) {
  const form = noteForm(page);
  await fillRemainingRequired(form, "Itching and sneezing for a week; allergic rhinitis.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
}

/** The flash message the last action left for the next page, or null. */
async function flashLeft(page: Page): Promise<string | null> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_flash");
  if (!cookie) return null;
  let value = cookie.value;
  while (value.startsWith("%")) value = decodeURIComponent(value);
  return (JSON.parse(value) as { message: string }).message;
}

/** A form's `$ACTION_ID_<id>` field on the page as served (what a no-JavaScript submission carries). */
async function actionFieldOf(form: Locator, what: string): Promise<string> {
  const name = await form.locator('input[type="hidden"][name^="$ACTION_ID_"]').first().getAttribute("name");
  expect(name, what).toBeTruthy();
  return name!;
}

/** Post a server action to `path` as a form without JavaScript would, from the signed-in page; the flash it left. */
async function crafted(page: Page, path: string, actionField: string, fields: Record<string, string>): Promise<string | null> {
  await page.context().clearCookies({ name: "rf_flash" });
  await page.evaluate(
    async ({ path, actionField, fields }) => {
      const body = new FormData();
      body.append(actionField, "");
      for (const [k, v] of Object.entries(fields)) body.append(k, v);
      await fetch(path, { method: "POST", body, cache: "no-store" });
    },
    { path, actionField, fields }
  );
  return flashLeft(page);
}

test("setup: an OPD visit prescribed, billed and voided; another consulted visit that still offers Advise Admission", async ({ page }) => {
  await signInAs(page, "front_desk");
  const a = await registerPatient(page, PEOPLE.voided);
  await bookWalkIn(page, a.id, DEPARTMENT);
  const b = await registerPatient(page, PEOPLE.control);
  await bookWalkIn(page, b.id, DEPARTMENT);
  voidedUhid = a.uhid;

  await signInAs(page, "doctor");
  voidedVisit = await openConsultation(page, a.uhid, DEPARTMENT);
  await signNoteHere(page);
  await prescribe(page, { name: CETIRIZINE, dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "10" });
  controlVisit = await openConsultation(page, b.uhid, DEPARTMENT);
  await signNoteHere(page);

  await signInAs(page, "billing");
  await page.goto(`/billing/${voidedVisit}`);
  await pageShown(page);
  const postAll = page.getByRole("button", { name: /^Post All/ });
  if ((await postAll.count()) > 0) {
    await postAll.first().click();
    await expect(page.getByText("All pending charges posted to the bill.").first()).toBeVisible();
  }
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${voidedVisit}$`));
  await page.goto(`/billing/${voidedVisit}`);
  await pageShown(page);
  await page.locator('select[name="reason"]').first().selectOption("Incorrect charges posted");
  await page.getByRole("button", { name: "Void Bill" }).click();
  await expect(page.getByText(/voided\. Correct the charges/).first()).toBeVisible();
});

test("the doctor sees no Advise Admission on the voided visit, and the pads say it was voided for correction", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${voidedVisit}`);
  await pageShown(page);
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(page.getByRole("button", { name: /Advise Admission/ })).toHaveCount(0);
  await expect(page.getByText("Admission advised. Front desk will allot a bed")).toHaveCount(0);
  await expect(panel(page, /^Investigations$/).getByText(VOIDED_VISIT_NOTE, { exact: true })).toBeVisible();
  await expect(panel(page, /^Prescription$/).getByText(VOIDED_VISIT_NOTE, { exact: true })).toBeVisible();
  await expect(panel(page, /^Prescription$/).getByRole("button", { name: "Add to pad" })).toHaveCount(0);

  // The control visit, consulted and never billed, still offers it.
  await page.goto(`/doctor/consult/${controlVisit}`);
  await pageShown(page);
  await expect(page.getByRole("button", { name: /^Advise Admission$/ })).toBeVisible();
});

test("adviseAdmission posted for the voided visit is refused; it stays Consulted and never reaches Admission Requests", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${controlVisit}`);
  await pageShown(page);
  const advise = page.locator("form").filter({ has: page.getByRole("button", { name: /^Advise Admission$/ }) });
  const actionField = await actionFieldOf(advise, "the Advise Admission form's action field");

  const flash = await crafted(page, `/doctor/consult/${voidedVisit}`, actionField, { encounterId: voidedVisit });
  expect(flash).toBe(ENDED_VISIT_NO_ADMISSION);

  await page.goto(`/doctor/consult/${voidedVisit}`);
  await pageShown(page);
  await expect(page.getByText(ENCOUNTER_STATUS.consulted, { exact: true }).first()).toBeVisible();
  await expect(page.getByText(ENCOUNTER_STATUS.admission_advised, { exact: true })).toHaveCount(0);

  await signInAs(page, "front_desk");
  await page.goto("/admissions");
  await pageShown(page);
  await expect(page.getByRole("row").filter({ hasText: voidedUhid })).toHaveCount(0);
});

test("the pharmacy still issues the prescribed quantity during the void, and it is charged to the revised bill", async ({ page }) => {
  await signInAs(page, "pharmacy");
  const counter = `/pharmacy/${voidedVisit}`;
  await page.goto(counter);
  await pageShown(page);
  const row = page.getByRole("row").filter({ hasText: CETIRIZINE }).first();
  await row.locator('input[name="qty"]').fill("5");
  await row.getByRole("button", { name: "Issue" }).click();
  await expect(page.getByText("Medicine dispensed.", { exact: true }).first()).toBeVisible();
  await page.goto(counter);
  await pageShown(page);
  await expect(page.getByRole("row").filter({ hasText: CETIRIZINE }).first().locator("td").nth(2)).toHaveText("5");

  await signInAs(page, "billing");
  await page.goto(`/billing/${voidedVisit}`);
  await pageShown(page);
  await expect(panel(page, /^Posted Charges/).locator("tr[data-line-id]").filter({ hasText: /Cetirizine/ })).not.toHaveCount(0);
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${voidedVisit}$`));
  await expect(page.getByText(/RFH\/B\/\d{4}\/\d{5,}-R1/).first()).toBeVisible();
});
