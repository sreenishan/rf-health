import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The billing screen's two one-way commits (/billing/[encounterId]), as a
 * person does them since owner decision D-43 A: Generate Final Bill and Void
 * Bill ask once, inline ("Generate the final bill for ₹… (… lines, balance
 * payable ₹…)? Its charges are then final.", "Void bill RFH/B/… for ₹…? …"),
 * and Confirm acts. The control is src/components/confirm-submit.tsx.
 */

/** The Generate Final Bill form (`form[data-final-bill-form]`): its hidden encounterId, and the button. */
export function finalBillForm(page: Page): Locator {
  return page.locator("form[data-final-bill-form]");
}

/** The Void Bill form (`form[data-void-bill-form]`): its hidden encounterId, the reason, and the button. */
export function voidBillForm(page: Page): Locator {
  return page.locator("form[data-void-bill-form]");
}

/**
 * The confirm step of a form. Its `data-confirm-submit` is "ready" once the
 * page's script has taken the button over (before that a press sends the form
 * at once, as without JavaScript), and "confirming" while it asks.
 */
export function confirmStep(form: Locator): Locator {
  return form.locator("[data-confirm-submit]");
}

/** Wait for the script, press `button` in `form`, see it ask, then press Confirm. */
async function pressThenConfirm(form: Locator, button: string): Promise<void> {
  const step = confirmStep(form);
  await expect(step, `${button} is ready to ask`).toHaveAttribute("data-confirm-submit", "ready");
  await form.getByRole("button", { name: button, exact: true }).click();
  await expect(step, `${button} asks first`).toHaveAttribute("data-confirm-submit", "confirming");
  await form.getByRole("button", { name: "Confirm", exact: true }).click();
}

/**
 * Press Generate Final Bill, then Confirm. The caller waits for what follows
 * (the printed bill, or a refusal's message).
 */
export async function generateFinalBill(page: Page): Promise<void> {
  await pressThenConfirm(finalBillForm(page), "Generate Final Bill");
}

/**
 * Press Void Bill, then Confirm. The caller chooses the reason first (a press
 * with none is the browser's own refusal and asks nothing) and waits for what
 * follows (the "voided" message).
 */
export async function confirmVoidBill(page: Page): Promise<void> {
  await pressThenConfirm(voidBillForm(page), "Void Bill");
}
