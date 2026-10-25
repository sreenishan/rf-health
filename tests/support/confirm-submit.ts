import { expect, type Locator } from "@playwright/test";

/**
 * A button that asks once, inline, before it sends its form (owner decision
 * D-43 A; src/components/confirm-submit.tsx): the first press shows the
 * question with Confirm and Back, and Confirm sends the form.
 *
 * Press `button` in `form`, then Confirm. Waits for the page's script first
 * (`data-confirm-submit` "ready"; before that a press sends the form at once,
 * as without JavaScript), so the press opens the question rather than
 * sending the form, and checks that it asks ("confirming"). The caller waits
 * for what follows (the next page, or a refusal's message).
 *
 * One helper for every D-43 confirm: Release Report (lab-release.ts), Sign &
 * Report (radiology-sign.ts), Generate Final Bill and Void Bill
 * (final-bill.ts), Submit Claim (submit-claim.ts) and switching demo mode on
 * (sign-in-mode.ts) are thin wrappers. `button` is the button's exact name,
 * or a pattern when the name carries a figure ("Submit Claim · ₹…").
 */
export async function confirmSubmit(form: Locator, button: string | RegExp): Promise<void> {
  const step = form.locator("[data-confirm-submit]");
  const what = typeof button === "string" ? button : String(button);
  await expect(step, `${what} is ready to ask`).toHaveAttribute("data-confirm-submit", "ready");
  await form.getByRole("button", typeof button === "string" ? { name: button, exact: true } : { name: button }).click();
  await expect(step, `${what} asks first`).toHaveAttribute("data-confirm-submit", "confirming");
  await form.getByRole("button", { name: "Confirm", exact: true }).click();
}
