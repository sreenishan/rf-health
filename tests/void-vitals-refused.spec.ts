import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillField, fillRemainingRequired, pageShown, panel, rowFor } from "./support/ui";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs, type NewPatient } from "./support/journey";
import { ENCOUNTER_STATUS } from "../src/lib/constants";
import { ENDED_VISIT_NO_VITALS, VOIDED_VISIT_NOTE } from "../src/lib/void-reopen";

/**
 * OPD vitals are refused on a billed or ended visit (owner decision 20 Oct
 * 2026, completing D-06 option A: a voided bill reopens the visit for billing
 * only), in the browser:
 *
 *  - a vitals form the nurse opened from the queue while the patient was
 *    waiting, saved after the doctor signed and the billing desk raised the
 *    final bill, is refused with "Not recorded. This visit has ended (billed or
 *    voided); record vitals on a new visit." and files no reading;
 *  - the nurse's queue offers neither Record Vitals nor Repeat Reading on the
 *    billed visit or on a visit whose bill was voided, and the vitals screen
 *    shows a note in place of the form (the voided one: "This visit's bill was
 *    voided for correction; clinical work goes on a new visit.");
 *  - recordOpdVitals posted for either visit anyway (a crafted post, its action
 *    field read off an open visit's vitals form) is refused with the same
 *    sentence; no reading is filed and neither status moves;
 *  - an open visit still records vitals from the queue as before.
 *
 * Inpatient ward vitals (addWardVitals, decided by the stay's discharge) are
 * not changed and not driven here. The rule, the lock order and the screens
 * are also held in void-reopen-rules.spec.ts.
 *
 * WRITES DATA (three patients, three OPD visits, two signed notes, two final
 * bills, one void, one vitals set): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

const DEPARTMENT = "General Medicine";
const BILLED_NOTE = "This visit is closed: it has been billed or has ended, so nothing more can be added to it.";

const PEOPLE: Record<"billed" | "voided" | "open", NewPatient> = {
  billed: { name: "Kavitha Jayaraman", age: "47", sex: "Female", phone: `85${RUN}`, address: "No. 14, Avvai Shanmugam Salai, Chennai 600086" },
  voided: { name: "Murugesan Palaniappan", age: "63", sex: "Male", phone: `86${RUN}`, address: "No. 9, Race Course Road, Coimbatore 641018" },
  open: { name: "Lakshmi Narayanan Iyer", age: "35", sex: "Female", phone: `87${RUN}`, address: "No. 31, North Car Street, Tirunelveli 627006" },
};

const uhid: Record<keyof typeof PEOPLE, string> = { billed: "", voided: "", open: "" };
let billedVisit = "";
let voidedVisit = "";
let openVisit = "";

/** Sign the consultation note on the open consultation screen. */
async function signNoteHere(page: Page) {
  const form = noteForm(page);
  await fillRemainingRequired(form, "Fever and body ache for two days; viral fever.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
}

/** Post every pending charge and raise the final bill, as the billing desk. */
async function finalBill(page: Page, visit: string) {
  await page.goto(`/billing/${visit}`);
  await pageShown(page);
  const postAll = page.getByRole("button", { name: /^Post All/ });
  if ((await postAll.count()) > 0) {
    await postAll.first().click();
    await expect(page.getByText("All pending charges posted to the bill.").first()).toBeVisible();
  }
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${visit}$`));
}

/** The visit the queue row's vitals link opens ("Record Vitals" while waiting). */
async function visitOf(row: Locator): Promise<string> {
  const href = (await row.getByRole("link", { name: "Record Vitals" }).getAttribute("href")) ?? "";
  const id = href.match(/\/nurse\/vitals\/(\d+)$/)?.[1] ?? "";
  expect(id, "the row's vitals screen").toMatch(/^\d+$/);
  return id;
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

/**
 * The visit's vitals screen, as the nurse: no reading on file, no form (no
 * Save Vitals), `note` in its place, and the visit still at `status`.
 */
async function expectNoReadingNoForm(page: Page, visit: string, note: string, status: string) {
  await page.goto(`/nurse/vitals/${visit}`);
  await pageShown(page);
  await expect(panel(page, /^Observations$/).getByText(note, { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Save Vitals" })).toHaveCount(0);
  await expect(page.locator('input[name="bp"]')).toHaveCount(0);
  await expect(panel(page, /^Last reading this visit$/)).toHaveCount(0);
  await expect(panel(page, /^Earlier readings this visit$/)).toHaveCount(0);
  await expect(page.getByText(status, { exact: true }).first()).toBeVisible();
}

test("setup: three walk-ins; one consulted, billed and its bill voided", async ({ page }) => {
  await signInAs(page, "front_desk");
  for (const who of ["billed", "voided", "open"] as const) {
    const r = await registerPatient(page, PEOPLE[who]);
    await bookWalkIn(page, r.id, DEPARTMENT);
    uhid[who] = r.uhid;
  }

  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  billedVisit = await visitOf(rowFor(page, uhid.billed));
  openVisit = await visitOf(rowFor(page, uhid.open));

  await signInAs(page, "doctor");
  voidedVisit = await openConsultation(page, uhid.voided, DEPARTMENT);
  await signNoteHere(page);

  await signInAs(page, "billing");
  await finalBill(page, voidedVisit);
  await page.goto(`/billing/${voidedVisit}`);
  await pageShown(page);
  await page.locator('select[name="reason"]').first().selectOption("Incorrect charges posted");
  await page.getByRole("button", { name: "Void Bill" }).click();
  await expect(page.getByText(/voided\. Correct the charges/).first()).toBeVisible();
});

test("a vitals form opened while the patient waited, saved after the final bill, is refused and files nothing", async ({
  page,
  browser,
}) => {
  // The nurse opens Record Vitals from the queue and starts typing.
  const nurse = await (await browser.newContext()).newPage();
  await signInAs(nurse, "nurse");
  await nurse.goto("/nurse");
  await pageShown(nurse);
  await rowFor(nurse, uhid.billed).getByRole("link", { name: "Record Vitals" }).click();
  await nurse.waitForURL(new RegExp(`/nurse/vitals/${billedVisit}$`));
  const form = nurse.locator("form").filter({ has: nurse.locator('input[name="bp"]') });
  await fillField(form, /^BP/, "132/86");
  await fillField(form, /^Pulse/, "88");

  // Meanwhile the doctor sees the patient and the billing desk raises the final bill.
  await signInAs(page, "doctor");
  const seen = await openConsultation(page, uhid.billed, DEPARTMENT);
  expect(seen).toBe(billedVisit);
  await signNoteHere(page);
  await signInAs(page, "billing");
  await finalBill(page, billedVisit);

  // The form on the nurse's screen is saved now: refused, nothing filed.
  await form.getByRole("button", { name: "Save Vitals" }).click();
  await nurse.waitForURL(/\/nurse$/);
  await expect(nurse.getByText(ENDED_VISIT_NO_VITALS, { exact: true }).first()).toBeVisible();
  await expectNoReadingNoForm(nurse, billedVisit, BILLED_NOTE, ENCOUNTER_STATUS.billed);
  await nurse.context().close();
});

test("the nurse's queue offers no Record Vitals or Repeat Reading on the billed or the voided visit; the vitals screen says why", async ({
  page,
}) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  for (const who of ["billed", "voided"] as const) {
    const row = rowFor(page, uhid[who]);
    await expect(row, `${who} visit on the queue`).toHaveCount(1);
    await expect(row.getByRole("link", { name: "Record Vitals" })).toHaveCount(0);
    await expect(row.getByRole("link", { name: "Repeat Reading" })).toHaveCount(0);
  }
  // The open visit, still waiting, is offered it.
  await expect(rowFor(page, uhid.open).getByRole("link", { name: "Record Vitals" })).toBeVisible();

  await expectNoReadingNoForm(page, voidedVisit, VOIDED_VISIT_NOTE, ENCOUNTER_STATUS.consulted);
  await expectNoReadingNoForm(page, billedVisit, BILLED_NOTE, ENCOUNTER_STATUS.billed);
});

test("recordOpdVitals posted for the billed or the voided visit is refused; no reading is filed and neither status moves", async ({
  page,
}) => {
  await signInAs(page, "nurse");
  await page.goto(`/nurse/vitals/${openVisit}`);
  await pageShown(page);
  const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
  const actionField = await actionFieldOf(form, "the vitals form's action field");

  for (const visit of [voidedVisit, billedVisit]) {
    const flash = await crafted(page, `/nurse/vitals/${visit}`, actionField, {
      encounterId: visit,
      bp: "124/80",
      pulse: "76",
      temp: "98.6",
      spo2: "98",
    });
    expect(flash, `visit ${visit}`).toBe(ENDED_VISIT_NO_VITALS);
  }

  await expectNoReadingNoForm(page, voidedVisit, VOIDED_VISIT_NOTE, ENCOUNTER_STATUS.consulted);
  await expectNoReadingNoForm(page, billedVisit, BILLED_NOTE, ENCOUNTER_STATUS.billed);
  // On the doctor's side too: the voided visit has no vitals set.
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${voidedVisit}`);
  await pageShown(page);
  await expect(panel(page, /^Vitals$/)).toContainText("Nursing has not recorded a set yet");
});

test("an open visit still records vitals from the queue", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  await rowFor(page, uhid.open).getByRole("link", { name: "Record Vitals" }).click();
  await page.waitForURL(new RegExp(`/nurse/vitals/${openVisit}$`));
  const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
  await fillField(form, /^BP/, "118/76");
  await fillField(form, /^Pulse/, "72");
  await form.getByRole("button", { name: "Save Vitals" }).click();
  await page.waitForURL(/\/nurse$/);
  await expect(page.getByText("Vitals recorded. The patient is ready for consultation.", { exact: true }).first()).toBeVisible();
  await expect(rowFor(page, uhid.open)).toContainText(ENCOUNTER_STATUS.vitals_done);

  await page.goto(`/nurse/vitals/${openVisit}`);
  await pageShown(page);
  await expect(panel(page, /^Last reading this visit$/)).toBeVisible();
  await expect(panel(page, /^Earlier readings this visit$/).getByRole("row").filter({ hasText: "118/76" })).toHaveCount(1);
  // Still open: a repeat reading can be taken.
  await expect(page.getByRole("button", { name: "Save Vitals" })).toBeVisible();
});
