import { expect, test, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { VALUABLES_ACK, VALUABLES_MESSAGES, VALUABLES_WATERMARK, valuablesNo } from "../src/lib/consents";
import { RUN, loginName, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown } from "./support/ui";
import {
  fieldsOf,
  fillValuables,
  recordValuablesDeclaration,
  send,
  valuablesHistoryOn,
  valuablesStatusOn,
  withField,
  type Valuable,
} from "./support/consent";

/**
 * Valuables declaration, end to end (Phase 4 of the consents plan; the B5 role
 * matrix and the critic's changes, owner approval of 31 Oct 2026). Synthetic
 * patients only, registered by this spec.
 *
 *  1. The front desk lists several items: one kept by the patient, one handed
 *     to a relative (refused until the receiver is named), one taken into the
 *     hospital's custody (the custodian named). The same form sent twice
 *     records one declaration. The record's tab lists it.
 *  2. The receipt prints the items, the draft acknowledgement with its
 *     version and the lines to sign; opening it logs nothing, the Print
 *     button logs one print. A doctor reads the declaration and prints nothing.
 *  3. A nurse returns the item in custody (to a named person, confirmed):
 *     the declaration then reads All returned, the receipt says to whom.
 *  4. A wrong list is voided by a nurse with the reason (the front desk is
 *     refused); it prints VOIDED and a new one can be recorded.
 *  5. A minor's list is not signed by the patient; staff signing for an
 *     unconscious patient need two witnesses.
 *
 * WRITES DATA: two patients and three declarations. Run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(5 * 60_000);

const ADDRESS = "No. 7, Gandhi Road, Vellore 632001";
let p: Registered;
let m: Registered;
let v1 = "";
let v2 = "";
let deskName = "";

const ITEMS: Valuable[] = [
  { type: "jewellery", description: "Gold chain, about 2 sovereigns", disposition: "retained_by_patient" },
  { type: "phone", description: "Samsung mobile phone, black", disposition: "handed_to_relative" },
  { type: "cash", description: "Rs 2,000 in notes", disposition: "hospital_custody" },
];
const RELATIVE = { receiverName: "Raghavan Krishnan", receiverRelationship: "Husband", receiverPhone: "98400 12345" };

async function open(page: Page, id: string): Promise<void> {
  await page.goto(`/valuables/${id}`);
  await pageShown(page);
}

test("set-up: an adult and a minor, both synthetic", async ({ page }) => {
  deskName = await loginName(page, "front_desk");
  await signInAs(page, "front_desk");
  p = await registerPatient(page, { name: `Kalaivani Raghavan ${RUN.slice(-4)}`, age: "44", sex: "Female", phone: `87${RUN}`, address: ADDRESS });
  m = await registerPatient(page, { name: `Dinesh Kumar ${RUN.slice(-4)}`, age: "15", sex: "Male", phone: `88${RUN}`, address: ADDRESS });
});

test("1: several items, a relative's handover needs the receiver, custody names the custodian; sent twice, recorded once", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.getByText("No valuables declared")).toBeVisible();
  await page.getByRole("link", { name: "Record Valuables" }).first().click();
  await page.waitForURL(new RegExp(`/patients/${p.id}/valuables/new$`));
  await pageShown(page);
  await expect(page.locator("[data-draft-wording]").first()).toContainText("DRAFT – awaiting approval");
  await expect(page.locator("[data-valuables-wording]")).toContainText(VALUABLES_ACK.version);
  await expect(page.locator("[data-item-row]")).toHaveCount(6);
  await expect(page.locator('select[name="custodianUserId"] option:checked'), "the custodian is the login recording it, unless changed").toHaveText(deskName);

  // The phone handed to a relative with nobody named: refused, nothing recorded.
  const unnamed = await fillValuables(page, p.id, ITEMS, { signer: "patient", name: p.name, witness: "Lakshmi Narayanan" });
  await unnamed.getByRole("button", { name: "Record Declaration" }).click();
  await expect(page.getByText("Not recorded. Item 2: enter the name of the relative who received it.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/patients/${p.id}/valuables/new$`));

  // Add More Rows: more empty rows, at most 30.
  await page.locator("[data-more-rows]").click();
  await page.waitForURL(/\?rows=12$/);
  await expect(page.locator("[data-item-row]")).toHaveCount(12);

  const items = ITEMS.map((i) => (i.disposition === "handed_to_relative" ? { ...i, ...RELATIVE } : i));
  const form = await fillValuables(page, p.id, items, { signer: "patient", name: p.name, witness: "Lakshmi Narayanan" });
  const fields = await fieldsOf(form);
  await form.getByRole("button", { name: "Record Declaration" }).click();
  await page.waitForURL(/\/valuables\/\d+$/);
  await pageShown(page);
  v1 = /\/valuables\/(\d+)$/.exec(page.url())![1];
  await expect(page.getByText(VALUABLES_MESSAGES.recorded)).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: `Valuables Declaration ${valuablesNo(Number(v1))}` })).toBeVisible();
  await expect(valuablesStatusOn(page)).toHaveText("Recorded");
  await expect(page.locator("[data-valuables-facts]")).toContainText(`${p.name} (Patient)`);
  await expect(page.locator("[data-valuables-facts]")).toContainText("Lakshmi Narayanan");
  const rows = page.locator("[data-valuables-item]");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute("data-item-state", "retained_by_patient");
  await expect(rows.nth(0)).toContainText("Kept by the patient");
  await expect(rows.nth(1)).toContainText("Handed to Raghavan Krishnan (Husband)");
  await expect(rows.nth(1)).toContainText("98400 12345");
  await expect(rows.nth(2)).toHaveAttribute("data-item-state", "hospital_custody");
  await expect(rows.nth(2)).toContainText(`In hospital custody, received by ${deskName}`);
  // The front desk returns an item, a nurse voids (B5).
  await expect(page.locator("form[data-return-form]")).toHaveCount(1);
  await expect(page.locator("form[data-void-form]")).toHaveCount(0);

  // The same form sent again, as it stood: one declaration, not two.
  expect((await send(page, `/patients/${p.id}/valuables/new`, fields)).flash).toBe(ALREADY_SENT);
  await page.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator("[data-valuables-row]")).toHaveCount(1);
  await expect(page.locator(`[data-valuables-row="${v1}"]`)).toContainText("3 items: 1 in custody");
  expect(await valuablesHistoryOn(page, v1)).toEqual(["Created"]);
});

test("2: the receipt prints the items and the lines to sign; only the Print button logs a print; a doctor reads it and prints nothing", async ({ page, context, browser }) => {
  await signInAs(page, "front_desk");
  await page.addInitScript(() => {
    window.print = () => {};
  });
  await page.goto(`/print/valuables-receipt/${v1}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]"), "a recorded declaration prints clean").toHaveCount(0);
  await expect(page.locator("[data-print-item]")).toHaveCount(3);
  await expect(page.locator("[data-print-items]")).toContainText("Rs 2,000 in notes");
  await expect(page.locator("[data-print-items]")).toContainText("Handed to Raghavan Krishnan (Husband), 98400 12345");
  await expect(page.locator("[data-print-wording]")).toContainText("DRAFT – awaiting approval");
  await expect(page.getByText(VALUABLES_ACK.version).first()).toBeVisible();
  for (const caption of [
    "Signature of patient, guardian, or staff on the patient's behalf",
    "Signature of witness",
    "Signature of second witness (when staff sign on the patient's behalf)",
    "Signature of custodian (items in hospital custody)",
    "Staff name",
  ]) {
    await expect(page.locator(`[data-signature-line="${caption}"]`), caption).toHaveCount(1);
  }
  await expect(page.locator('[data-signature-line="Name of custodian"]')).toContainText(deskName);
  await page.reload();
  await pageShown(page);

  const other = await context.newPage();
  expect(await valuablesHistoryOn(other, v1), "opening and refreshing it logged nothing").toEqual(["Created"]);
  await page.getByRole("button", { name: "Print" }).click();
  await expect.poll(() => valuablesHistoryOn(other, v1), { timeout: 20_000 }).toEqual(["Printed", "Created"]);
  await other.close();

  // B5: a doctor views the declaration only; no receipt, no form.
  const ctx = await browser.newContext();
  const doctor = await ctx.newPage();
  await signInAs(doctor, "doctor");
  await open(doctor, v1);
  await expect(doctor.locator("[data-read-only-notice]")).toBeVisible();
  await expect(doctor.getByRole("link", { name: "Print Receipt" })).toHaveCount(0);
  await expect(doctor.locator("form[data-return-form], form[data-void-form]")).toHaveCount(0);
  await doctor.goto(`/print/valuables-receipt/${v1}`);
  await expect(doctor.getByText("No access to this screen")).toBeVisible();
  await doctor.goto(`/patients/${p.id}?tab=consents`);
  await pageShown(doctor);
  await expect(doctor.locator(`[data-valuables-row="${v1}"]`)).toBeVisible();
  await expect(doctor.getByRole("link", { name: "Record Valuables" })).toHaveCount(0);
  await ctx.close();
});

test("3: a nurse returns the item in custody to a named person; the declaration then reads All returned", async ({ page }) => {
  await signInAs(page, "nurse");
  await open(page, v1);
  const form = page.locator("form[data-return-form]");
  await expect(form).toHaveCount(1);
  await expect(form).toContainText("1 x Rs 2,000 in notes");
  await form.locator('input[name="returnedTo"]').fill("Raghavan Krishnan");
  const unconfirmed = await fieldsOf(form);
  expect((await send(page, `/valuables/${v1}`, unconfirmed)).flash).toBe(
    "Not returned. Confirm that the item was handed back and signed for in your presence."
  );
  await form.locator('input[name="attested"]').check();
  const fields = await fieldsOf(form);
  await form.getByRole("button", { name: "Return Item" }).click();
  await page.waitForLoadState("load");
  await pageShown(page);
  await expect(page.getByText(VALUABLES_MESSAGES.allReturned)).toBeVisible();
  await expect(valuablesStatusOn(page)).toHaveText("All returned");
  const cash = page.locator("[data-valuables-item]").nth(2);
  await expect(cash).toHaveAttribute("data-item-state", "returned");
  await expect(cash).toContainText("Returned to Raghavan Krishnan on");
  await expect(page.locator("form[data-return-form]")).toHaveCount(0);
  await expect(page.locator("form[data-void-form]"), "a list with an item handed back is not voided").toHaveCount(0);
  // Sent again: recorded once.
  expect((await send(page, `/valuables/${v1}`, fields)).flash).toBe(ALREADY_SENT);
  expect(await valuablesHistoryOn(page, v1)).toEqual(["Returned", "Printed", "Created"]);

  await page.goto(`/print/valuables-receipt/${v1}`);
  await pageShown(page);
  await expect(page.locator("[data-print-items]")).toContainText("Returned to Raghavan Krishnan on");
});

test("4: a wrong list is voided by a nurse with the reason; the front desk is refused; it prints VOIDED", async ({ page, browser }) => {
  await signInAs(page, "front_desk");
  v2 = await recordValuablesDeclaration(page, p.id, [{ type: "watch", description: "Titan wristwatch, steel strap", disposition: "retained_by_patient" }], {
    signer: "patient",
    name: p.name,
    witness: "Lakshmi Narayanan",
  });
  await expect(page.locator("form[data-void-form]"), "the front desk does not void (B5)").toHaveCount(0);

  const ctx = await browser.newContext();
  const nurse = await ctx.newPage();
  await signInAs(nurse, "nurse");
  await open(nurse, v2);
  const form = nurse.locator("form[data-void-form]");
  await expect(form).toHaveCount(1);
  const blank = await fieldsOf(form);
  expect((await send(nurse, `/valuables/${v2}`, blank)).flash).toBe("Not voided. Give the reason the declaration is voided.");
  const reason = "Listed against the wrong admission; recorded again";
  await form.locator('textarea[name="voidReason"]').fill(reason);
  const fields = await fieldsOf(form);

  // The front desk's crafted void: refused by the role check, nothing written.
  expect((await send(page, `/valuables/${v2}`, withField(fields, "voidReason", reason))).flash).toBe("Your role does not allow that action.");
  await open(page, v2);
  await expect(valuablesStatusOn(page)).toHaveText("Recorded");

  await form.getByRole("button", { name: "Void Declaration" }).click();
  await nurse.waitForLoadState("load");
  await pageShown(nurse);
  await expect(nurse.getByText(VALUABLES_MESSAGES.voided)).toBeVisible();
  await expect(valuablesStatusOn(nurse)).toHaveText("Voided");
  await expect(nurse.locator("[data-valuables-facts]")).toContainText(reason);
  await expect(nurse.getByRole("link", { name: "Record New Declaration" })).toBeVisible();
  expect((await send(nurse, `/valuables/${v2}`, fields)).flash).toBe(ALREADY_SENT);
  expect(await valuablesHistoryOn(nurse, v2)).toEqual(["Voided", "Created"]);
  await ctx.close();

  await page.goto(`/print/valuables-receipt/${v2}`);
  await pageShown(page);
  await expect(page.locator("[data-print-watermark]")).toHaveAttribute("data-print-watermark", VALUABLES_WATERMARK.voided!);
  await expect(page.locator("[data-print-recorded]")).toContainText(reason);
});

test("5: a minor does not sign their own list; staff signing for an unconscious patient need two witnesses", async ({ page }) => {
  await signInAs(page, "front_desk");
  const items: Valuable[] = [{ type: "jewellery", description: "Silver anklets, pair", quantity: "2", disposition: "hospital_custody" }];
  await page.goto(`/patients/${m.id}/valuables/new`);
  await pageShown(page);
  await expect(page.locator('input[name="signerType"][value="guardian"]'), "a guardian is offered first for a minor").toBeChecked();

  const self = await fillValuables(page, m.id, items, { signer: "patient", name: m.name, witness: "Lakshmi Narayanan" });
  await self.getByRole("button", { name: "Record Declaration" }).click();
  await expect(page.getByText("Not recorded. The patient's recorded age is 15. Under 18, a guardian or staff sign.")).toBeVisible();

  const staff = { signer: "staff_on_behalf" as const, name: "Sister Mary Joseph", witness: "Lakshmi Narayanan", reason: "unconscious" as const, cannotSign: true };
  const one = await fillValuables(page, m.id, items, staff);
  await one.getByRole("button", { name: "Record Declaration" }).click();
  await expect(page.getByText("Not recorded. Staff declared this on the patient's behalf: enter a second witness.")).toBeVisible();

  const id = await recordValuablesDeclaration(page, m.id, items, { ...staff, witness2: "Arul Prakash" });
  await expect(valuablesStatusOn(page)).toHaveText("Recorded");
  await expect(page.locator("[data-valuables-facts]")).toContainText("Sister Mary Joseph (Staff, on the patient's behalf)");
  await expect(page.locator("[data-valuables-facts]")).toContainText("Arul Prakash");
  await expect(page.locator("[data-valuables-facts]")).toContainText("Unconscious");
  await expect(page.locator("[data-valuables-item]").first()).toContainText("2");
  await page.goto(`/patients/${m.id}?tab=consents`);
  await pageShown(page);
  await expect(page.locator(`[data-valuables-row="${id}"]`)).toContainText("1 item: 1 in custody");
});
