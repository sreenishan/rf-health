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
 *  The redesign   What the new look must keep: the quick filter is the shared
 *                 SegmentedNav (md) under the same name and links; the register
 *                 summary shows the whole register's counts (none while
 *                 searching); one PatientCell per row, the name still the row's
 *                 first link to the record; no page breadcrumb on Register and
 *                 Edit Patient (the header's is the one trail); the expected
 *                 UHID under "Expected next number" (D-47 A); nothing wider
 *                 than a 390px window.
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

/* ── The redesign: shared blocks, hooks kept, no page breadcrumb ─────────── */

test.describe("the redesign keeps every hook and uses the shared set", () => {
  test("the source: the quick filter is the shared SegmentedNav (md), and no page draws its own breadcrumb", () => {
    const register = read("src/app/(app)/patients/page.tsx");
    expect(register).toContain('import { SegmentedNav } from "@/components/ui/segmented-nav";');
    expect(register).toMatch(/<SegmentedNav\s+label="Filter patients"\s+size="md"/);
    // The hand-rolled toggle (WAVE-PLAN section 12) is gone.
    expect(register).not.toContain('aria-current={on ? "true" : undefined}');
    expect(register).toContain("<PatientCell");
    for (const file of [REGISTER, "src/app/(app)/patients/[id]/edit/page.tsx"]) {
      expect(read(file), `${file} passes no page breadcrumb`).not.toMatch(/breadcrumb=\{/);
    }
    // D-47 A: the expected number stays, under the same words.
    expect(read(REGISTER)).toContain('label="Expected next number"');
  });

  test("/patients: the filter, the summary and one identity cell per row", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    await expect(page.getByRole("heading", { level: 1, name: "Patients" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i }), "the header's breadcrumb only").toHaveCount(1);

    // The quick filter: four plain links, the current one marked as a page.
    const filters = page.getByRole("navigation", { name: "Filter patients" });
    await expect(filters.getByRole("link")).toHaveText(["All", "Recent", "Active", "With Visits"]);
    await expect(filters.locator('a[aria-current="page"]')).toHaveText("All");
    expect(await filters.getByRole("link", { name: "All", exact: true }).getAttribute("href")).toBe("/patients");
    expect(await filters.getByRole("link", { name: "Recent", exact: true }).getAttribute("href")).toBe("/patients?filter=recent");
    expect(await filters.getByRole("link", { name: "With Visits", exact: true }).getAttribute("href")).toBe("/patients?filter=visits");

    // The summary: one figure per filter, the whole register's count under All.
    const summary = page.getByRole("region", { name: "Register summary" });
    await expect(summary.locator(".microlabel")).toHaveText(["All", "Recent", "Active", "With Visits"]);
    const line = (await page.getByText(/^[\d,]+ patients registered$/).innerText()).trim();
    const total = Number(line.match(/^([\d,]+)/)![1].replace(/,/g, ""));
    await expect(summary.locator("li").first()).toContainText(total.toLocaleString("en-IN"));

    // The search box keeps its role and name.
    await expect(page.getByRole("searchbox", { name: "Search the patient register" })).toBeVisible();

    // One identity cell per row: the name is the row's first link, to the record;
    // UHID on the row; the quick view beside the name; no separate Age / Sex column.
    const rows = page.locator("#main-content tbody tr");
    test.skip((await rows.count()) === 0, "no patient in the current demo data");
    const row = rows.first();
    await expect(row.locator("[data-patient-cell]")).toHaveCount(1);
    await expect(row.locator("a").first()).toHaveAttribute("href", /^\/patients\/\d+$/);
    await expect(row).toContainText(/RFH\/\d{4}\/\d{5}/);
    await expect(row.getByRole("button", { name: /^Quick view: / })).toBeVisible();
    await expect(page.locator("#main-content thead th").filter({ hasText: "Age / Sex" })).toHaveCount(0);
    await expect(page.locator("#main-content thead th").first()).toHaveText(/^Patient/);
  });

  test("/patients: a chosen filter is the current link; a search sets the summary aside", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients?filter=recent");
    await pageShown(page);
    await expect(page.getByRole("navigation", { name: "Filter patients" }).locator('a[aria-current="page"]')).toHaveText("Recent");
    await expect(page.getByRole("region", { name: "Register summary" }), "the whole register's counts, with a filter").toHaveCount(1);

    await page.goto(`/patients?q=${encodeURIComponent("RFH/")}`);
    await pageShown(page);
    await expect(page.getByRole("searchbox", { name: "Search the patient register" })).toHaveValue("RFH/");
    await expect(page.getByRole("region", { name: "Register summary" }), "counts of matches are not the register's").toHaveCount(0);
    await expect(page.getByText(/ of [\d,]+ patients matching/)).toBeVisible();
  });

  test("Register Patient: no page breadcrumb; the UHID Allocation panel still shows the expected number (D-47 A)", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients/new");
    await expect(page.getByRole("heading", { level: 1, name: "Register Patient" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    // No page breadcrumb: the one link back to Patients is the page header's Back to Patients button.
    const back = page.locator('#main-content a[href="/patients"]');
    await expect(back).toHaveCount(1);
    await expect(back).toHaveText("Back to Patients");
    const allocation = page.locator("section").filter({ has: page.getByRole("heading", { name: /^UHID Allocation$/ }) }).first();
    await expect(allocation.locator(".microlabel")).toHaveText("Expected next number");
    await expect(allocation.getByText(/^RFH\/\d{4}\/\d{5,}$/)).toBeVisible();
    // The labels the journeys fill by stay tied to their controls.
    for (const label of [/^Full Name/, /^Age/, /^Sex/, /^Mobile Number/, /^Address/, /^Blood Group/, /^Known Allergies/]) {
      await expect(page.locator("form").getByLabel(label).first()).toBeVisible();
    }
  });

  test("Edit Patient: no page breadcrumb; Cancel goes back to the record", async ({ page }) => {
    await signInAs(page, "front_desk");
    await page.goto("/patients");
    await pageShown(page);
    const links = page.locator('#main-content tbody a[href^="/patients/"]');
    test.skip((await links.count()) === 0, "no patient in the current demo data");
    const href = await links.first().getAttribute("href");
    expect(href).toMatch(/^\/patients\/\d+$/);
    await page.goto(`${href}/edit`);
    await expect(page.getByRole("heading", { level: 1, name: "Edit Patient Details" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: /breadcrumb/i })).toHaveCount(1);
    await expect(page.locator('#main-content a[href="/patients"]')).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Cancel", exact: true })).toHaveAttribute("href", href!);
  });

  test("at 390px the register, the registration and its duplicate warning fit the window", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, "front_desk");
    for (const path of ["/patients", "/patients/new", "/patients/new?duplicate=1"]) {
      await page.goto(path);
      await pageShown(page);
      const { sw, cw } = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        cw: document.documentElement.clientWidth,
      }));
      expect(sw, `${path}: no page-level horizontal scroll`).toBeLessThanOrEqual(cw + 1);
    }
  });
});
