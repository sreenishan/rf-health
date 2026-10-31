import { expect, type APIResponse, type Locator, type Page } from "@playwright/test";
import { SUBMISSION_FIELD } from "../../src/lib/submission-token";
import { pageShown } from "./ui";

/**
 * Steps shared by the consent specs (general-consent.spec.ts,
 * consent-access.spec.ts): create a pending general consent from the patient
 * record, record the signed form, and send a form as it stands (a crafted or
 * repeated post, as a browser without script sends it). Screens only; no SQL.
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
