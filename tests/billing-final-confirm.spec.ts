import { expect, test, type Page, type Request } from "@playwright/test";
import { finalBillPrompt, voidBillPrompt } from "../src/app/(app)/billing/_lib/confirm-prompts";
import { confirmStep, finalBillForm, voidBillForm } from "./support/final-bill";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, panel, parseRupees } from "./support/ui";

/**
 * Wave 6, track 2: the billing screen's two one-way commits
 * (/billing/[encounterId]) ask once, inline, before they act (owner decision
 * D-43 A), in the browser. The rules over the source are
 * tests/billing-screen-rules.spec.ts.
 *
 *  1. Generate Final Bill. Before the page's script runs it is a plain submit
 *     button (the server HTML says "idle"): the confirm is a convenience, not
 *     a guard. Then the first press, by mouse or by keyboard, posts nothing
 *     and asks with the figures on the screen ("Generate the final bill for
 *     ₹… (1 line, balance payable ₹…)? Its charges are then final."); focus
 *     goes to Back. Back, and Escape inside the question, put the button back
 *     with focus on it. Confirm raises the bill: the printed bill.
 *  2. Void Bill. A press with no reason chosen is the browser's own refusal:
 *     nothing is asked and nothing is sent. With a reason, the first press
 *     asks, naming the bill and its gross; Back returns. Confirm voids it:
 *     the voided message, Voided Bills (1), and Generate Final Bill offered
 *     again.
 *
 * WRITES DATA (one patient, one OPD visit, one signed note, one final bill
 * raised and voided): run it against a disposable server, or reset the demo
 * afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
let encounterId = "";

async function openBill(page: Page) {
  await page.goto(`/billing/${encounterId}`);
  await expect(page.getByRole("heading", { name: "Post Charges" })).toBeVisible();
}

/** The POSTs sent to the page's own path while `run` runs, and for a moment after. */
async function postsDuring(page: Page, run: () => Promise<void>): Promise<string[]> {
  const path = new URL(page.url()).pathname;
  const posts: string[] = [];
  const seen = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === path) posts.push(r.url());
  };
  page.on("request", seen);
  try {
    await run();
    await page.waitForTimeout(1_500);
  } finally {
    page.off("request", seen);
  }
  return posts;
}

/** The figures the screen shows: the ledger's gross and line count, and the rail's balance. */
async function screenFigures(page: Page): Promise<{ gross: number; lines: number; balance: number; excess: boolean }> {
  const posted = panel(page, /^Posted Charges/);
  const gross = parseRupees(await posted.locator("tfoot td").nth(4).innerText());
  const lines = await posted.locator("tr[data-line-id]").count();
  const total = page.locator("[data-settlement] > div").filter({ hasText: /^(Balance Payable|Excess Advance)/ });
  await expect(total).toHaveCount(1);
  const label = (await total.locator("span").nth(0).innerText()).trim();
  const balance = parseRupees(await total.locator("span").nth(1).innerText());
  return { gross, lines, balance, excess: /excess/i.test(label) };
}

test("a consulted OPD visit with its charges posted, on the billing screen", async ({ page }) => {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, {
    name: `Muthulakshmi Ramanathan ${RUN}`,
    age: "47",
    sex: "Female",
    phone: `83${RUN}`,
    address: "No. 12, Bazaar Street, Saidapet, Chennai 600015",
  });
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const form = noteForm(page);
  await form.locator('[name="f_chief_complaint"]').fill("Dry cough for one week.");
  await form.locator('[name="f_provisional_diagnosis"]').fill("Upper respiratory tract infection.");
  await fillRemainingRequired(form, "Dry cough for one week.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await openBill(page);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await expect(page.getByText("All pending charges posted to the bill.")).toBeVisible();
  await expect(page.getByText("Everything is posted")).toBeVisible();
  await expect(finalBillForm(page)).toHaveCount(1);
});

test("D-43: Generate Final Bill asks once, inline, with the screen's figures; Back and Escape return; Confirm raises the bill", async ({
  page,
}) => {
  expect(encounterId, "the visit from the previous test").not.toBe("");
  await signInAs(page, "billing");

  // Without script the button is a plain submit button: the server HTML is "idle".
  await page.goto(`/billing/${encounterId}`);
  const html = await page.evaluate((u) => fetch(u, { cache: "no-store" }).then((r) => r.text()), page.url());
  expect(html).toContain('data-confirm-submit="idle"');
  expect(html).toContain("Generate Final Bill");

  await openBill(page);
  const form = finalBillForm(page);
  const step = confirmStep(form);
  const button = form.getByRole("button", { name: "Generate Final Bill", exact: true });
  const confirm = form.getByRole("button", { name: "Confirm", exact: true });
  const back = form.getByRole("button", { name: "Back", exact: true });
  const question = form.getByRole("group", { name: finalBillPrompt(await screenFigures(page)), exact: true });
  await expect(step, "the page's script has the button").toHaveAttribute("data-confirm-submit", "ready");

  // The first press asks: the question with Confirm and Back, focus on Back. Nothing is posted.
  const here = page.url();
  const sent = await postsDuring(page, async () => {
    await button.click();
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(sent, "the first press sends nothing").toEqual([]);
  expect(page.url(), "the page stays").toBe(here);
  await expect(question).toBeVisible();
  await expect(confirm).toBeVisible();
  await expect(back).toBeFocused();
  await expect(button, "the button gives way to the question").toHaveCount(0);

  // Back: the button again, with focus on it. Still not billed.
  await back.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();
  await expect(question).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Running Total", exact: true })).toBeVisible();

  // Escape inside the question does the same.
  await button.click();
  await expect(back).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();

  // From the keyboard the first press asks too: Enter on the button never bills at once.
  const byKey = await postsDuring(page, async () => {
    await button.press("Enter");
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(byKey, "Enter on the button sends nothing").toEqual([]);
  await expect(question).toBeVisible();

  // Confirm raises the bill: the printed bill.
  await confirm.click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await expect(page.getByText("FINAL BILL", { exact: true })).toBeVisible();
});

test("D-43: Void Bill asks once, inline, naming the bill; no reason is the browser's own refusal; Confirm voids it", async ({
  page,
}) => {
  expect(encounterId, "the visit from the previous tests").not.toBe("");
  await signInAs(page, "billing");
  await openBill(page);
  await expect(page.getByRole("heading", { name: "Void This Bill" })).toBeVisible();
  const billNo = (await page.locator("main").innerText()).match(/Bill (RFH\/B\/\d{4}\/\d{5,}(?:-R\d+)?)/)?.[1] ?? "";
  expect(billNo, "the raised bill's number in the heading").not.toBe("");
  const { gross } = await screenFigures(page);

  const form = voidBillForm(page);
  const step = confirmStep(form);
  const reason = form.locator('select[name="reason"]');
  const button = form.getByRole("button", { name: "Void Bill", exact: true });
  const back = form.getByRole("button", { name: "Back", exact: true });
  const question = form.getByRole("group", { name: voidBillPrompt({ billNo, gross }), exact: true });
  await expect(step, "the page's script has the button").toHaveAttribute("data-confirm-submit", "ready");

  // No reason chosen: the browser's own check refuses the press; nothing is asked or sent.
  const none = await postsDuring(page, async () => {
    await button.click();
  });
  expect(none, "a press with no reason sends nothing").toEqual([]);
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  expect(await reason.evaluate((s) => (s as HTMLSelectElement).validity.valid), "the reason is still wanted").toBe(false);

  // With a reason the first press asks, naming the bill; nothing is posted. Back returns.
  await reason.selectOption("Incorrect charges posted");
  const sent = await postsDuring(page, async () => {
    await button.click();
    await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  });
  expect(sent, "the first press sends nothing").toEqual([]);
  await expect(question).toBeVisible();
  await expect(back).toBeFocused();
  await back.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "ready");
  await expect(button).toBeFocused();
  await expect(page.getByRole("heading", { name: "Void This Bill" }), "still billed").toBeVisible();

  // Confirm voids it: the message, the voided bill listed, and the visit open for billing again.
  await button.click();
  await expect(step).toHaveAttribute("data-confirm-submit", "confirming");
  await form.getByRole("button", { name: "Confirm", exact: true }).click();
  await expect(page.getByText(/voided\. Correct the charges/).first()).toBeVisible();
  await expect(page.getByText("Voided Bills (1)")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Void This Bill" })).toHaveCount(0);
  await expect(finalBillForm(page).getByRole("button", { name: "Generate Final Bill", exact: true })).toBeVisible();
});
