import { expect, type Locator, type Page } from "@playwright/test";

/**
 * The lab result screen's release (/lab/results/[labOrderId]), as a person
 * does it since owner decision D-43 A: Release Report asks once, inline
 * ("Release 2 results (1 outside range, 0 critical) as …?"), and Confirm
 * releases. The control is src/components/confirm-submit.tsx.
 */

/** The release form (`form[data-release-form]`): its hidden labOrderId and basis, and the button. */
export function releaseForm(page: Page): Locator {
  return page.locator("form[data-release-form]");
}

/**
 * The confirm step of the release form. Its `data-confirm-submit` is "ready"
 * once the page's script has taken the button over (before that a press sends
 * the form at once, as without JavaScript), and "confirming" while it asks.
 */
export function releaseStep(page: Page): Locator {
  return releaseForm(page).locator("[data-confirm-submit]");
}

/**
 * Press Release Report, then Confirm. Waits for the page's script first, so
 * the press opens the question rather than sending the form. The caller waits
 * for what follows (the printed report, or a refusal's message).
 */
export async function releaseReport(page: Page): Promise<void> {
  const step = releaseStep(page);
  await expect(step, "the release is ready to ask").toHaveAttribute("data-confirm-submit", "ready");
  await releaseForm(page).getByRole("button", { name: "Release Report", exact: true }).click();
  await expect(step, "the release asks first").toHaveAttribute("data-confirm-submit", "confirming");
  await releaseForm(page).getByRole("button", { name: "Confirm", exact: true }).click();
}

/**
 * UI-30: the correction form (before release) and the amendment form (after
 * it) sit behind a closed disclosure, "Correct a value before release…" or
 * "Amend a released result…" (`details[data-revision-disclosure]`), so the
 * release stays the screen's strong action. Opens it before the form is
 * filled; does nothing when it is already open. Native: no script needed.
 */
export async function openRevisionForm(form: Locator): Promise<void> {
  const disclosure = form.locator("details[data-revision-disclosure]");
  await expect(disclosure, "the form sits behind its disclosure").toHaveCount(1);
  if (!(await disclosure.evaluate((d) => (d as HTMLDetailsElement).open))) await disclosure.locator("summary").click();
  await expect(disclosure, "the form is open").toHaveJSProperty("open", true);
}
