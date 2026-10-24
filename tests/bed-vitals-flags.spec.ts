import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, signInAs } from "./support/journey";
import { fillField, pageShown, panel } from "./support/ui";

/**
 * D-45 (owner decision A, clinically confirmed 22 Oct 2026) on a bed's page
 * (/beds/[bedId], Wave 4 T1 with UI-48): the Vitals history names a fever and
 * a low oxygen saturation in words, by the vitals gauge's own rule
 * (`vitalsReadings` in doctor/_lib/vitals.tsx: Temp >= 100.4 °F "Fever",
 * SpO₂ < 94% "Low SpO₂"), on the critical pill beside the figure, never by
 * colour alone. The same look as the nurse's vitals history.
 *
 * A nurse records three ward vitals sets on a seeded inpatient's chart, then
 * reads the bed's page:
 *  1. 101.2 °F and 92%: the row says "Fever" and "Low SpO₂";
 *  2. 100.4 °F and 94% (the thresholds themselves): "Fever" only;
 *  3. 98.6 °F and 97%: neither.
 * Each row is found by its BP, newest first (`.first()`), so a reading left by
 * an earlier run with the same BP never stands in.
 *
 * WRITES DATA (three ward vitals sets on one seeded admission): run it on a
 * disposable copy.
 */

test.describe.configure({ mode: "serial" });

const UHID = /^RFH\/\d{4}\/\d{5}$/;
const d = (i: number) => RUN.slice(-1 - i, RUN.length - i);
const SETS = {
  both: { bp: `14${d(0)}/9${d(1)}`, pulse: "104", temp: "101.2", spo2: "92" },
  thresholds: { bp: `13${d(0)}/8${d(1)}`, pulse: "96", temp: "100.4", spo2: "94" },
  normal: { bp: `12${d(0)}/7${d(1)}`, pulse: "78", temp: "98.6", spo2: "97" },
};

let chart = "";
let uhid = "";

/** One ward vitals set through the chart's form; back on the chart once it is filed. */
async function recordWardSet(page: Page, set: { bp: string; pulse: string; temp: string; spo2: string }) {
  await page.goto(chart);
  await pageShown(page);
  const form = page.locator("#vitals-form");
  await fillField(form, /^BP/, set.bp);
  await fillField(form, /^Pulse/, set.pulse);
  await fillField(form, /^Temp/, set.temp);
  await fillField(form, /^SpO/, set.spo2);
  await form.getByRole("button", { name: "Save Vitals" }).click();
  await expect(page.getByText("Vitals added to the chart.").first()).toBeVisible();
}

/** The newest row of the bed page's Vitals history whose BP reads `bp`. */
function historyRow(page: Page, bp: string): Locator {
  return panel(page, /^Vitals$/).locator("tbody tr").filter({ hasText: bp }).first();
}

test("set up: three ward vitals sets on a seeded inpatient", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/nurse/inpatients");
  await pageShown(page);
  await page.getByRole("link", { name: "Ward Chart" }).first().click();
  await page.waitForURL(/\/nurse\/inpatients\/\d+$/);
  chart = new URL(page.url()).pathname;
  uhid = (await page.getByText(UHID).first().innerText()).trim();
  expect(uhid, "the inpatient's UHID on the ward chart").toMatch(UHID);

  await recordWardSet(page, SETS.both);
  await recordWardSet(page, SETS.thresholds);
  await recordWardSet(page, SETS.normal);
});

test("the bed's Vitals history says Fever and Low SpO₂ in words, at and past the thresholds only", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto("/beds");
  await pageShown(page);
  await page.locator(`a[href^="/beds/"][title*="(${uhid})"]`).first().click();
  await page.waitForURL(/\/beds\/\d+$/);
  await pageShown(page);

  const both = historyRow(page, SETS.both.bp);
  await expect(both.getByText("Fever", { exact: true })).toBeVisible();
  await expect(both.getByText("Low SpO₂", { exact: true })).toBeVisible();
  // Beside the figure the nurse typed, in its own cell.
  await expect(both.locator('[data-vitals-flag="Fever"]')).toContainText(SETS.both.temp);
  await expect(both.locator('[data-vitals-flag="Low SpO₂"]')).toContainText(SETS.both.spo2);

  const atThresholds = historyRow(page, SETS.thresholds.bp);
  await expect(atThresholds.locator('[data-vitals-flag="Fever"]')).toContainText(SETS.thresholds.temp);
  await expect(atThresholds.getByText("Low SpO₂", { exact: true })).toHaveCount(0);

  const normal = historyRow(page, SETS.normal.bp);
  await expect(normal).toContainText(SETS.normal.temp);
  await expect(normal.locator("[data-vitals-flag]")).toHaveCount(0);
  await expect(normal).not.toContainText("Fever");
  await expect(normal).not.toContainText("Low SpO₂");

  // Every row still names who recorded it (HMIS-014).
  for (const t of await panel(page, /^Vitals$/).locator("tbody tr").allInnerTexts()) {
    expect(/Recorded by \S|Recorder not recorded/.test(t), JSON.stringify(t)).toBe(true);
  }
});
