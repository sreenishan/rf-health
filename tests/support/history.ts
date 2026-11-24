import { expect, type Locator, type Page } from "@playwright/test";
import type { Registered } from "./journey";
import { testAadhaar } from "./aadhaar";
import { pageShown } from "./ui";

/**
 * Steps shared by the allergy and medication history specs (consents plan,
 * Phase 5): register a synthetic patient with an allergy text, add an allergy
 * or a medicine from the record's Consents & History tab, read the banner.
 * Screens only; no SQL.
 */

/** Register as the front desk with the allergy text typed in (the registration box, OD-8), consent ticked. */
export async function registerWithAllergyText(
  page: Page,
  p: { name: string; phone: string; allergies: string; age?: string }
): Promise<Registered> {
  await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(p.name);
  await form.locator('input[name="age"]').fill(p.age ?? "52");
  await form.locator('select[name="sex"]').selectOption({ label: "Female" });
  await form.locator('input[name="phone"]').fill(p.phone);
  await form.locator('textarea[name="address"]').fill("No. 14, Anna Salai, Teynampet, Chennai 600018");
  await form.locator('[name="allergies"]').fill(p.allergies);
  // Required, and unique across patients: a fresh random number per registration.
  const aadhaar = testAadhaar();
  await form.locator('input[name="aadhaar"]').fill(aadhaar);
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
  expect(id, "the new patient's record").not.toBe("");
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  return { id, uhid, name: p.name };
}

export type NewAllergy = {
  type: "drug" | "food" | "environmental" | "other";
  substance: string;
  reaction?: string;
  severity: "mild" | "moderate" | "severe" | "life_threatening" | "unknown";
  source: "patient" | "guardian" | "staff_observed";
  reporter?: string;
  verifiedNow?: boolean;
};

/** Fill Add Allergy (nothing is sent). */
export async function fillAllergy(page: Page, a: NewAllergy): Promise<Locator> {
  const form = page.locator("form[data-allergy-form]");
  await expect(form).toHaveCount(1);
  await form.locator('select[name="allergyType"]').selectOption(a.type);
  await form.locator('input[name="substance"]').fill(a.substance);
  await form.locator('input[name="reaction"]').fill(a.reaction ?? "");
  await form.locator('select[name="severity"]').selectOption(a.severity);
  await form.locator('select[name="source"]').selectOption(a.source);
  await form.locator('input[name="reportedByName"]').fill(a.reporter ?? "");
  if (a.verifiedNow) await form.locator('input[name="verifiedNow"]').check();
  return form;
}

/** From the record's tab: Add Allergy, fill, send. Lands back on the tab (or wherever a refusal sends it). */
export async function addAllergy(page: Page, patientId: string, a: NewAllergy): Promise<void> {
  await page.goto(`/patients/${patientId}/allergies/new`);
  await pageShown(page);
  const form = await fillAllergy(page, a);
  await form.getByRole("button", { name: "Add Allergy" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
}

/** The allergy's id from its row on the record's tab, by its substance. */
export async function allergyIdOf(page: Page, patientId: string, substance: string): Promise<string> {
  await page.goto(`/patients/${patientId}?tab=consents`);
  await pageShown(page);
  const row = page.locator("[data-allergy-row]").filter({ hasText: substance });
  await expect(row).toHaveCount(1);
  return (await row.getAttribute("data-allergy-row")) ?? "";
}

/** The red strip of the patient banner on the current screen. */
export function bannerStrip(page: Page): Locator {
  return page.locator("[data-patient-banner] [data-allergy-banner]");
}

/** One allergy on the banner, by its substance. */
export function bannerItem(page: Page, substance: string): Locator {
  return bannerStrip(page).locator("[data-allergy-item]").filter({ hasText: substance });
}

export type NewMedication = {
  name: string;
  dose?: string;
  frequency?: string;
  route?: "oral" | "iv" | "im" | "sc" | "inhaled" | "topical" | "other";
  startDate?: string;
  prescriber?: string;
  source: "patient" | "guardian" | "staff_observed";
  addAgain?: boolean;
  verifiedNow?: boolean;
};

export async function fillMedication(page: Page, m: NewMedication): Promise<Locator> {
  const form = page.locator("form[data-medication-form]");
  await expect(form).toHaveCount(1);
  await form.locator('input[name="drugName"]').fill(m.name);
  await form.locator('input[name="dose"]').fill(m.dose ?? "");
  await form.locator('input[name="frequency"]').fill(m.frequency ?? "");
  await form.locator('select[name="route"]').selectOption(m.route ?? "");
  await form.locator('input[name="startDate"]').fill(m.startDate ?? "");
  await form.locator('input[name="prescriberText"]').fill(m.prescriber ?? "");
  await form.locator('select[name="source"]').selectOption(m.source);
  if (m.addAgain) await form.locator('input[name="confirmDuplicate"]').check();
  if (m.verifiedNow) await form.locator('input[name="verifiedNow"]').check();
  return form;
}

export async function addMedication(page: Page, patientId: string, m: NewMedication): Promise<void> {
  await page.goto(`/patients/${patientId}/medications/new`);
  await pageShown(page);
  const form = await fillMedication(page, m);
  await form.getByRole("button", { name: "Add Medication" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
}

/** The medicine rows on the record's tab whose line contains `name`. */
export async function medicationRows(page: Page, patientId: string, name: string): Promise<Locator> {
  await page.goto(`/patients/${patientId}?tab=consents`);
  await pageShown(page);
  return page.locator("[data-medication-row]").filter({ hasText: name });
}

/** The actions on an allergy's history, newest first ("Updated", "Verified", "Created"...). */
export async function allergyHistoryOn(page: Page, id: string): Promise<string[]> {
  await page.goto(`/allergies/${id}`);
  await pageShown(page);
  return page.locator("[data-allergy-history] li").evaluateAll((els) => els.map((e) => (e.querySelector("span")?.textContent ?? "").trim()));
}

/** The actions on a medicine's history, newest first. */
export async function medicationHistoryOn(page: Page, id: string): Promise<string[]> {
  await page.goto(`/medications/${id}`);
  await pageShown(page);
  return page.locator("[data-medication-history] li").evaluateAll((els) => els.map((e) => (e.querySelector("span")?.textContent ?? "").trim()));
}
