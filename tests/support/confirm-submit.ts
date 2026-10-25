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
 * One helper for every D-43 confirm: Release Report (lab-release.ts) and Sign
 * & Report (radiology-sign.ts) are thin wrappers, and the later waves' confirms
 * (Final Bill, Submit Claim, Void) can be too.
 */
export async function confirmSubmit(form: Locator, button: string): Promise<void> {
  const step = form.locator("[data-confirm-submit]");
  await expect(step, `${button} is ready to ask`).toHaveAttribute("data-confirm-submit", "ready");
  await form.getByRole("button", { name: button, exact: true }).click();
  await expect(step, `${button} asks first`).toHaveAttribute("data-confirm-submit", "confirming");
  await form.getByRole("button", { name: "Confirm", exact: true }).click();
}
