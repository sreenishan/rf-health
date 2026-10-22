import fs from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown } from "./support/ui";

/**
 * Wave 4 (inpatient flow), track 2: Admission Requests (/admissions) and
 * Admit Patient (/admissions/[encounterId]/admit) on the shared design system,
 * plus the owner-approved item that lives on those screens.
 *
 *  UI-B2-PREFILL  The admit form no longer arrives with "Planned" chosen as
 *                 the Admission Type: the select opens on a disabled "Choose…"
 *                 and stays required (docs/CONVENTIONS.md, Choices start
 *                 empty), so Confirm Admission sends nothing until a type is
 *                 chosen. Reserve Selected Bed stays formNoValidate, so a bed
 *                 can still be held before the type is known.
 *  Presentation   No page breadcrumb on Admit Patient (the header's is the one
 *                 Breadcrumb navigation; Admission Requests is its header
 *                 action); the worklist's figures are the shared figure card
 *                 (no beds Figure strip) and each request one identity cell
 *                 (PatientCell, UI-06); the picker keeps its hooks (the bedId
 *                 radio inside each tile's label, one section per ward,
 *                 [data-interactive]) and the form its button order; what the
 *                 admission knows is a rail list.
 *
 * The rules over the source run without a browser; the rest are page views
 * as the front desk. MAY WRITE DATA: when no request with an admit form is
 * waiting, one is made as the journey makes it (a walk-in signed off by the
 * doctor with admission advised), and when no bed can be chosen one bed in
 * Cleaning is turned round (Mark Clean & Ready), as housekeeping does. Nobody
 * is admitted and no bed is reserved: Confirm Admission is pressed only with
 * no type chosen, which the browser refuses.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

const ADMIT_PAGE = "src/app/(app)/admissions/[encounterId]/admit/page.tsx";

/** The admission types, in the order the select offers them. */
const ADMISSION_TYPES = ["Emergency", "Planned", "Referral", "Day Care"];

/** The admit form: the one form carrying the admission type. */
const admitForm = (page: Page): Locator =>
  page.locator("form").filter({ has: page.locator('select[name="admissionType"]') });

/** The beds this request can be admitted into (each tile is a label wrapping its radio). */
const freeTiles = (form: Locator): Locator => form.locator('label:has(input[name="bedId"])');

/**
 * As the front desk, an admit page that renders its form: the first waiting
 * request whose patient holds no other bed, or, when there is none, a new one
 * (a General Medicine walk-in signed off with admission advised). Returns its path.
 */
async function openAdmitForm(page: Page): Promise<string> {
  await signInAs(page, "front_desk");
  await page.goto("/admissions");
  await pageShown(page);
  const hrefs = await page
    .locator('a[href$="/admit"]')
    .evaluateAll((links) => links.map((a) => a.getAttribute("href") ?? ""));
  for (const href of hrefs.filter((h) => /^\/admissions\/\d+\/admit$/.test(h)).slice(0, 10)) {
    await page.goto(href);
    await pageShown(page);
    if ((await admitForm(page).count()) === 1) return href;
  }

  const patient = await registerPatient(page, {
    name: "Kalaivani Sundaram",
    age: "58",
    sex: "Female",
    phone: `71${RUN}`,
    address: "No. 9, Bharathi Street, Mylapore, Chennai 600004",
  });
  await bookWalkIn(page, patient.id, "General Medicine");
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, "General Medicine");
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous fluids.");
  await page.getByRole("button", { name: "Sign & Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);
  await signInAs(page, "front_desk");
  const href = `/admissions/${encounterId}/admit`;
  await page.goto(href);
  await pageShown(page);
  await expect(admitForm(page), "the new request's admit form").toHaveCount(1);
  return href;
}

/** At least one bed this request can take on its admit page, turning round a bed in Cleaning if none. */
async function ensureFreeTile(page: Page, href: string): Promise<void> {
  for (let i = 0; i < 10; i++) {
    if ((await freeTiles(admitForm(page)).count()) > 0) return;
    await page.goto("/beds");
    await pageShown(page);
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    expect(await cleaning.count(), "a vacant bed, or one in Cleaning to turn round").toBeGreaterThan(0);
    await page.goto((await cleaning.getAttribute("href")) ?? "");
    await pageShown(page);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.").first()).toBeVisible();
    await page.goto(href);
    await pageShown(page);
  }
  throw new Error("No bed this request can take");
}

/* ── UI-B2-PREFILL ───────────────────────────────────────────────────────── */

test.describe("UI-B2-PREFILL: the admission type starts empty", () => {
  test("the source chooses no type in advance: an empty, disabled first choice on a required select", () => {
    const src = read(ADMIT_PAGE);
    const select = src.match(/<Select[^>]*name="admissionType"[^>]*>/)?.[0] ?? "";
    expect(select, "the admission type select").not.toBe("");
    expect(select).toContain('defaultValue=""');
    expect(select).toMatch(/\brequired\b/);
    expect(src, "Planned is no longer the default").not.toContain('defaultValue="Planned"');
    expect(src).toMatch(/<option value="" disabled>\s*Choose…\s*<\/option>\s*\{ADMISSION_TYPES\.map/);
    // A bed can still be held before the type is known.
    expect(src).toMatch(/formAction=\{reserveBed\} formNoValidate/);
  });

  test("in the browser: Admission Type opens on Choose…, and Confirm Admission with none chosen sends nothing", async ({
    page,
  }) => {
    const href = await openAdmitForm(page);
    await ensureFreeTile(page, href);
    const form = admitForm(page);

    const type = form.locator('select[name="admissionType"]');
    await expect(type, "nothing is chosen for the clerk").toHaveValue("");
    await expect(type).toHaveAttribute("required", "");
    const prompt = type.locator("option").first();
    await expect(prompt).toHaveText("Choose…");
    await expect(prompt).toBeDisabled();
    // Every type is still offered, in the same order.
    await expect(type.locator("option:not([disabled])")).toHaveText(ADMISSION_TYPES);
    // The label names the select.
    await expect(form.getByRole("combobox", { name: "Admission Type" })).toHaveCount(1);

    // Everything else filled as the desk fills it; the advance and Admitted On keep their defaults.
    const tile = freeTiles(form).first();
    await tile.click();
    await expect(tile.locator('input[name="bedId"]')).toBeChecked();
    await form.locator('input[name="attendantName"]').fill("Murali Krishnan");
    await form.locator('input[name="attendantPhone"]').fill("9840012345");
    const missing = () =>
      form.evaluate((f) =>
        [...(f as HTMLFormElement).elements]
          .filter((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid)
          .map((el) => el.getAttribute("name"))
      );
    expect(await missing(), "the admission type is the one thing left to choose").toEqual(["admissionType"]);

    // Pressed with no type: the browser refuses it, nothing is posted and the page stays.
    const posts: string[] = [];
    const seen = (r: { method(): string; url(): string }) => {
      if (r.method() === "POST") posts.push(r.url());
    };
    page.on("request", seen);
    try {
      await form.getByRole("button", { name: "Confirm Admission" }).click();
      await page.waitForTimeout(1_000);
    } finally {
      page.off("request", seen);
    }
    expect(posts, "Confirm Admission with no type sent nothing").toEqual([]);
    expect(new URL(page.url()).pathname).toBe(href);
    expect(await type.evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);

    // Once a type is chosen the form is complete (not sent: nobody is admitted here).
    await type.selectOption("Emergency");
    expect(await missing()).toEqual([]);

    // From the server: still awaiting admission.
    await page.goto(href);
    await pageShown(page);
    await expect(admitForm(page).getByRole("button", { name: "Confirm Admission" })).toBeVisible();
  });
});
