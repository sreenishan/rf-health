import { expect, type Page } from "@playwright/test";

/**
 * Masters > Security: choose a sign-in mode and save it, on the page already open.
 *
 * Owner decision D-43 A: switching demo mode ON asks once, inline, before it is saved: the first press of
 * Save Sign-in Mode turns it into a question ("Switch demo mode on? ...") with Confirm and Back, and Confirm
 * sends the form. Saving the mode already in force, or switching demo mode off, sends on the first press. So
 * this presses Confirm exactly when the save switches demo mode on (the "Currently:" line says
 * "Passwords required" and Demo mode is chosen).
 */
export async function saveSignInMode(page: Page, mode: "Demo mode" | "Passwords required"): Promise<void> {
  const currently = page.getByText("Currently:");
  await expect(currently).toBeVisible();
  const switchingOn = mode === "Demo mode" && (await currently.innerText()).includes("Passwords required");
  await page.getByLabel(mode === "Demo mode" ? /Demo mode/ : /Passwords required/).first().check();
  const save = page.getByRole("button", { name: "Save Sign-in Mode" });
  if (!switchingOn) {
    await save.click();
    return;
  }
  // The confirm step takes the button over once the page's script runs.
  await expect(page.locator("[data-confirm-submit]")).toHaveAttribute("data-confirm-submit", "ready");
  await save.click();
  const question = page.getByRole("group", { name: /^Switch demo mode on\?/ });
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Confirm", exact: true }).click();
}
