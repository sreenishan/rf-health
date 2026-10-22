import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";
import { pageShown } from "./support/ui";

/**
 * Wave 2 (front desk), track 1: the patient register (/patients), Register
 * Patient (/patients/new) and Edit Patient (/patients/[id]/edit) on the shared
 * design system, plus the owner-approved items that live on those screens.
 *
 *  UI-B2-PREFILL  Register Patient's Known Allergies box shows a prompt, not an
 *                 example allergy ("e.g. Penicillin, Sulpha drugs" read as an
 *                 allergy already recorded): docs/CONVENTIONS.md, Placeholders.
 *  D-50 (UI-49)   Buttons in Title Case: "Clear Filters" (the register said
 *                 "Clear filters" in its toolbar and "Clear Filters" in its
 *                 empty state), "Register as a New Patient", "No Known
 *                 Allergies" (what that button writes is unchanged: "No known
 *                 allergies"). And one Clear Filters at a time: when nothing
 *                 matches, the empty state carries it, not the toolbar too.
 *
 * The rules over the source run without a browser; the rest are page views.
 * READ ONLY: sign-ins and page views (no patient is registered or changed).
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const REGISTER = "src/app/(app)/patients/new/page.tsx";

/** Register Patient's prompt in the empty Known Allergies box (UI-B2-PREFILL). */
const ALLERGY_PROMPT = "The allergies the patient reports";

/* ── UI-B2-PREFILL ───────────────────────────────────────────────────────── */

test.describe("UI-B2-PREFILL: the registration allergy example", () => {
  test("the source passes a prompt with no example allergy, and the input keeps the italic prompt style", () => {
    const page = read(REGISTER);
    expect(page).toContain(`placeholder="${ALLERGY_PROMPT}"`);
    expect(page, "no example allergy on Register Patient").not.toMatch(/Penicillin|Sulpha/i);
    // A prompt says what to type; it names no substance, dose or reading.
    expect(ALLERGY_PROMPT).not.toMatch(/e\.g\.|\d|penicillin|sulpha|nkda/i);
    const input = read("src/components/allergy-input.tsx");
    expect(input).toMatch(/className=\{cn\(.*PROMPT_PLACEHOLDER\)\}/);
  });

  test("in the browser: the box starts empty and shows the prompt in italics", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients/new");
    const field = page.locator('form:has(input[name="consent"]) input[name="allergies"]');
    await expect(field, "nothing is filled in for the clerk").toHaveValue("");
    await expect(field).toHaveAttribute("placeholder", ALLERGY_PROMPT);
    await expect(field).toHaveClass(/(^|\s)placeholder:italic(\s|$)/);
    // The hint and the fill button are unchanged (UI-01).
    await expect(page.getByText("Type NKDA if the patient has none. Leave blank only if not asked.", { exact: true })).toBeVisible();
  });
});

/* ── D-50 (UI-49): Title Case buttons, one Clear Filters ─────────────────── */

test.describe("D-50: the wording fixes on the register and the registration", () => {
  test("the source: Title Case labels, and the phrase the fill button writes is unchanged", () => {
    const register = read("src/app/(app)/patients/page.tsx");
    expect(register).toContain("Clear Filters");
    expect(register).not.toContain("Clear filters");
    const registration = read(REGISTER);
    expect(registration).toContain("Register as a New Patient");
    expect(registration).not.toContain("Register as a new patient");
    const input = read("src/components/allergy-input.tsx");
    expect(input).toMatch(/>\s*No Known Allergies\s*<\/Button>/);
    // The value written stays a none-phrase the allergy rules read (src/lib/allergy.ts).
    expect(input).toContain('export const NO_KNOWN_ALLERGIES = "No known allergies";');
  });

  test("Register Patient: the duplicate warning's confirm and the fill button read in Title Case", async ({ page }) => {
    await signInAs(page, "front_desk");
    // Patient 1 is seeded: the duplicate warning shows (as in tests/submit-button.spec.ts). Nothing is sent.
    await page.goto("/patients/new?duplicate=1");
    await expect(page.getByRole("alert").filter({ hasText: "may already be registered" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Register as a New Patient", exact: true })).toBeVisible();
    const fill = page.getByRole("button", { name: "No Known Allergies", exact: true });
    await expect(fill).toBeVisible();
    await fill.click();
    await expect(page.locator('form:has(input[name="consent"]) input[name="allergies"]')).toHaveValue("No known allergies");
  });

  test("/patients: one Clear Filters, in Title Case; in the empty state when nothing matches", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto(`/patients?q=${encodeURIComponent("Zzqx Nobody")}`);
    await pageShown(page);
    await expect(page.getByRole("heading", { name: "No patients found" })).toBeVisible();
    const clear = page.getByRole("link", { name: "Clear Filters", exact: true });
    await expect(clear, "the empty state's, not the toolbar's too").toHaveCount(1);
    await expect(clear).toHaveAttribute("href", "/patients");
    await expect(page.getByText("Clear filters", { exact: true })).toHaveCount(0);

    // A filter with rows: the toolbar carries it.
    await page.goto("/patients?filter=visits");
    await pageShown(page);
    test.skip((await page.locator("#main-content tbody tr").count()) === 0, "no patient with a visit in the current demo data");
    await expect(clear).toHaveCount(1);
    await expect(clear).toHaveAttribute("href", "/patients");
  });
});
