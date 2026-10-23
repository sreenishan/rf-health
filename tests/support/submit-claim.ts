import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The claim screen's one-way commit (/insurance/claims/[encounterId]), as a
 * person does it since owner decision D-43 A: Submit Claim asks once, inline
 * ("Submit claim RFH/CL/… to … for ₹…? Once it is filed, bill RFH/B/… can no
 * longer be voided."), and Confirm submits. The control is
 * src/components/confirm-submit.tsx.
 */

/** The Submit Claim form (`form[data-submit-claim-form]`): its token, the hidden encounterId, and the button. */
export function submitClaimForm(page: Page): Locator {
  return page.locator("form[data-submit-claim-form]");
}

/**
 * Wait for the page's script (before it, a press sends the form at once, as
 * without JavaScript), press Submit Claim, see it ask, then press Confirm. The
 * caller waits for what follows ("Claim submitted to the payer.").
 */
export async function submitClaim(page: Page): Promise<void> {
  const form = submitClaimForm(page);
  const step = form.locator("[data-confirm-submit]");
  await expect(step, "Submit Claim is ready to ask").toHaveAttribute("data-confirm-submit", "ready");
  await form.getByRole("button", { name: /^Submit Claim · / }).click();
  await expect(step, "Submit Claim asks first").toHaveAttribute("data-confirm-submit", "confirming");
  await form.getByRole("button", { name: "Confirm", exact: true }).click();
}
