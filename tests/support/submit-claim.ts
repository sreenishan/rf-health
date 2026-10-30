import { type Locator, type Page } from "@playwright/test";
import { confirmSubmit } from "./confirm-submit";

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
 * without JavaScript), press Submit Claim, see it ask, then press Confirm,
 * through the programme's one D-43 helper (./confirm-submit). The button's
 * name carries the amount ("Submit Claim · ₹…"), so it is found by its start.
 * The caller waits for what follows ("Claim submitted to the payer.").
 */
export async function submitClaim(page: Page): Promise<void> {
  await confirmSubmit(submitClaimForm(page), /^Submit Claim · /);
}
