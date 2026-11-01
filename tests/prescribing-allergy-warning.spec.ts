import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { LEGACY_LABEL } from "../src/lib/allergy-list";
import { ALLERGY_WARNING } from "../src/lib/allergy-match";
import type { Role } from "../src/lib/access";
import { RUN, bookWalkIn, chooseDrug, loginName, openConsultation, prescribe, signInAs, type Registered } from "./support/journey";
import { pageShown, panel, rx } from "./support/ui";
import { fieldsOf, send, withField, type Fields } from "./support/consent";
import { addAllergy, allergyIdOf, registerWithAllergyText } from "./support/history";

/**
 * The prescribing allergy warning (consents plan B4; owner decisions OD-5,
 * OD-5b and OD-5c, 31 Oct 2026), end to end on a synthetic patient whose
 * registration text says "Sulpha drugs" and to whom a nurse adds a
 * patient-reported, unverified Penicillin allergy.
 *
 *  1. The pad warns as soon as an allergen is chosen (an unverified allergy
 *     too, by the class list), and asks for a reason; an unrelated drug is
 *     added with no warning.
 *  2. A crafted post without the warning step, or with the step but no
 *     reason, adds nothing; a reason posted against other matches is refused
 *     as changed. The pad comes back with the drug chosen and the warning
 *     drawn by the server (no script needed).
 *  3. With a reason the line is added; the line says which allergy it matches
 *     and who overrode it with what reason; the patient's History tab has the
 *     audit row.
 *  4. An allergy recorded after the warning was shown makes the reason stale:
 *     refused, and the warning shows both.
 *  5. The registration text warns, labelled not verified.
 *  6. Pharmacy mapping a free-text line to an allergen stock item (OD-5c):
 *     refused without the pharmacist's reason (and with a stale one), then
 *     mapped with it; the counter and the doctor's pad show the reason.
 *  7. A refuted allergy no longer warns.
 *
 * WRITES DATA: one patient, one OPD visit, allergies, prescription lines, one
 * mapping. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const AMOX_CLAV = "Tab. Amoxicillin + Clavulanate 625mg";
const PARACETAMOL = "Tab. Paracetamol 650mg";
/** Not stocked, in the Penicillins class: warns by class. */
const AMPICILLIN = "Cap. Ampicillin 500 mg";
/** Not stocked, in the Sulfonamides class: warns by the registration text. */
const COTRIMOXAZOLE = "Tab. Cotrimoxazole 960 mg";
/** Not stocked, a brand name the class list does not hold: no warning when written. */
const BRAND = "Clavam 625 tablet";
const REASON = "Tolerated amoxicillin in 2024 without reaction; benefit outweighs the risk";
const PHARM_REASON = "Discussed with the prescriber by phone; dispense as written";

let a: Registered;
let visit = "";
let doctorName = "";
let pharmacistName = "";
let pen = "";
let amp = "";

async function as(browser: Browser, role: Role): Promise<Page> {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInAs(page, role);
  return page;
}

const consult = () => `/doctor/consult/${visit}`;
const pad = (page: Page) => panel(page, /^Prescription$/);
const rxForm = (page: Page) => pad(page).locator("form").filter({ has: page.locator('select[name="drugId"]') });
const warning = (scope: Page | Locator) => scope.locator("[data-allergy-warning]");
const padLine = (page: Page, name: string) => pad(page).getByRole("listitem").filter({ hasText: name });

async function openPad(page: Page): Promise<void> {
  await page.goto(consult());
  await pageShown(page);
  // Values chosen before hydration are lost on the client's first render.
  await page.waitForLoadState("networkidle");
}

/** Fill every field of the pad but the reason (nothing is sent). */
async function fillPad(page: Page, drug: string): Promise<void> {
  await chooseDrug(pad(page), drug);
  await pad(page).getByRole("combobox", { name: "Dose", exact: true }).selectOption("1 tab");
  await pad(page).getByRole("combobox", { name: "Frequency", exact: true }).selectOption("1-0-1");
  await pad(page).getByRole("combobox", { name: "Duration", exact: true }).selectOption("5 days");
  await pad(page).getByRole("spinbutton", { name: /^Quantity/ }).fill("10");
}

const without = (fields: Fields, ...keys: string[]): Fields => fields.filter(([k]) => !keys.includes(k));

/** A form's fields as the browser sends them (the mapping form carries no token). */
async function rawFields(form: Locator): Promise<Fields> {
  await expect(form).toHaveCount(1);
  return form.evaluate((el) =>
    [...new FormData(el as HTMLFormElement)].map(([k, v]) => [k, typeof v === "string" ? v : ""] as [string, string])
  );
}

test("set-up: a patient with 'Sulpha drugs' at registration, an unverified Penicillin allergy, and an OPD visit", async ({ page }) => {
  doctorName = await loginName(page, "doctor");
  pharmacistName = await loginName(page, "pharmacy");
  await signInAs(page, "front_desk");
  a = await registerWithAllergyText(page, { name: `Kalaivani Senthil ${RUN.slice(-4)}`, phone: `74${RUN}`, allergies: "Sulpha drugs" });
  await bookWalkIn(page, a.id, "General Medicine");
  await signInAs(page, "nurse");
  await addAllergy(page, a.id, { type: "drug", substance: "Penicillin", reaction: "rash", severity: "severe", source: "patient" });
  pen = await allergyIdOf(page, a.id, "Penicillin");
  await signInAs(page, "doctor");
  visit = await openConsultation(page, a.uhid, "General Medicine");
});

test("1: the pad warns as an allergen is chosen, unverified or not, and asks for a reason; an unrelated drug does not", async ({ page }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  await expect(warning(pad(page))).toHaveCount(0);
  await chooseDrug(pad(page), AMOX_CLAV);
  const box = warning(pad(page));
  await expect(box).toBeVisible();
  await expect(box).toContainText(ALLERGY_WARNING.title);
  const match = box.locator(`[data-allergy-match="A${pen}"]`);
  await expect(match).toHaveAttribute("data-match-verification", "unverified");
  await expect(match).toHaveAttribute("data-match-basis", "class");
  await expect(match).toContainText("Penicillin (rash, severe) – Patient-reported – not verified");
  await expect(match).toContainText("Matched: same drug class: Penicillins (class list, clinician review pending)");
  await expect(box.getByRole("textbox", { name: ALLERGY_WARNING.reasonLabel })).toHaveAttribute("required", "");
  await expect(box.locator('input[name="allergyAck"]')).toHaveValue(new RegExp(`^d\\d+\\|A${pen}$`));

  // A reason typed for this drug does not carry over to another drug that also matches: the box is cleared.
  const reasonBox = box.getByRole("textbox", { name: ALLERGY_WARNING.reasonLabel });
  await reasonBox.fill(REASON);
  await chooseDrug(pad(page), AMPICILLIN);
  await expect(box.locator('input[name="allergyAck"]')).toHaveValue(new RegExp(`^n\\w+\\|A${pen}$`));
  await expect(reasonBox, "the reason was written for another drug").toHaveValue("");
  await expect(box.locator(`[data-allergy-match="A${pen}"]`)).toBeVisible();

  // An unrelated drug: the warning goes; added with none, and its line says nothing of allergies.
  await chooseDrug(pad(page), PARACETAMOL);
  await expect(warning(pad(page))).toHaveCount(0);
  await prescribe(page, { name: PARACETAMOL, dose: "1 tab", frequency: "SOS", duration: "3 days", quantity: "6" });
  await expect(padLine(page, PARACETAMOL).locator("[data-rx-allergy]")).toHaveCount(0);
});

test("2: a crafted post without the warning step, or without a reason, adds nothing; the pad comes back warning", async ({ page }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  await fillPad(page, AMOX_CLAV);
  await expect(warning(pad(page))).toBeVisible();
  const fields = await fieldsOf(rxForm(page));
  const before = await padLine(page, AMOX_CLAV).count();
  const refused = new RegExp(
    `^${rx(`Not added. ${AMOX_CLAV} matches this patient's allergy list: Penicillin (Patient-reported – not verified). To prescribe it anyway`)}`
  );

  // No warning step at all: neither the acknowledgement nor a reason.
  const bare = await send(page, consult(), without(fields, "allergyAck", "allergyOverrideReason"));
  expect(bare.flash).toMatch(refused);
  // The step, but no reason.
  expect((await send(page, consult(), withField(fields, "allergyOverrideReason", ""))).flash).toMatch(refused);
  // A reason, against matches that were not shown.
  const crafted = withField(withField(fields, "allergyOverrideReason", REASON), "allergyAck", "d1|A999999");
  expect((await send(page, consult(), crafted)).flash).toMatch(/^Not added\. The allergy list or the drug changed after the warning was shown\./);

  // Nothing was added, and the server draws the pad with the drug chosen and the warning (no script needed).
  const html = await (await page.request.get(consult())).text();
  expect(html).toContain("data-allergy-warning");
  await openPad(page);
  await expect(padLine(page, AMOX_CLAV)).toHaveCount(before);
  await expect(pad(page).getByRole("combobox", { name: "Drug", exact: true }).locator("option:checked")).toHaveText(AMOX_CLAV);
  await expect(pad(page).getByRole("combobox", { name: "Dose", exact: true })).toHaveValue("1 tab");
  await expect(warning(pad(page))).toBeVisible();
  await expect(warning(pad(page)).getByRole("textbox", { name: ALLERGY_WARNING.reasonLabel })).toHaveValue("");
});

test("3: with a reason the line is added, says what it matches and who overrode it, and the History tab has the audit row", async ({ page }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  // A new sign-in: the refusal's draft stayed with the browser above.
  await fillPad(page, AMOX_CLAV);
  await expect(warning(pad(page))).toBeVisible();
  await warning(pad(page)).getByRole("textbox", { name: ALLERGY_WARNING.reasonLabel }).fill(REASON);
  await pad(page).getByRole("button", { name: "Add to pad" }).click();
  await expect(page.getByText("Added to the prescription.", { exact: true }).first()).toBeVisible();
  const line = padLine(page, AMOX_CLAV);
  await expect(line).toHaveCount(1);
  await expect(line.locator("[data-rx-allergy]")).toContainText("Allergy: Penicillin (rash, severe) – Patient-reported – not verified");
  const note = line.locator('[data-rx-override="doctor"]');
  await expect(note).toContainText(`Prescribed despite the allergy by ${doctorName}`);
  await expect(note).toContainText(REASON);

  // The draft is gone: the pad starts unchosen again.
  await openPad(page);
  await expect(pad(page).getByRole("combobox", { name: "Drug", exact: true })).toHaveValue("");
  await expect(warning(pad(page))).toHaveCount(0);

  await page.goto(`/patients/${a.id}?tab=history`);
  await pageShown(page);
  await expect(page.getByText("Allergy warning overridden").first()).toBeVisible();
  await expect(page.getByText(`${AMOX_CLAV} prescribed despite the allergy warning: Penicillin`).first()).toBeVisible();
});

test("4: an allergy recorded after the warning was shown makes the reason stale; the warning then shows both", async ({ page, browser }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  await fillPad(page, AMPICILLIN);
  await expect(warning(pad(page)).locator("[data-allergy-match]")).toHaveCount(1);
  await warning(pad(page)).getByRole("textbox", { name: ALLERGY_WARNING.reasonLabel }).fill(REASON);
  const fields = await fieldsOf(rxForm(page));

  const nurse = await as(browser, "nurse");
  await addAllergy(nurse, a.id, { type: "drug", substance: "Ampicillin", reaction: "hives", severity: "moderate", source: "patient" });
  amp = await allergyIdOf(nurse, a.id, "Ampicillin");
  await nurse.context().close();

  const sent = await send(page, consult(), fields);
  expect(sent.flash).toMatch(/^Not added\. The allergy list or the drug changed after the warning was shown\./);
  expect(sent.flash).toContain("Ampicillin (Patient-reported – not verified)");
  await openPad(page);
  await expect(padLine(page, AMPICILLIN)).toHaveCount(0);
  const box = warning(pad(page));
  await expect(box.locator(`[data-allergy-match="A${pen}"]`)).toHaveAttribute("data-match-basis", "class");
  await expect(box.locator(`[data-allergy-match="A${amp}"]`)).toHaveAttribute("data-match-basis", "name");
});

test("5: the registration text warns, labelled not verified", async ({ page }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  await chooseDrug(pad(page), COTRIMOXAZOLE);
  const match = warning(pad(page)).locator("[data-allergy-match]");
  await expect(match).toHaveCount(1);
  await expect(match).toContainText(`Sulpha drugs – ${LEGACY_LABEL}`);
  await expect(match).toContainText("same drug class: Sulfonamides");
  await expect(match).toHaveAttribute("data-allergy-match", /^L[0-9a-z]+$/);
});

test("6: pharmacy mapping a free-text line to an allergen needs the pharmacist's reason, which the doctor sees", async ({ page }) => {
  await signInAs(page, "doctor");
  await openPad(page);
  // A brand name the class list does not hold: written without a warning.
  await chooseDrug(pad(page), BRAND);
  await expect(warning(pad(page))).toHaveCount(0);
  await prescribe(page, { name: BRAND, dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: "10" });

  await signInAs(page, "pharmacy");
  await page.goto(`/pharmacy/${visit}`);
  await pageShown(page);
  const row = () => panel(page, /^Prescription$/).getByRole("row").filter({ hasText: BRAND }).first();
  // The doctor's override shows at the counter, read-only.
  const amoxRow = panel(page, /^Prescription$/).getByRole("row").filter({ hasText: AMOX_CLAV }).first();
  await expect(amoxRow.locator('[data-rx-override="doctor"]')).toContainText(REASON);

  await row().getByRole("combobox", { name: `Stock item for ${BRAND}` }).selectOption({ label: AMOX_CLAV });
  await row().getByRole("button", { name: "Use this item" }).click();
  await expect(page.getByText(new RegExp(`^${rx(`Not mapped. ${AMOX_CLAV} matches this patient's allergy list: Penicillin`)}`)).first()).toBeVisible();
  await expect(page).toHaveURL(/allergyRx=\d+&allergyItem=\d+$/);
  await expect(row()).toContainText("No stock item chosen");
  const form = row().locator("form[data-allergy-map-form]");
  await expect(warning(form).locator(`[data-allergy-match="A${pen}"]`)).toBeVisible();
  await expect(form.getByRole("textbox", { name: ALLERGY_WARNING.pharmacistReasonLabel })).toHaveAttribute("required", "");

  // A crafted post with a reason against matches that were not shown, or with no reason: nothing is mapped.
  // Drawn in the browser after the refusal: load it from the server, as a browser without script would.
  await page.reload();
  await pageShown(page);
  const fields = await rawFields(form);
  expect(fields.some(([k]) => k.startsWith("$ACTION_ID_")), "the form posts a server action").toBe(true);
  const stale = await send(page, `/pharmacy/${visit}`, withField(withField(fields, "allergyReason", PHARM_REASON), "allergyAck", "d1|A999999"));
  expect(stale.flash).toMatch(/^Not mapped\. The allergy list changed after the warning was shown\./);
  const bare = await send(page, `/pharmacy/${visit}`, without(fields, "allergyAck", "allergyReason"));
  expect(bare.flash).toMatch(/^Not mapped\. /);
  await page.reload();
  await pageShown(page);
  await expect(row()).toContainText("No stock item chosen");

  await form.getByRole("textbox", { name: ALLERGY_WARNING.pharmacistReasonLabel }).fill(PHARM_REASON);
  await form.getByRole("button", { name: "Use this item despite the allergy" }).click();
  await expect(page.getByText(`Stock item recorded: ${AMOX_CLAV}.`).first()).toBeVisible();
  await expect(row()).toContainText(`Stock item: ${AMOX_CLAV}`);
  await expect(row().locator("[data-rx-allergy]")).toContainText("Allergy: Penicillin");
  await expect(row().locator('[data-rx-override="pharmacy"]')).toContainText(`Stock item chosen despite the allergy by ${pharmacistName} (pharmacy)`);
  await expect(row().locator('[data-rx-override="pharmacy"]')).toContainText(PHARM_REASON);

  // The doctor sees the pharmacist's reason on the pad.
  await signInAs(page, "doctor");
  await openPad(page);
  await expect(padLine(page, BRAND).locator('[data-rx-override="pharmacy"]')).toContainText(PHARM_REASON);
  await expect(padLine(page, BRAND).locator("[data-rx-allergy]")).toContainText("Allergy: Penicillin");
});

test("7: a refuted allergy no longer warns", async ({ page }) => {
  await signInAs(page, "doctor");
  for (const id of [pen, amp]) {
    await page.goto(`/allergies/${id}`);
    await pageShown(page);
    const refute = page.locator("form[data-refute-form]");
    await refute.locator('textarea[name="notes"]').fill("Tolerated a full course of amoxicillin last year");
    await refute.getByRole("button", { name: "Refute Allergy" }).click();
    await page.waitForLoadState("load");
    await pageShown(page);
  }
  await openPad(page);
  await chooseDrug(pad(page), AMOX_CLAV);
  await expect(warning(pad(page))).toHaveCount(0);
  await chooseDrug(pad(page), AMPICILLIN);
  await expect(warning(pad(page))).toHaveCount(0);
  // The registration text still warns for its own class.
  await chooseDrug(pad(page), COTRIMOXAZOLE);
  await expect(warning(pad(page)).locator("[data-allergy-match]")).toHaveCount(1);
});
