import { expect, type APIResponse, type Locator, type Page } from "@playwright/test";
import { SUBMISSION_FIELD } from "../../src/lib/submission-token";
import { pageShown } from "./ui";

/**
 * Steps shared by the consent specs (general-consent.spec.ts,
 * consent-access.spec.ts, procedure-consent.spec.ts): create a pending general
 * consent from the patient record, record the signed form, plan a surgery and
 * write, sign and record its procedure consent, and send a form as it stands
 * (a crafted or repeated post, as a browser without script sends it). Screens
 * only; no SQL.
 */

export type Fields = [string, string][];
export type Sent = { status: number; location: string; flash: string | null };

/** "GC-000123" -> 123 */
export function consentIdOf(url: string): string {
  const id = /\/consents\/general\/(\d+)/.exec(url)?.[1] ?? "";
  expect(id, "a general consent's screen").not.toBe("");
  return id;
}

/** From the record's Consents & History tab: Create General Consent, then Create Pending Consent. Returns the consent id. */
export async function createGeneralConsent(page: Page, patientId: string): Promise<string> {
  await page.goto(`/patients/${patientId}?tab=consents`);
  await pageShown(page);
  await page.getByRole("link", { name: "Create General Consent" }).first().click();
  await page.waitForURL(new RegExp(`/patients/${patientId}/consents/general/new$`));
  await pageShown(page);
  await page.getByRole("button", { name: "Create Pending Consent" }).click();
  await page.waitForURL(/\/consents\/general\/\d+$/);
  await pageShown(page);
  return consentIdOf(page.url());
}

/** The Record Signed Form form on a consent's screen. */
export function acceptForm(page: Page): Locator {
  return page.locator('form[data-decision-form="accept"]');
}

export type Signing = {
  signer: "patient" | "guardian";
  name: string;
  witness: string;
  relationship?: string;
  reason?: "minor" | "unconscious" | "lacks_capacity" | "";
  cannotConsent?: boolean;
  paperRef?: string;
};

/** Fill Record Signed Form as staff do after the paper form was signed (nothing is sent). */
export async function fillAcceptance(page: Page, s: Signing): Promise<Locator> {
  const form = acceptForm(page);
  await expect(form).toHaveCount(1);
  for (const box of await form.locator('input[type="checkbox"][name^="scope_"]').all()) await box.check();
  await form.locator(`input[name="signerType"][value="${s.signer}"]`).check();
  await form.locator('input[name="signerName"]').fill(s.name);
  await form.locator('input[name="witnessName"]').fill(s.witness);
  await form.locator('input[name="guardianRelationship"]').fill(s.relationship ?? "");
  await form.locator('select[name="guardianReason"]').selectOption(s.reason ?? "");
  if (s.cannotConsent) await form.locator('input[name="cannotConsent"]').check();
  if (s.paperRef) await form.locator('input[name="paperFormRef"]').fill(s.paperRef);
  await form.locator('input[name="ageConfirmed"]').check();
  await form.locator('input[name="attested"]').check();
  return form;
}

/** Record Acceptance, and wait for the consent's screen to come back. */
export async function recordAcceptance(page: Page, s: Signing): Promise<void> {
  const form = await fillAcceptance(page, s);
  await form.getByRole("button", { name: "Record Acceptance" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
}

/** The status badge on a consent's own screen. */
export function statusOn(page: Page): Locator {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Status", exact: true }) }).locator("[data-general-consent-status]");
}

/** Every field a form sends, as the browser would (its token included). */
export async function fieldsOf(form: Locator): Promise<Fields> {
  await expect(form).toHaveCount(1);
  const fields = await form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
  expect(fields.some(([k]) => k.startsWith("$ACTION_ID_")), "the form posts a server action").toBe(true);
  expect(fields.find(([k]) => k === SUBMISSION_FIELD)?.[1] ?? "", "the form carries its one-time token").toMatch(/^[A-Za-z0-9_-]{16,64}$/);
  return fields;
}

/** The fields with one replaced (or added). */
export function withField(fields: Fields, key: string, value: string): Fields {
  return [...fields.filter(([k]) => k !== key), [key, value]];
}

function flashOf(res: APIResponse): string | null {
  for (const h of res.headersArray()) {
    if (h.name.toLowerCase() !== "set-cookie") continue;
    const m = /^rf_flash=([^;]*)/.exec(h.value);
    if (!m || !m[1]) continue;
    let v = m[1];
    for (let i = 0; i < 4 && v.startsWith("%"); i++) v = decodeURIComponent(v);
    try {
      return (JSON.parse(v) as { message: string }).message;
    } catch {
      return v;
    }
  }
  return null;
}

/** One post of the fields to `path` from the signed-in page, redirects not followed. */
export async function send(page: Page, path: string, fields: Fields): Promise<Sent> {
  const body = new FormData();
  for (const [k, v] of fields) body.append(k, v);
  const res = await page.request.post(path, {
    multipart: body,
    maxRedirects: 0,
    failOnStatusCode: false,
    headers: { Origin: new URL(page.url()).origin, Connection: "close" },
    timeout: 60_000,
  });
  const sent = { status: res.status(), location: res.headers()["location"] ?? "", flash: flashOf(res) };
  await res.dispose();
  return sent;
}

/** The events on a consent's history, oldest first ("created", "accepted", "printed"...). */
export async function eventsOn(page: Page, consentId: string): Promise<string[]> {
  await page.goto(`/consents/general/${consentId}`);
  await pageShown(page);
  return page.locator("[data-consent-event]").evaluateAll((els) => els.map((e) => e.getAttribute("data-consent-event") ?? ""));
}

/* ── Procedure consent (Phase 3) ────────────────────────────────────────── */

/** An Obstetrics & Gynaecology surgeon: a specialty tests/surgery.spec.ts never turns off. */
export const OBG_SURGEON = "Dr. Padmaja Nair · Obstetrics & Gynaecology";

/** "/consents/procedure/123" -> "123" */
export function procedureConsentIdOf(url: string): string {
  const id = /\/consents\/procedure\/(\d+)/.exec(url)?.[1] ?? "";
  expect(id, "a procedure consent's screen").not.toBe("");
  return id;
}

/** A doctor plans a surgery for the patient (tentative). Returns the surgery id. */
export async function planSurgery(page: Page, patientId: string, procedure: string, surgeon = OBG_SURGEON): Promise<string> {
  await page.goto(`/surgeries/new?patientId=${patientId}`);
  await pageShown(page);
  await page.getByLabel("Procedure").fill(procedure);
  await page.getByLabel("Surgeon").selectOption({ label: surgeon });
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  await pageShown(page);
  return /\/surgeries\/(\d+)$/.exec(new URL(page.url()).pathname)![1];
}

export const EXPLANATION = {
  purpose: "To look inside the abdomen and find the cause of the pelvic pain.",
  benefits: "A diagnosis, and treatment of what is found where it is safe to do so.",
  risks: "Bleeding, infection, injury to the bowel or bladder, and the risks of general anaesthesia.",
  alternatives: "Ultrasound and MRI follow-up, pain relief, or no procedure.",
  patientQuestions: "Will I need to stay overnight?",
  answersGiven: "Usually not; a day-care stay is planned.",
};

/** Fill New Procedure Consent's form for the surgery (nothing is sent). */
export async function fillProcedureConsent(page: Page, patientId: string, surgeryId: string): Promise<Locator> {
  await page.goto(`/patients/${patientId}/consents/procedure/new?surgery=${surgeryId}`);
  await pageShown(page);
  const form = page.locator("form[data-procedure-consent-form]");
  await expect(form).toHaveCount(1);
  for (const [k, v] of Object.entries(EXPLANATION)) await form.locator(`textarea[name="${k}"]`).fill(v);
  return form;
}

/** A doctor writes the procedure consent for the surgery. Returns the consent id. */
export async function writeProcedureConsent(page: Page, patientId: string, surgeryId: string): Promise<string> {
  const form = await fillProcedureConsent(page, patientId, surgeryId);
  await form.getByRole("button", { name: "Create Procedure Consent" }).click();
  await page.waitForURL(/\/consents\/procedure\/\d+$/);
  await pageShown(page);
  return procedureConsentIdOf(page.url());
}

/** The doctor signs the consent on its screen. */
export async function signAsDoctor(page: Page): Promise<void> {
  const form = page.locator("form[data-sign-form]");
  await form.locator('input[name="explainedByMe"]').check();
  await form.getByRole("button", { name: "Sign as Doctor" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
}

/** Record Signed Form on a procedure consent, filled (the explanation confirmed unless told otherwise; nothing is sent). */
export async function fillProcedureAcceptance(page: Page, s: Signing & { explained?: boolean; interpreter?: string }): Promise<Locator> {
  const form = await fillAcceptance(page, s);
  if (s.explained !== false) await form.locator('input[name="explained"]').check();
  if (s.interpreter) await form.locator('input[name="interpreterName"]').fill(s.interpreter);
  return form;
}

/** The status badge on a procedure consent's own screen. */
export function procedureStatusOn(page: Page): Locator {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Status", exact: true }) })
    .locator("[data-procedure-consent-status]");
}

/** The events on a procedure consent's history, oldest first. */
export async function procedureEventsOn(page: Page, consentId: string): Promise<string[]> {
  await page.goto(`/consents/procedure/${consentId}`);
  await pageShown(page);
  return page.locator("[data-consent-event]").evaluateAll((els) => els.map((e) => e.getAttribute("data-consent-event") ?? ""));
}

/* ── Valuables declaration (Phase 4) ────────────────────────────────────── */

export type Valuable = {
  type: "jewellery" | "watch" | "phone" | "cash" | "card" | "document" | "other";
  description: string;
  quantity?: string;
  disposition: "retained_by_patient" | "handed_to_relative" | "hospital_custody";
  receiverName?: string;
  receiverRelationship?: string;
  receiverPhone?: string;
};

export type ValuablesSigning = {
  signer: "patient" | "guardian" | "staff_on_behalf";
  name: string;
  witness: string;
  witness2?: string;
  relationship?: string;
  reason?: "minor" | "unconscious" | "lacks_capacity" | "";
  cannotSign?: boolean;
};

/** "/valuables/123" -> "123" */
export function valuablesIdOf(url: string): string {
  const id = /\/valuables\/(\d+)$/.exec(new URL(url).pathname)?.[1] ?? "";
  expect(id, "a valuables declaration's screen").not.toBe("");
  return id;
}

/** Open Record Valuables for the patient and fill it (nothing is sent). */
export async function fillValuables(page: Page, patientId: string, items: Valuable[], s: ValuablesSigning): Promise<Locator> {
  await page.goto(`/patients/${patientId}/valuables/new`);
  await pageShown(page);
  const form = page.locator("form[data-valuables-form]");
  await expect(form).toHaveCount(1);
  for (const [i, v] of items.entries()) {
    await form.locator(`select[name="item[${i}].type"]`).selectOption(v.type);
    await form.locator(`input[name="item[${i}].description"]`).fill(v.description);
    await form.locator(`input[name="item[${i}].quantity"]`).fill(v.quantity ?? "1");
    await form.locator(`select[name="item[${i}].disposition"]`).selectOption(v.disposition);
    await form.locator(`input[name="item[${i}].receiverName"]`).fill(v.receiverName ?? "");
    await form.locator(`input[name="item[${i}].receiverRelationship"]`).fill(v.receiverRelationship ?? "");
    await form.locator(`input[name="item[${i}].receiverPhone"]`).fill(v.receiverPhone ?? "");
  }
  await form.locator(`input[name="signerType"][value="${s.signer}"]`).check();
  await form.locator('input[name="signerName"]').fill(s.name);
  await form.locator('input[name="guardianRelationship"]').fill(s.relationship ?? "");
  await form.locator('select[name="guardianReason"]').selectOption(s.reason ?? "");
  await form.locator('input[name="witnessName"]').fill(s.witness);
  await form.locator('input[name="witness2Name"]').fill(s.witness2 ?? "");
  if (s.cannotSign) await form.locator('input[name="cannotConsent"]').check();
  await form.locator('input[name="attested"]').check();
  return form;
}

/** Record Declaration, and wait for the declaration's screen. Returns its id. */
export async function recordValuablesDeclaration(page: Page, patientId: string, items: Valuable[], s: ValuablesSigning): Promise<string> {
  const form = await fillValuables(page, patientId, items, s);
  await form.getByRole("button", { name: "Record Declaration" }).click();
  await page.waitForURL(/\/valuables\/\d+$/);
  await pageShown(page);
  return valuablesIdOf(page.url());
}

/** The status badge on a declaration's own screen. */
export function valuablesStatusOn(page: Page): Locator {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Status", exact: true }) }).locator("[data-valuables-status]");
}

/** The declaration's history (its audit rows, newest first) as the action labels shown ("Created", "Returned", "Printed"...). */
export async function valuablesHistoryOn(page: Page, id: string): Promise<string[]> {
  await page.goto(`/valuables/${id}`);
  await pageShown(page);
  return page.locator("[data-valuables-history] li").evaluateAll((els) => els.map((e) => (e.querySelector("span")?.textContent ?? "").trim()));
}

/* ── Report delivery consent (Phase 7) ──────────────────────────────────── */

export type DeliverySigning = {
  scope?: "lab" | "radiology" | "all";
  signer: "patient" | "guardian";
  name: string;
  relationship?: string;
  reason?: "minor" | "unconscious" | "lacks_capacity" | "";
  cannotConsent?: boolean;
};

/** "/report-delivery/123" -> "123" */
export function reportDeliveryIdOf(url: string): string {
  const id = /\/report-delivery\/(\d+)$/.exec(new URL(url).pathname)?.[1] ?? "";
  expect(id, "a report delivery consent's screen").not.toBe("");
  return id;
}

/** Open Record Report Delivery Preference for the patient and fill it (nothing is sent). */
export async function fillReportDelivery(page: Page, patientId: string, s: DeliverySigning): Promise<Locator> {
  await page.goto(`/patients/${patientId}/report-delivery/new`);
  await pageShown(page);
  const form = page.locator("form[data-report-delivery-form]");
  await expect(form).toHaveCount(1);
  if (s.scope) await form.locator(`input[name="scope"][value="${s.scope}"]`).check();
  await form.locator('input[name="method"][value="collect_in_person"]').check();
  await form.locator(`input[name="signerType"][value="${s.signer}"]`).check();
  await form.locator('input[name="signerName"]').fill(s.name);
  await form.locator('input[name="guardianRelationship"]').fill(s.relationship ?? "");
  await form.locator('select[name="guardianReason"]').selectOption(s.reason ?? "");
  if (s.cannotConsent) await form.locator('input[name="cannotConsent"]').check();
  await form.locator('input[name="attested"]').check();
  return form;
}

/** Record Preference, and wait for the consent's screen. Returns its id. */
export async function recordReportDelivery(page: Page, patientId: string, s: DeliverySigning): Promise<string> {
  const form = await fillReportDelivery(page, patientId, s);
  await form.getByRole("button", { name: "Record Preference" }).click();
  await page.waitForURL(/\/report-delivery\/\d+$/);
  await pageShown(page);
  return reportDeliveryIdOf(page.url());
}

/** The status badge on a report delivery consent's own screen. */
export function deliveryStatusOn(page: Page): Locator {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: "Status", exact: true }) }).locator("[data-report-delivery-status]");
}

/** The consent's history (its audit rows, newest first) as the action labels shown ("Created", "Revoked", "Printed"...). */
export async function deliveryHistoryOn(page: Page, id: string): Promise<string[]> {
  await page.goto(`/report-delivery/${id}`);
  await pageShown(page);
  return page.locator("[data-report-delivery-history] li").evaluateAll((els) => els.map((e) => (e.querySelector("span")?.textContent ?? "").trim()));
}
