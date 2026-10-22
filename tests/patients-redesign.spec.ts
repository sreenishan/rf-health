import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { signInAs } from "./support/journey";

/**
 * Wave 2 (front desk), track 1: the patient register (/patients), Register
 * Patient (/patients/new) and Edit Patient (/patients/[id]/edit) on the shared
 * design system, plus the owner-approved items that live on those screens.
 *
 *  UI-B2-PREFILL  Register Patient's Known Allergies box shows a prompt, not an
 *                 example allergy ("e.g. Penicillin, Sulpha drugs" read as an
 *                 allergy already recorded): docs/CONVENTIONS.md, Placeholders.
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
