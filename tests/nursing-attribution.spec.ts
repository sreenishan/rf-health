import { expect, test, type Locator, type Page } from "@playwright/test";
import { fillField, panel } from "./support/ui";
import { RUN, bookWalkIn, loginName, openConsultation, registerPatient, signInAs } from "./support/journey";

/**
 * Nursing attribution (HMIS-014): every vitals set and nursing note stores the
 * signed-in login that recorded it, and every chart and print that shows the
 * row names them ("Recorded by <name>"). Rows from before recorders were kept
 * say "Recorder not recorded"; nothing is attributed to anyone not on the row.
 *
 * 1. OPD triage: the nurse's set is named on the nurse's vitals screen, the
 *    doctor's consultation and the printed prescription.
 * 2. Ward: a note and a vitals set on a seeded inpatient are named on the
 *    nurse's ward chart, the doctor's inpatient chart and the bed's page.
 *
 * WRITES DATA (run on a disposable copy): one patient with one OPD visit and a
 * vitals set; one nursing note and one vitals set on a seeded admission.
 */

test.describe.configure({ mode: "serial" });

const UHID = /^RFH\/\d{4}\/\d{5}$/;

/** Every row of a chart says who recorded it, or that the recorder is not recorded. */
async function everyRowAttributed(rows: Locator, what: string): Promise<void> {
  const texts = await rows.allInnerTexts();
  for (const t of texts) {
    expect(/Recorded by \S|Recorder not recorded/.test(t), `${what}: ${JSON.stringify(t)}`).toBe(true);
  }
}

/** The header of the panel titled `title` (its actions read "<time> · Recorded by …"). */
const panelHeader = (page: Page, title: RegExp) => panel(page, title).locator("header");

test("an OPD vitals set names the nurse on the vitals screen, the consultation and the printed prescription", async ({
  page,
}) => {
  const nurse = await loginName(page, "nurse");
  const recordedBy = `Recorded by ${nurse}`;
  const bp = `13${RUN.slice(-1)}/8${RUN.slice(-2, -1)}`;

  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Triage Patient ${RUN}`,
    age: "58",
    sex: "Male",
    phone: `94${RUN}`,
    address: "Station Road, Pune",
  });
  await bookWalkIn(page, patient.id, "General Medicine");

  await signInAs(page, "nurse");
  await page.goto("/nurse");
  const link = page.getByRole("row").filter({ hasText: patient.uhid }).getByRole("link", { name: "Record Vitals" });
  const href = (await link.getAttribute("href")) ?? "";
  const encounterId = href.match(/\/nurse\/vitals\/(\d+)$/)?.[1] ?? "";
  expect(encounterId, "the visit's vitals screen").not.toBe("");
  await link.click();
  await page.waitForURL(/\/nurse\/vitals\/\d+$/);
  const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
  await fillField(form, /^BP/, bp);
  await fillField(form, /^Pulse/, "82");
  await page.getByRole("button", { name: "Save Vitals" }).click();
  await page.waitForURL(/\/nurse$/);

  await test.step("the nurse's vitals screen", async () => {
    await page.goto(`/nurse/vitals/${encounterId}`);
    await expect(panelHeader(page, /^Last reading this visit$/)).toContainText(recordedBy);
    const row = panel(page, /^Earlier readings this visit$/).getByRole("row").filter({ hasText: bp });
    await expect(row).toContainText(recordedBy);
  });

  await test.step("the doctor's consultation", async () => {
    await signInAs(page, "doctor");
    await openConsultation(page, patient.uhid, "General Medicine");
    await expect(panelHeader(page, /^Vitals$/)).toContainText(recordedBy);
  });

  await test.step("the printed prescription", async () => {
    await page.goto(`/print/prescription/${encounterId}`);
    const line = page.locator("p", { hasText: "Vitals at visit:" });
    await expect(line).toContainText(bp);
    await expect(line).toContainText(recordedBy);
  });
});

test("a ward note and vitals set name the nurse on the ward chart, the doctor's chart and the bed page", async ({ page }) => {
  const nurse = await loginName(page, "nurse");
  const recordedBy = `Recorded by ${nurse}`;
  const observation = `Comfortable through the shift, tolerating orals; attendant present. Ref ${RUN}.`;
  // 110 to 119 over 60 to 69: no other spec and no seeded reading is an 11x/6x, so in a full run this is the only
  // matching row on the first Ward Chart inpatient (bed-vitals-flags.spec.ts files 12x/7x, 13x/8x and 14x/9x there).
  const bp = `11${RUN.slice(-1)}/6${RUN.slice(-2, -1)}`;

  await signInAs(page, "nurse");
  await page.goto("/nurse/inpatients");
  await page.getByRole("link", { name: "Ward Chart" }).first().click();
  await page.waitForURL(/\/nurse\/inpatients\/\d+$/);
  const admissionId = page.url().match(/\/nurse\/inpatients\/(\d+)$/)![1];
  const uhid = (await page.getByText(UHID).first().innerText()).trim();

  const noteForm = page.locator("#note-form");
  await fillField(noteForm, /^Observation/, observation);
  await noteForm.getByRole("button", { name: "Save Note" }).click();
  // The stay's ward round and nursing notes are one list since hospital feedback round 1 (1.4).
  await expect(panel(page, /^Ward Round and Nursing Notes$/).getByText(observation)).toBeVisible();

  const vitalsForm = page.locator("#vitals-form");
  await fillField(vitalsForm, /^BP/, bp);
  await fillField(vitalsForm, /^Pulse/, "84");
  await vitalsForm.getByRole("button", { name: "Save Vitals" }).click();
  await expect(panel(page, /^Vitals Chart$/).getByText(bp)).toBeVisible();

  await test.step("the nurse's ward chart", async () => {
    const notes = panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]');
    await expect(notes.filter({ hasText: observation })).toContainText(recordedBy);
    await everyRowAttributed(notes, "nursing note");
    const readings = panel(page, /^Vitals Chart$/).locator("tbody tr");
    await expect(readings.filter({ hasText: bp })).toContainText(recordedBy);
    await everyRowAttributed(readings, "vitals set");
    await expect(panelHeader(page, /^Latest observations$/)).toContainText(recordedBy);
  });

  await test.step("the doctor's inpatient chart", async () => {
    await signInAs(page, "doctor");
    await page.goto(`/doctor/inpatients/${admissionId}`);
    const notes = panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]');
    await expect(notes.filter({ hasText: observation })).toContainText(recordedBy);
    await everyRowAttributed(notes, "nursing note");
    await expect(panelHeader(page, /^Vitals$/)).toContainText(recordedBy);
  });

  await test.step("the bed's page", async () => {
    await page.goto("/beds");
    await page.locator(`a[title*="(${uhid})"]`).first().click();
    await page.waitForURL(/\/beds\/\d+$/);
    const notes = panel(page, /^Nursing Notes$/).getByRole("listitem");
    await expect(notes.filter({ hasText: observation })).toContainText(recordedBy);
    const readings = panel(page, /^Vitals$/).locator("tbody tr");
    await expect(readings.filter({ hasText: bp })).toContainText(recordedBy);
    await everyRowAttributed(readings, "vitals set");
  });
});
