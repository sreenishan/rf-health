import { expect, type Locator, type Page } from "@playwright/test";

/**
 * A study's report form (/radiology/report/[orderId]), signed as a radiologist
 * does it since owner decision D-43 A: Sign & Report asks once, inline ("Sign
 * this report as <the radiologist chosen>? ..."), and Confirm signs. The
 * control is src/components/confirm-submit.tsx.
 */

/** The report form (`form[data-report-form]`): Technique, Findings, Impression, the signer and the button. */
export function reportForm(page: Page): Locator {
  return page.locator("form[data-report-form]");
}

/**
 * The confirm step of the report form. Its `data-confirm-submit` is "ready"
 * once the page's script has taken the button over (before that a press sends
 * the form at once, as without JavaScript), and "confirming" while it asks.
 */
export function signStep(page: Page): Locator {
  return reportForm(page).locator("[data-confirm-submit]");
}

/**
 * Press Sign & Report, then Confirm. Waits for the page's script first, so the
 * press opens the question rather than sending the form. The caller waits for
 * what follows (the printed report, or a refusal's message).
 */
export async function signReport(page: Page): Promise<void> {
  const step = signStep(page);
  await expect(step, "Sign & Report is ready to ask").toHaveAttribute("data-confirm-submit", "ready");
  await reportForm(page).getByRole("button", { name: "Sign & Report", exact: true }).click();
  await expect(step, "Sign & Report asks first").toHaveAttribute("data-confirm-submit", "confirming");
  await reportForm(page).getByRole("button", { name: "Confirm", exact: true }).click();
}
