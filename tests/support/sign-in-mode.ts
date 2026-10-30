import { expect, type Page } from "@playwright/test";
import { confirmSubmit } from "./confirm-submit";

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
  // The confirm step takes the button over once the page's script runs; the programme's one D-43 helper
  // (./confirm-submit) waits for it, presses, sees it ask and presses Confirm. The form is found by its mode
  // choices, which stay while it asks: Save Sign-in Mode itself gives way to the question's Confirm and Back.
  const form = page.locator("form").filter({ has: page.getByRole("radio", { name: /^Demo mode/ }) });
  await confirmSubmit(form, "Save Sign-in Mode");
}
