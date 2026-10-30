import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { pageShown } from "./support/ui";
import { ensurePassword, signInAsAdmin, signInWithPassword } from "./support/passwords";
import { saveSignInMode } from "./support/sign-in-mode";

/**
 * Owner decision D-43 A (UI-23 in the UI review), on Masters > Security:
 * switching demo mode ON asks once, inline, before it is saved. Demo mode opens
 * one-click sign-in as any active login, the administrator's included, so the
 * first press of Save Sign-in Mode turns the button into one row: the question
 * ("Switch demo mode on? ...") above Confirm and Back. Confirm saves (the same
 * form, radios and action as before); Back, or Escape, puts the button back and
 * sends nothing.
 *
 * Only that switch asks: saving the mode already in force, and switching demo
 * mode off, send on the first press as before (tests/demo-mode-sessions.spec.ts
 * and security-audit.spec.ts drive those through support/sign-in-mode.ts).
 * Without script the button is the plain submit button it always was: the
 * confirm is a convenience, not a guard (D-43). The control is the shared
 * src/components/confirm-submit.tsx, through
 * src/app/(app)/masters/security/sign-in-mode-submit.tsx.
 *
 * The source rule runs without a browser. WRITES DATA: demo mode is switched
 * off and on again, and the administrator's password is set first
 * (support/passwords): run it on a disposable copy or the dev database.
 */

test.describe.configure({ mode: "serial" });

const REPO = path.resolve(__dirname, "..");
const PAGE = "src/app/(app)/masters/security/page.tsx";
const BUTTON = "src/app/(app)/masters/security/sign-in-mode-submit.tsx";
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");

const QUESTION = /^Switch demo mode on\?/;

test("the source: Save Sign-in Mode asks through the shared confirm step, only when it would switch demo mode on", () => {
  const page = read(PAGE);
  expect(page).toContain('import { SignInModeSubmit } from "./sign-in-mode-submit"');
  expect(page, "the same form and action").toMatch(/<form action=\{saveSecurity\}>/);
  expect(page).toContain("<SignInModeSubmit demoMode={demoMode} />");
  // No other submit button sends the form.
  expect(page).not.toMatch(/<SubmitButton\b/);
  // The two radios are unchanged.
  expect(page.match(/name="demoMode"/g)).toHaveLength(1);
  expect(page).toMatch(/option\(\s*"on",\s*"Demo mode",/);
  expect(page).toMatch(/option\(\s*"off",\s*"Passwords required",/);

  const button = read(BUTTON);
  expect(button.startsWith('"use client";')).toBe(true);
  expect(button).toContain('import { ConfirmSubmit } from "@/components/confirm-submit"');
  // It asks only while the form would switch demo mode on, read from the form's own radios.
  expect(button).toContain('{!demoMode && choice === "on" ? (');
  expect(button).toContain('new FormData(form).get("demoMode") === "on"');
  expect(button).toContain('form.addEventListener("change", read)');
  expect(button).toContain(
    "Switch demo mode on? Anyone who opens the login page can then sign in with one click as any active login, the administrator included."
  );
  // Both branches are the same Save Sign-in Mode button.
  expect(button.match(/^\s*Save Sign-in Mode\s*$/gm)).toHaveLength(2);
  expect(button).not.toContain("—");
});

/** The Sign-in Mode form on Masters > Security. */
const modeForm = (page: Page) => page.locator("form").filter({ has: page.locator('input[name="demoMode"]') });
const step = (page: Page) => modeForm(page).locator("[data-confirm-submit]");

test("with demo mode on, saving asks nothing, whichever mode is chosen", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/masters/security");
  await pageShown(page);
  await expect(page.getByText("Currently:")).toContainText("Demo mode");
  const form = modeForm(page);
  await form.getByLabel(/Passwords required/).check();
  await expect(form.getByRole("button", { name: "Save Sign-in Mode" })).toBeVisible();
  await expect(step(page)).toHaveCount(0);
  await form.getByLabel(/Demo mode/).first().check();
  await expect(step(page)).toHaveCount(0);
  // Nothing was sent.
  await expect(page).toHaveURL(/\/masters\/security$/);
});

test("switching demo mode on asks first; Back and Escape send nothing; Confirm switches it on", async ({ page, browser }, testInfo) => {
  // Demo mode goes off only while an administrator has a password to sign in with.
  const adminPassword = await ensurePassword(browser, "admin");
  await signInAsAdmin(page);
  await page.goto("/masters/security");
  await pageShown(page);
  await saveSignInMode(page, "Passwords required");
  // The administrator's own one-click session ended with demo mode (GAP-088).
  await page.waitForURL(/\/login/);
  await signInWithPassword(page, "admin", adminPassword);
  await page.waitForURL(/\/dashboard/);

  try {
    await page.goto("/masters/security");
    await pageShown(page);
    await expect(page.getByText("Currently:")).toContainText("Passwords required");

    // Without script: the server HTML's button is the plain submit button and nothing asks. The page arrives
    // inside the app's streaming boundary ((app)/loading.tsx), which only script reveals, so without script it
    // is read as sent, by its markup (a hidden button has no accessible name), not clicked; nor could a choice
    // of radio change the button without script. The button streams in a chunk of its own, which only script
    // moves into the form, so it is looked for in the whole document.
    const noScript = await browser.newContext({
      baseURL: testInfo.project.use.baseURL,
      javaScriptEnabled: false,
      storageState: await page.context().storageState(),
    });
    try {
      const p = await noScript.newPage();
      await p.goto("/masters/security");
      await expect(modeForm(p)).toHaveCount(1);
      await expect(p.locator("button", { hasText: /^\s*Save Sign-in Mode\s*$/ })).toHaveAttribute("type", "submit");
      await expect(p.locator("[data-confirm-submit]")).toHaveCount(0);
      await expect(p.locator("button", { hasText: /^\s*Confirm\s*$/ })).toHaveCount(0);
    } finally {
      await noScript.close();
    }

    const form = modeForm(page);
    const save = form.getByRole("button", { name: "Save Sign-in Mode" });

    // Saving the mode in force (Passwords required) asks nothing: no confirm step on the form.
    await expect(save).toBeVisible();
    await expect(step(page)).toHaveCount(0);

    // Demo mode chosen: the confirm step takes the button over.
    await form.getByLabel(/Demo mode/).first().check();
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "ready");
    await save.click();
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "confirming");
    const question = form.getByRole("group", { name: QUESTION });
    await expect(question).toBeVisible();
    await expect(question).toContainText("sign in with one click as any active login, the administrator included");
    await expect(question.getByRole("button", { name: "Confirm", exact: true })).toBeVisible();
    // Back takes the focus, the safe choice; the first button is gone while it asks.
    await expect(question.getByRole("button", { name: "Back", exact: true })).toBeFocused();
    await expect(save).toHaveCount(0);

    await question.getByRole("button", { name: "Back", exact: true }).click();
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "ready");
    await expect(save).toBeFocused();

    // Escape inside the question is Back too.
    await save.click();
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "confirming");
    await page.keyboard.press("Escape");
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "ready");

    // Back to Passwords required: the confirm step steps aside again.
    await form.getByLabel(/Passwords required/).check();
    await expect(step(page)).toHaveCount(0);

    // Nothing was sent: still passwords required.
    await page.reload();
    await pageShown(page);
    await expect(page.getByText("Currently:")).toContainText("Passwords required");

    // Confirm switches demo mode on.
    await modeForm(page).getByLabel(/Demo mode/).first().check();
    await expect(step(page)).toHaveAttribute("data-confirm-submit", "ready");
    await modeForm(page).getByRole("button", { name: "Save Sign-in Mode" }).click();
    await modeForm(page).getByRole("group", { name: QUESTION }).getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.getByText("Demo mode is on")).toBeVisible();
    await expect(page.getByText("Currently:")).toContainText("Demo mode");
  } finally {
    // Demo mode on again, whatever happened above.
    await page.goto("/masters/security");
    if (new URL(page.url()).pathname === "/login") {
      await signInWithPassword(page, "admin", adminPassword);
      await page.waitForURL(/\/dashboard/);
      await page.goto("/masters/security");
    }
    await pageShown(page);
    if ((await page.getByText("Currently:").innerText()).includes("Passwords required")) {
      await saveSignInMode(page, "Demo mode");
      await expect(page.getByText("Demo mode is on")).toBeVisible();
    }
  }
});
