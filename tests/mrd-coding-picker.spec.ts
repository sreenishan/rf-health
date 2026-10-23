import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  MAX_CARRIED,
  NO_SELECTION,
  carriedSelection,
  choiceList,
  knownSelection,
  normaliseSelection,
  selectionIds,
  trayItems,
} from "../src/app/(app)/mrd/_lib/coding-selection";
import { Project, oneLineFields, scanFiles } from "./support/form-scan";
import { RUN, bookWalkIn, noteForm, openConsultation, registerPatient, signInAs, type NewPatient } from "./support/journey";
import { fillRemainingRequired, pageShown, panel, rx } from "./support/ui";

/**
 * UI-20 (approved, "ready with no decision"): the ICD-10 coding picker on
 * /mrd/[encounterId].
 *
 *  - The ticks travel with each new search: the search form carries them as
 *    hidden `primary` / `secondary` fields, and the next page draws them
 *    ticked, the chosen codes the new search did not find at the top of the
 *    list. Codes from two searches can be combined before the one save.
 *  - A live "Selected" tray above the button lists each primary and secondary
 *    in full, each with Remove (which unticks it in the list).
 *  - The button says the save is final: "Save coding (final)".
 *  - Presentation: what the encounter is coded from comes first, above the
 *    search; no chapter column (the chapter is grey text under the title,
 *    which wraps); each choice is a label at least 36px tall (44px on touch).
 *
 * Unchanged and checked here: the coding form posts codeEncounter with the
 * same fields (`encounterId`, `primaryCodeId` required, `secondaryCodeIds`)
 * and the same aria-labels, has no one-line field (so it stays out of the
 * NoImplicitSubmit lists) and one submit button.
 *
 * The pure and source checks need no server. The browser check WRITES DATA
 * (run on a disposable copy): one patient, one General Medicine visit with a
 * signed note, its final bill, and the visit's ICD-10 codes.
 */

const REPO = path.resolve(__dirname, "..");
const CODING = "src/app/(app)/mrd/[encounterId]/page.tsx";
const PICKER = "src/app/(app)/mrd/_lib/coding-picker.tsx";
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");
const EM_DASH = "—";

/* ── The choices a search carries (pure) ──────────────────────────────────── */

test.describe("UI-20: the choices a search carries", () => {
  test("the address's ids come back as the save reads them: one primary, each secondary once, never the primary again", () => {
    expect(carriedSelection({})).toEqual(NO_SELECTION);
    expect(carriedSelection({ primary: "12", secondary: "40" })).toEqual({ primary: 12, secondaries: [40] });
    expect(carriedSelection({ primary: ["12", "13"], secondary: ["40", "12", "41", "40"] })).toEqual({
      primary: 12,
      secondaries: [40, 41],
    });
    // Anything that is not an id drops out (no database question for it).
    expect(carriedSelection({ primary: "x", secondary: ["0", "-3", "4.5", "99999999999", " 7 "] })).toEqual({
      primary: null,
      secondaries: [7],
    });
    // At most MAX_CARRIED secondaries come back.
    const many = Array.from({ length: MAX_CARRIED + 5 }, (_, i) => String(i + 1));
    expect(carriedSelection({ secondary: many }).secondaries).toHaveLength(MAX_CARRIED);
  });

  test("a code ticked as both primary and secondary is the primary only, as actions/mrd.ts saves it", () => {
    expect(normaliseSelection(5, [5, 6, 6, 7])).toEqual({ primary: 5, secondaries: [6, 7] });
    expect(normaliseSelection(null, [6, 6])).toEqual({ primary: null, secondaries: [6] });
    expect(selectionIds({ primary: 5, secondaries: [6, 7] })).toEqual([5, 6, 7]);
    expect(selectionIds({ primary: null, secondaries: [6] })).toEqual([6]);
  });

  test("an id the master no longer holds drops out", () => {
    expect(knownSelection({ primary: 5, secondaries: [6, 7] }, [6])).toEqual({ primary: null, secondaries: [6] });
    expect(knownSelection({ primary: 5, secondaries: [6, 7] }, [5, 7])).toEqual({ primary: 5, secondaries: [7] });
  });

  test("the list: the chosen codes this search did not find first, in the order chosen, then the results", () => {
    const code = (id: number) => ({ id, code: `C${id}` });
    const results = [code(1), code(2), code(3)];
    const chosen = [code(9), code(2), code(8)];
    expect(choiceList(results, chosen, { primary: 8, secondaries: [2, 9] }).map((c) => c.id)).toEqual([8, 9, 1, 2, 3]);
    // Nothing chosen, or everything chosen already found: the results as the search gave them.
    expect(choiceList(results, [], NO_SELECTION).map((c) => c.id)).toEqual([1, 2, 3]);
    expect(choiceList(results, [code(2)], { primary: 2, secondaries: [] }).map((c) => c.id)).toEqual([1, 2, 3]);
    // A search that found nothing still lists what was chosen.
    expect(choiceList([], chosen, { primary: 9, secondaries: [8] }).map((c) => c.id)).toEqual([9, 8]);
  });

  test("the tray: the primary first, then each secondary in the order chosen", () => {
    const codes = [5, 6, 7].map((id) => ({ id, code: `C${id}` }));
    expect(trayItems({ primary: 7, secondaries: [6, 5] }, codes).map((t) => [t.type, t.code.id])).toEqual([
      ["primary", 7],
      ["secondary", 6],
      ["secondary", 5],
    ]);
    expect(trayItems(NO_SELECTION, codes)).toEqual([]);
  });
});

/* ── The screen's forms and markup (no server) ────────────────────────────── */

test.describe("UI-20 in the source: the same coding form, the search carries the ticks", () => {
  const forms = scanFiles(new Project(REPO), [path.join(REPO, CODING)]);

  test("the coding form: codeEncounter, no one-line field, one submit button that says the save is final", () => {
    const coding = forms.filter((f) => f.actions.includes("codeEncounter"));
    expect(coding).toHaveLength(1);
    expect(coding[0].get).toBe(false);
    expect(oneLineFields(coding[0]), "no one-line field: Enter has nothing to submit from (NoImplicitSubmit lists unchanged)").toEqual([]);
    // Remove (in the tray) is type="button": the one submit control is Save.
    expect(coding[0].controls.filter((c) => c.kind === "submit").map((c) => (c.kind === "submit" ? c.label : ""))).toEqual([
      "Save coding (final)",
    ]);
    expect(coding[0].controls.some((c) => c.kind === "guard")).toBe(false);
  });

  test("the search form: a GET form with the search box, the carried ticks and Search", () => {
    const search = forms.filter((f) => f.get);
    expect(search).toHaveLength(1);
    expect(oneLineFields(search[0]).map((o) => o.label)).toEqual(["Input q"]);
    expect(search[0].controls.filter((c) => c.kind === "submit").map((c) => (c.kind === "submit" ? c.label : ""))).toEqual(["Search"]);
    const page = read(CODING);
    expect(page).toContain("<CarrySelection formId={CODING_FORM}");
    const picker = read(PICKER);
    expect(picker).toMatch(/type="hidden" name=\{CARRY_PARAM\.primary\}/);
    expect(picker).toMatch(/type="hidden" name=\{CARRY_PARAM\.secondary\}/);
  });

  test("the fields the save reads and the choices' names are unchanged", () => {
    const page = read(CODING);
    expect(page).toContain('<input type="hidden" name="encounterId" value={ctx.encounter.id} />');
    expect(page).toMatch(/type="radio"\s+name="primaryCodeId"\s+value=\{c\.id\}\s+required/);
    expect(page).toMatch(/type="checkbox"\s+name="secondaryCodeIds"\s+value=\{c\.id\}/);
    expect(page).toContain("aria-label={`Primary: ${c.code} ${c.title}`}");
    expect(page).toContain("aria-label={`Secondary: ${c.code} ${c.title}`}");
    expect(page).toContain('aria-label="Search the ICD-10 master by code or title"');
  });

  test("presentation: the source above the search, no chapter column, titles wrap, full-height choices", () => {
    const page = read(CODING);
    const coding = page.indexOf('<Panel title="Search the ICD-10 Master">');
    expect(coding).toBeGreaterThan(0);
    expect(page.lastIndexOf("{source}", coding), "What This Is Coded From is drawn above the search").toBeGreaterThan(0);
    expect(page, "no chapter column").not.toMatch(/uppercase tracking-wide">\s*\{c\.chapter\}/);
    expect(page, "no title cut short").not.toMatch(/truncate[^"]*">\{c\.title\}/);
    expect(page).toContain("<IcdCodeLine code={c.code} title={c.title} chapter={c.chapter}");
    expect(page).toMatch(/const CHOICE =\s*"[^"]*min-h-\[36px\][^"]*pointer-coarse:min-h-\[44px\]/);
    const picker = read(PICKER);
    expect(picker).toMatch(/type="button"[\s\S]*Remove/);
    for (const file of [CODING, PICKER]) expect(read(file), `${file}: no em dash`).not.toContain(EM_DASH);
  });
});

/* ── Coding with two searches (browser, writes data) ──────────────────────── */

const DEPARTMENT = "General Medicine";
const PATIENT: NewPatient = {
  name: "Meenakshi Sundaram",
  age: "58",
  sex: "Female",
  phone: `77${RUN}`,
  address: "No. 14, Gandhi Road, T. Nagar, Chennai 600017",
};

/**
 * A new patient's General Medicine walk-in, consulted, signed and billed, so it
 * is on the coding worklist. Returns the encounter id.
 */
async function billedVisit(page: Page): Promise<string> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, PATIENT);
  await bookWalkIn(page, patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const form = noteForm(page);
  await form.locator('[name="f_chief_complaint"]').fill("Excess thirst and frequent urination for a month; headaches.");
  await form.locator('[name="f_provisional_diagnosis"]').fill("Type 2 diabetes mellitus with hyperglycaemia; essential hypertension.");
  await fillRemainingRequired(form, "Excess thirst and frequent urination for a month; headaches.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  await signInAs(page, "billing");
  await page.goto(`/billing/${encounterId}`);
  await pageShown(page);
  await panel(page, "Unbilled Items").getByRole("button", { name: /^Post All/ }).click();
  const generate = page.getByRole("button", { name: "Generate Final Bill" }).first();
  await expect(generate, "everything posted: the final bill is offered").toBeVisible();

  // Since D-43 (Wave 6 T2) the press asks once, inline, and Confirm prints the bill; before that (or before the
  // page's script runs) the press prints it at once. Either way the bill is printed.
  const printed = new RegExp(`/print/bill/${encounterId}$`);
  const confirm = page.locator("form[data-final-bill-form]").getByRole("button", { name: "Confirm", exact: true });
  await generate.click();
  const next = await Promise.race([
    page.waitForURL(printed).then(() => "printed", () => "none"),
    confirm.waitFor({ state: "visible" }).then(() => "asked", () => "none"),
  ]);
  if (next === "asked") await confirm.click();
  await page.waitForURL(printed);
  return encounterId;
}

/** The code an input's aria-label names: "Primary: E11.65 Type 2 ..." gives "E11.65". */
const codeIn = (label: string | null) => (label ?? "").split(" ")[1] ?? "";

test("UI-20: codes from two searches are combined, Remove takes one out, and Save coding (final) codes both", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  const encounterId = await billedVisit(page);

  await signInAs(page, "mrd");
  await page.goto(`/mrd/${encounterId}`);
  await pageShown(page);

  // What it is coded from comes first, above the search.
  const sections = await page.getByRole("heading", { level: 2 }).allTextContents();
  const source = sections.indexOf("What This Is Coded From");
  expect(source, "the signed note's text is shown").toBeGreaterThanOrEqual(0);
  expect(source).toBeLessThan(sections.indexOf("Search the ICD-10 Master"));

  const tray = page.locator("[data-coding-selection]");
  const chosen = tray.locator("[data-selected-code]");
  const box = page.getByRole("textbox", { name: "Search the ICD-10 master by code or title" });
  const carry = page.locator('form[method="get"]');

  async function searchFor(term: string) {
    await box.fill(term);
    await box.press("Enter");
    await page.waitForURL((u) => u.searchParams.get("q") === term);
    await pageShown(page);
    // The tray follows the form once the page's script runs.
    await expect(tray).toHaveAttribute("data-coding-selection", "live");
  }

  // First search: a primary and a secondary from the E11 block.
  await searchFor("E11");
  await expect(tray).toContainText("Nothing selected yet.");
  const primary = page.getByRole("radio", { name: /^Primary: E11/ }).first();
  const extra = page.getByRole("checkbox", { name: /^Secondary: E11/ }).nth(1);
  const primaryCode = codeIn(await primary.getAttribute("aria-label"));
  const primaryTitle = ((await primary.getAttribute("aria-label")) ?? "").replace(`Primary: ${primaryCode} `, "");
  const primaryId = (await primary.getAttribute("value")) ?? "";
  const extraCode = codeIn(await extra.getAttribute("aria-label"));
  const extraId = (await extra.getAttribute("value")) ?? "";
  expect(extraCode).not.toBe(primaryCode);

  // Each choice is a label at least 36px tall.
  const height = await primary.locator("xpath=..").evaluate((label) => label.getBoundingClientRect().height);
  expect(height).toBeGreaterThanOrEqual(36);

  await primary.check();
  await extra.check();
  await expect(chosen).toHaveCount(2);
  await expect(chosen.nth(0)).toHaveAttribute("data-diagnosis-type", "primary");
  await expect(chosen.nth(0)).toHaveAttribute("data-selected-code", primaryCode);
  await expect(chosen.nth(0), "the title in full").toContainText(primaryTitle);
  await expect(chosen.nth(1)).toHaveAttribute("data-selected-code", extraCode);
  // The search form carries them.
  await expect(carry.locator('input[type="hidden"][name="primary"]')).toHaveValue(primaryId);
  await expect(carry.locator('input[type="hidden"][name="secondary"]')).toHaveValue(extraId);

  // Second search: the ticks come back, the chosen codes it did not find at the top.
  await searchFor("I10");
  const url = new URL(page.url());
  expect(url.searchParams.get("primary")).toBe(primaryId);
  expect(url.searchParams.getAll("secondary")).toEqual([extraId]);
  await expect(page.getByRole("radio", { name: new RegExp(`^Primary: ${rx(primaryCode)} `) })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: new RegExp(`^Secondary: ${rx(extraCode)} `) })).toBeChecked();
  const listed = await page.locator("[data-icd-choice]").evaluateAll((els) => els.map((e) => e.getAttribute("data-icd-choice")));
  expect(listed.slice(0, 2)).toEqual([primaryCode, extraCode]);
  await expect(chosen).toHaveCount(2);

  const i10 = page.getByRole("checkbox", { name: /^Secondary: I10 / });
  await expect(i10, "I10 in the master").toHaveCount(1);
  await i10.check();
  expect(await chosen.evaluateAll((els) => els.map((e) => e.getAttribute("data-selected-code")))).toEqual([
    primaryCode,
    extraCode,
    "I10",
  ]);

  // Remove takes a code out: unticked in the list, gone from the tray, focus on the tray.
  await tray.getByRole("button", { name: new RegExp(`^Remove ${rx(extraCode)} `) }).click();
  await expect(page.getByRole("checkbox", { name: new RegExp(`^Secondary: ${rx(extraCode)} `) })).not.toBeChecked();
  await expect(chosen).toHaveCount(2);
  await expect(tray).toBeFocused();
  await expect(carry.locator('input[type="hidden"][name="secondary"]')).toHaveCount(1);

  await page.getByRole("button", { name: "Save coding (final)" }).click();
  await page.waitForURL(/\/mrd$/);
  await expect(page.getByText("Encounter coded.")).toBeVisible();

  // Both codes, from the two searches, are on the coded case; the removed one is not.
  await page.goto(`/mrd/${encounterId}`);
  await pageShown(page);
  const assigned = panel(page, "Assigned Codes").locator("li");
  await expect(assigned).toHaveCount(2);
  await expect(assigned.nth(0)).toContainText("Primary");
  await expect(assigned.nth(0)).toContainText(primaryCode);
  await expect(assigned.nth(1)).toContainText("Secondary");
  await expect(assigned.nth(1)).toContainText("I10");
  await expect(panel(page, "Assigned Codes")).not.toContainText(extraCode);
  await expect(page.locator('input[name="primaryCodeId"]'), "coded once: no form").toHaveCount(0);
});
