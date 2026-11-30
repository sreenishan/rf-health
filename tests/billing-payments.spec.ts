import { expect, test, type Page } from "@playwright/test";
import { generateFinalBill } from "./support/final-bill";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown, parseRupees } from "./support/ui";
import { OPEN_DISCOUNT_REQUEST } from "../src/lib/payments";
import { istYear } from "../src/lib/numbering";

/**
 * Billing: payments, receipts, refunds and discounts (owner approval, 24 Nov
 * 2026), in the browser, on one fresh outpatient visit:
 *
 *  1. The front desk takes deposits on the visit's Payments page: a UPI one
 *     without its reference is refused and nothing is written; cash and UPI
 *     ones get receipt numbers (RCP-<year>-<6 digits>). It is offered no
 *     cancel, discount or refund, and does not open the bill.
 *  2. Billing posts the charges, cancels a receipt with a reason (it stays on
 *     record, marked cancelled, and no longer counts; cancelling it again is
 *     refused), refuses a discount above the patient share, applies a small
 *     one at once, and sends one above the approval limit to the
 *     administrator: nothing reaches the bill and the final bill waits.
 *  3. The administrator is refused a deposit (a crafted post), and approves
 *     the discount from Discount Approvals; it does not apply it.
 *  4. Billing applies it and raises the final bill, which prints Less: Paid
 *     and Refund Due. A refund above the credit is refused; the credit is
 *     refunded with a voucher (RFD-…), leaving the visit settled.
 *  5. The day's collections list every receipt, the cancellation and the
 *     refund; the receipt and voucher print.
 *
 * The balance is read off the screen's own figure (`[data-balance]`) after
 * every step and checked against the arithmetic of what was done.
 *
 * WRITES DATA (a patient, a visit, a note, charges, receipts, discounts, a
 * final bill, a refund): run it against a disposable server.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(6 * 60_000);

const DEPARTMENT = "General Medicine";
const YEAR = istYear(new Date());
let encounterId = "";
let uhid = "";
let takeReceiptField = "";
let cancelledNo = "";

const payments = () => `/billing/payments/${encounterId}`;
const bill = () => `/billing/${encounterId}`;

/** The visit's balance as the screen shows it: positive due, negative credit, 0 settled. */
async function balance(page: Page): Promise<number> {
  const figure = page.locator("[data-balance]").first();
  await expect(figure).toBeVisible();
  const n = Number(await figure.getAttribute("data-balance"));
  const how = await figure.getAttribute("data-settlement");
  return how === "credit" ? -n : n;
}

/** The ledger row's figure (Patient share, Less: discount, Less: received …) in the Payments panel. */
async function ledger(page: Page, label: RegExp): Promise<number> {
  const row = page.locator("[data-payments-settlement] > div").filter({ hasText: label }).first();
  if ((await row.count()) === 0) return 0;
  return parseRupees(await row.locator("span").nth(1).innerText());
}

async function flashLeft(page: Page): Promise<string | null> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_flash");
  if (!cookie) return null;
  let value = cookie.value;
  while (value.startsWith("%")) value = decodeURIComponent(value);
  return (JSON.parse(value) as { message: string }).message;
}

/**
 * The `$ACTION_ID_<id>` field of the form marked `marker` (e.g. data-take-receipt) on the current page as the
 * server sends it (what a form without script carries; once hydrated the page no longer renders it).
 */
async function actionFieldOf(page: Page, marker: string): Promise<string> {
  const html = await page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.text()), page.url());
  // Only inside that form's markup (the marker is also in the page's streamed data).
  const form = html.match(new RegExp(`<form[^>]*${marker}[^>]*>([\\s\\S]*?)</form>`))?.[1] ?? "";
  expect(form, `the page serves a form ${marker}`).not.toBe("");
  const name = form.match(/name="(\$ACTION_ID_[^"]+)"/)?.[1];
  expect(name, `the form's action field in ${form.slice(0, 600)}`).toBeTruthy();
  return name!;
}

/** Post a server action as a form without script would, from the signed-in page; the flash it left. */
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

async function takeReceipt(page: Page, amount: string, mode: string, reference = "") {
  const form = page.locator("form[data-take-receipt]");
  await form.locator('input[name="amount"]').fill(amount);
  await form.locator('select[name="mode"]').selectOption(mode);
  await form.locator('input[name="reference"]').fill(reference);
  await form.getByRole("button", { name: /^Take (Deposit|Payment)$/ }).click();
}

test("setup: a consulted outpatient visit", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await registerPatient(page, {
    name: `Kamakshi Venkatraman ${RUN}`,
    age: "66",
    sex: "Female",
    phone: `86${RUN}`,
    address: "No. 8, Sannathi Street, Mylapore, Chennai 600004",
  });
  uhid = p.uhid;
  await bookWalkIn(page, p.id, DEPARTMENT);
  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, p.uhid, DEPARTMENT);
  await fillRemainingRequired(noteForm(page), "Knee pain on climbing stairs for a month.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
});

test("1 · the front desk takes deposits with receipt numbers; a UPI deposit needs its reference; no cancel, discount or refund", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/billing/payments");
  await pageShown(page);
  await page.getByRole("row").filter({ hasText: uhid }).getByRole("link", { name: /^Take Deposit / }).click();
  await page.waitForURL(new RegExp(`/billing/payments/${encounterId}$`));
  await pageShown(page);
  const start = await balance(page);

  await takeReceipt(page, "300", "upi");
  await expect(page.getByText("Nothing was recorded. A UPI payment needs its UPI transaction ID.").first()).toBeVisible();
  await expect(page.locator("tr[data-receipt-row]")).toHaveCount(0);

  await takeReceipt(page, "2000", "cash");
  await expect(page.getByText(new RegExp(`^Deposit of ₹2,000 recorded as receipt RCP-${YEAR}-\\d{6}\\.$`)).first()).toBeVisible();
  await takeReceipt(page, "300", "upi", "UPI 5550012345");
  await expect(page.getByText(new RegExp(`^Deposit of ₹300 recorded as receipt RCP-${YEAR}-\\d{6}\\.$`)).first()).toBeVisible();
  await expect(page.locator("tr[data-receipt-row]")).toHaveCount(2);
  const numbers = await page.locator("tr[data-receipt-row]").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-receipt-no")));
  expect(new Set(numbers).size, "two numbers, never the same").toBe(2);
  // Newest first (owner, 30 Nov 2026): the ₹300 taken second heads the list.
  await expect(page.locator("tr[data-receipt-row]").first()).toContainText("₹300");
  await expect(page.locator("tr[data-receipt-row]").last()).toContainText("₹2,000");
  expect(await balance(page), "both deposits count").toBe(start - 2300);

  // Billing's forms are not offered to the front desk, and the bill itself does not open.
  for (const f of ["form[data-cancel-receipt]", "form[data-give-discount]", "form[data-refund-credit]"]) await expect(page.locator(f)).toHaveCount(0);
  takeReceiptField = await actionFieldOf(page, "data-take-receipt");
  await page.goto(bill());
  await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
});

test("2 · billing cancels a receipt, refuses a discount above the patient share, applies a small one, and sends one over the limit for approval", async ({ page }) => {
  await signInAs(page, "billing");
  await page.goto(bill());
  await pageShown(page);
  const postAll = page.getByRole("button", { name: /^Post All/ });
  if ((await postAll.count()) > 0) {
    await postAll.click();
    await expect(page.getByText("All pending charges posted to the bill.").first()).toBeVisible();
  }
  const share = await ledger(page, /^Patient share/);
  expect(share, "a patient share to discount").toBeGreaterThan(100);
  expect(await balance(page)).toBe(share - 2300);

  // Cancel the ₹300 receipt: it stays, marked cancelled, and no longer counts.
  const row = page.locator("tr[data-receipt-row]").filter({ hasText: "₹300" });
  cancelledNo = (await row.getAttribute("data-receipt-no"))!;
  await row.getByText("Cancel", { exact: true }).click();
  const cancel = row.locator("form[data-cancel-receipt]");
  const cancelField = await actionFieldOf(page, "data-cancel-receipt");
  const receiptId = await cancel.locator('input[name="receiptId"]').inputValue();
  await cancel.locator('input[name="reason"]').fill("Entered against the wrong visit");
  await cancel.getByRole("button", { name: "Cancel Receipt" }).click();
  await expect(page.getByText(`Receipt ${cancelledNo} cancelled. ₹300 no longer counts towards the balance.`).first()).toBeVisible();
  const gone = page.locator(`tr[data-receipt-no="${cancelledNo}"]`);
  await expect(gone).toHaveAttribute("data-cancelled", "");
  await expect(gone).toContainText("Entered against the wrong visit");
  expect(await balance(page)).toBe(share - 2000);
  expect(
    await crafted(page, bill(), cancelField, { encounterId, receiptId, reason: "Again", back: bill() }),
    "a receipt is cancelled once"
  ).toBe(`Receipt ${cancelledNo} has already been cancelled.`);

  // A discount above the patient share is refused; nothing reaches the bill.
  const give = page.locator("form[data-give-discount]");
  const giveField = await actionFieldOf(page, "data-give-discount");
  expect(
    await crafted(page, bill(), giveField, { encounterId, amount: String(share + 1), percent: "", reason: "Hardship", note: "", back: bill() })
  ).toBe(`Nothing was given. The discount cannot be more than the patient share left, ${"₹" + (share).toLocaleString("en-IN")}.`);
  await page.goto(bill());

  // 10%: within the limit, applied at once.
  const ten = Math.round(share * 0.1);
  await give.locator('input[name="percent"]').fill("10");
  await give.locator('select[name="reason"]').selectOption("Senior citizen");
  await give.getByRole("button", { name: "Give Discount" }).click();
  await expect(page.getByText(`Discount of ₹${ten.toLocaleString("en-IN")} applied to the patient share.`).first()).toBeVisible();
  expect(await ledger(page, /^Less: discount/)).toBe(ten);
  expect(await balance(page)).toBe(share - ten - 2000);

  // 50% more: over 20% of the patient share in all, so it waits for the administrator.
  await give.locator('input[name="percent"]').fill("50");
  await give.locator('select[name="reason"]').selectOption("Hardship");
  await give.locator('input[name="note"]').fill("Pensioner; asked for help with the bill");
  await give.getByRole("button", { name: "Give Discount" }).click();
  await expect(page.getByText(/is above the approval limit, so it was sent to the administrator/).first()).toBeVisible();
  await expect(page.locator('[data-discount-request][data-status="pending"]')).toHaveCount(1);
  expect(await ledger(page, /^Less: discount/), "nothing on the bill until it is approved").toBe(ten);
  // The final bill waits for it.
  await expect(page.locator("form[data-final-bill-form]")).toHaveCount(0);
  await expect(page.getByText(OPEN_DISCOUNT_REQUEST).first()).toBeVisible();
});

test("3 · the administrator is refused a deposit, and approves the discount without applying it", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto(payments());
  await pageShown(page);
  await expect(page.locator("form[data-take-receipt]"), "no deposit form for the administrator").toHaveCount(0);
  expect(
    await crafted(page, payments(), takeReceiptField, { encounterId, kind: "deposit", amount: "100", mode: "cash", reference: "", back: payments() })
  ).toBe("Your role does not allow that action.");
  await page.goto(payments());
  await expect(page.locator("tr[data-receipt-row]"), "nothing was written").toHaveCount(2);

  await page.goto("/billing/discounts");
  await pageShown(page);
  const pending = page.locator('tr[data-discount-request][data-status="pending"]').filter({ hasText: uhid });
  await expect(pending).toHaveCount(1);
  await pending.getByRole("button", { name: /Approve Discount/ }).click();
  await expect(page.getByText(/^Discount of ₹[\d,]+ approved\. Billing applies it to the bill\.$/).first()).toBeVisible();
  await page.goto(bill());
  await expect(page.locator('[data-discount-request][data-status="approved"]')).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Apply Approved Discount" }), "the administrator never applies it").toHaveCount(0);
});

test("4 · billing applies it, raises the bill, and refunds the credit, never more", async ({ page }) => {
  await signInAs(page, "billing");
  await page.goto(bill());
  await pageShown(page);
  const share = await ledger(page, /^Patient share/);
  await page.getByRole("button", { name: "Apply Approved Discount" }).click();
  await expect(page.getByText(/^Approved discount of ₹[\d,]+ applied to the patient share\.$/).first()).toBeVisible();
  const discounts = await ledger(page, /^Less: discount/);
  expect(discounts).toBe(Math.round(share * 0.1) + Math.min(share - Math.round(share * 0.1), Math.round(share * 0.5)));
  const credit = -(await balance(page));
  expect(credit, "the deposit now exceeds what is owed").toBe(2000 - (share - discounts));

  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  const paid = page.locator("dt").filter({ hasText: /^Less: Paid$/ });
  await expect(paid.locator("xpath=following-sibling::dd[1]")).toHaveText("− ₹2,000");
  await expect(page.locator("dt").filter({ hasText: /^Refund Due$/ }).locator("xpath=following-sibling::dd[1]")).toHaveText(
    `₹${credit.toLocaleString("en-IN")}`
  );

  await page.goto(bill());
  await expect(page.locator("form[data-take-receipt]"), "nothing is due, so no payment is taken").toHaveCount(0);
  const refund = page.locator("form[data-refund-credit]");
  const refundField = await actionFieldOf(page, "data-refund-credit");
  expect(
    await crafted(page, bill(), refundField, { encounterId, amount: String(credit + 1), mode: "cash", reference: "", reason: "Overpaid", back: bill() })
  ).toBe(`Nothing was refunded. The refund cannot be more than the credit, ₹${credit.toLocaleString("en-IN")}.`);
  await page.goto(bill());
  await refund.locator('input[name="amount"]').fill(String(credit));
  await refund.locator('select[name="mode"]').selectOption("bank_transfer");
  await refund.locator('input[name="reference"]').fill("UTR TEST0001");
  await refund.locator('input[name="reason"]').fill("Deposit was more than the final patient share");
  await refund.getByRole("button", { name: "Refund" }).click();
  await expect(page.getByText(new RegExp(`^Refund of ₹${credit.toLocaleString("en-IN")} paid as voucher RFD-${YEAR}-\\d{6}\\.$`)).first()).toBeVisible();
  expect(await balance(page), "settled").toBe(0);
  await expect(page.locator("[data-balance]").first()).toHaveAttribute("data-settlement", "settled");
  await expect(page.locator("form[data-refund-credit]"), "no credit left to refund").toHaveCount(0);
});

test("5 · the day's collections list the receipts, the cancellation and the refund; the receipt and voucher print", async ({ page }) => {
  await signInAs(page, "billing");
  await page.goto("/billing/collections");
  await pageShown(page);
  const entries = page.locator("tr[data-collection-entry]").filter({ hasText: uhid });
  // Two receipts taken, one cancelled, one refund: four entries for this patient today.
  await expect(entries).toHaveCount(4);
  await expect(page.locator(`tr[data-collection-entry="receipt"][data-number="${cancelledNo}"]`)).toHaveCount(1);
  await expect(page.locator(`tr[data-collection-entry="cancelled"][data-number="${cancelledNo}"]`)).toHaveCount(1);
  await expect(page.locator('tr[data-collection-entry="refund"]').filter({ hasText: uhid })).toHaveCount(1);
  // Newest first (owner, 30 Nov 2026): the refund (test 4) heads this patient's entries, the first deposit is last.
  await expect(entries.first()).toHaveAttribute("data-collection-entry", "refund");
  await expect(entries.last()).toHaveAttribute("data-collection-entry", "receipt");
  await expect(entries.last()).not.toHaveAttribute("data-number", cancelledNo);

  await page.goto(payments());
  await page.locator(`tr[data-receipt-no="${cancelledNo}"]`).getByRole("link", { name: /^Print receipt / }).click();
  await expect(page.getByText("DEPOSIT RECEIPT", { exact: true })).toBeVisible();
  await expect(page.locator('[data-print-watermark="Cancelled"]')).toHaveCount(1);
  await page.goto(payments());
  await page.locator("tr[data-refund-row]").getByRole("link", { name: /^Print refund voucher / }).click();
  await expect(page.getByText("REFUND VOUCHER", { exact: true })).toBeVisible();
});
