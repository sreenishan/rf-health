import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, registerPatient, signInAs, type Registered } from "./support/journey";
import { fillField, pageShown, panel, rowFor } from "./support/ui";

/**
 * D-45 (owner decision A, clinically confirmed 22 Oct 2026), in the browser:
 * the vitals history table names a fever and a low oxygen saturation in words,
 * by the vitals gauge's own rule (Temp >= 100.4 °F "Fever", SpO₂ < 94% "Low
 * SpO₂"), never by colour alone.
 *
 * The nurse records three sets on one walk-in visit and reads the "Earlier
 * readings this visit" table on Record Vitals:
 *  1. 101.4 °F and 92%: the row says "Fever" and "Low SpO₂";
 *  2. 100.4 °F and 94% (the thresholds themselves): "Fever" only;
 *  3. 98.6 °F and 98%: neither.
 * The flags sit in the Temp and SpO₂ cells (`[data-vitals-flag]`), beside the
 * figure the nurse typed. The table is shared with the ward chart
 * (nurse/_components/vitals.tsx VitalsTable), so the ward's Vitals Chart reads
 * the same way.
 *
 * WRITES DATA (one patient, one walk-in visit, three vitals sets): run it on a
 * disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
let patient: Registered;
let vitalsHref = "";

/** One set through the Record Vitals form; back on the queue once it is filed. */
async function recordSet(page: Page, set: { bp: string; pulse: string; temp: string; spo2: string }) {
  await page.goto(vitalsHref);
  await pageShown(page);
  const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
  await fillField(form, /^BP/, set.bp);
  await fillField(form, /^Pulse/, set.pulse);
  await fillField(form, /^Temp/, set.temp);
  await fillField(form, /^SpO/, set.spo2);
  await form.getByRole("button", { name: "Save Vitals" }).click();
  await page.waitForURL(/\/nurse$/);
  await expect(page.getByText("Vitals recorded. The patient is ready for consultation.", { exact: true }).first()).toBeVisible();
}

/** The history row of the set whose BP reads `bp`. */
function historyRow(page: Page, bp: string): Locator {
  return panel(page, /^Earlier readings this visit$/).getByRole("row").filter({ hasText: bp });
}

test("set up: a walk-in on the nurse's queue", async ({ page }) => {
  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Annapoorani Subramanian ${RUN.slice(-4)}`,
    age: "49",
    sex: "Female",
    phone: `71${RUN}`,
    address: "No. 6, Kamarajar Salai, Madurai 625009",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "nurse");
  await page.goto("/nurse");
  await pageShown(page);
  vitalsHref = (await rowFor(page, patient.uhid).getByRole("link", { name: "Record Vitals" }).getAttribute("href")) ?? "";
  expect(vitalsHref, "the visit's vitals screen").toMatch(/^\/nurse\/vitals\/\d+$/);
});

test("the vitals history says Fever and Low SpO₂ in words, at and past the thresholds only", async ({ page }) => {
  await signInAs(page, "nurse");
  await recordSet(page, { bp: "146/94", pulse: "104", temp: "101.4", spo2: "92" });
  await recordSet(page, { bp: "138/88", pulse: "96", temp: "100.4", spo2: "94" });
  await recordSet(page, { bp: "124/80", pulse: "78", temp: "98.6", spo2: "98" });

  await page.goto(vitalsHref);
  await pageShown(page);
  await expect(panel(page, /^Earlier readings this visit$/).getByRole("row")).toHaveCount(4); // header and three sets

  const both = historyRow(page, "146/94");
  await expect(both.getByText("Fever", { exact: true })).toBeVisible();
  await expect(both.getByText("Low SpO₂", { exact: true })).toBeVisible();
  // Beside the figure the nurse typed, in its own cell.
  await expect(both.locator('[data-vitals-flag="Fever"]')).toContainText("101.4");
  await expect(both.locator('[data-vitals-flag="Low SpO₂"]')).toContainText("92");

  const atThresholds = historyRow(page, "138/88");
  await expect(atThresholds.getByText("Fever", { exact: true })).toBeVisible();
  await expect(atThresholds.getByText("Low SpO₂", { exact: true })).toHaveCount(0);

  const normal = historyRow(page, "124/80");
  await expect(normal.locator("[data-vitals-flag]")).toHaveCount(0);
  await expect(normal).not.toContainText("Fever");
  await expect(normal).not.toContainText("Low SpO₂");
});
