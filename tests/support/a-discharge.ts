import { expect, type Page } from "@playwright/test";
import { startDischarge } from "./ui";

/**
 * Hospital feedback step 3 (17 Nov 2026): Draft -> Sign -> Discharge. The
 * discharge summary is drafted and signed on its own page
 * (`/summaries/<admissionId>`), and the inpatient chart then offers only
 * "Complete Discharge & Print Summary" behind "Start discharge". Discharge is
 * refused until the summary is signed.
 *
 * Messages are SUMMARY_MESSAGES in src/lib/discharge.ts.
 */

export const SUMMARY_DRAFT_SAVED =
  "Discharge summary draft saved. Nothing is discharged until it is signed and the discharge is completed.";
export const SUMMARY_SIGNED =
  "Discharge summary signed. It can no longer be edited; add an addendum to correct it. The patient can now be discharged.";
export const SUMMARY_NOT_SIGNED =
  "Not discharged. Sign the discharge summary first: discharge needs a signed summary.";

export type DischargeTypeCode = "normal" | "on_request" | "lama" | "referred" | "absconded" | "death";

export type SummaryText = {
  dischargeType?: DischargeTypeCode;
  finalDiagnosis?: string;
  courseInHospital?: string;
  conditionAtDischarge?: string;
  treatmentGiven?: string;
  procedures?: string;
  investigationsSummary?: string;
  advice?: string;
  diet?: string;
  redFlags?: string;
};

const DEFAULTS: Required<Pick<SummaryText, "dischargeType" | "finalDiagnosis" | "courseInHospital" | "conditionAtDischarge">> = {
  dischargeType: "normal",
  finalDiagnosis: "Recovered.",
  courseInHospital: "Uneventful stay; responded to treatment.",
  conditionAtDischarge: "Stable, ambulant, tolerating orals.",
};

/** The admission id from a chart URL (`/doctor/inpatients/<id>`) or the current page. */
export function admissionIdOf(page: Page): number {
  const m = page.url().match(/\/doctor\/inpatients\/(\d+)/);
  if (!m) throw new Error(`Not on an inpatient chart: ${page.url()}`);
  return Number(m[1]);
}

/** Open the stay's discharge summary page. */
export async function openSummary(page: Page, admissionId: number): Promise<void> {
  await page.goto(`/summaries/${admissionId}`);
  await expect(page.getByRole("heading", { name: "Discharge Summary", exact: true }).first()).toBeVisible();
}

/** Fill the draft form on the summary page (only the fields given) and Save Draft. */
export async function saveSummaryDraft(page: Page, text: SummaryText): Promise<void> {
  const form = page.locator("form").filter({ has: page.locator('select[name="f_dischargeType"]') });
  if (text.dischargeType) await form.locator('select[name="f_dischargeType"]').selectOption(text.dischargeType);
  for (const key of [
    "finalDiagnosis",
    "courseInHospital",
    "conditionAtDischarge",
    "treatmentGiven",
    "procedures",
    "investigationsSummary",
    "advice",
    "diet",
    "redFlags",
  ] as const) {
    const v = text[key];
    if (v !== undefined) await form.locator(`textarea[name="f_${key}"]`).fill(v);
  }
  await form.getByRole("button", { name: "Save Draft" }).click();
  await expect(page.getByText(SUMMARY_DRAFT_SAVED)).toBeVisible();
}

/** Sign the saved draft. */
export async function signSummary(page: Page): Promise<void> {
  await page.getByRole("button", { name: /Sign Discharge Summary/ }).click();
  await expect(page.getByText(SUMMARY_SIGNED)).toBeVisible();
}

/** Draft (with defaults for what signing needs) and sign the stay's summary. */
export async function draftAndSignSummary(page: Page, admissionId: number, text: SummaryText = {}): Promise<void> {
  await openSummary(page, admissionId);
  await saveSummaryDraft(page, { ...DEFAULTS, ...text });
  await signSummary(page);
}

/**
 * On the chart (opened here), Start discharge and Complete Discharge & Print
 * Summary; waits for the printed summary. The summary must already be signed.
 */
export async function completeDischarge(page: Page, admissionId: number): Promise<void> {
  await page.goto(`/doctor/inpatients/${admissionId}`);
  await startDischarge(page);
  await page.getByRole("button", { name: /Complete Discharge/ }).click();
  await page.waitForURL(/\/print\/discharge-summary\/\d+$/);
}

/** The whole flow: draft, sign, complete. Ends on the printed summary. */
export async function dischargeStay(page: Page, admissionId: number, text: SummaryText = {}): Promise<void> {
  await draftAndSignSummary(page, admissionId, text);
  await completeDischarge(page, admissionId);
}
