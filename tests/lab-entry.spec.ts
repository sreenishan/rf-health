import { expect, test, type Locator, type Page } from "@playwright/test";
import { panel, rx } from "./support/ui";
import { releaseReport } from "./support/lab-release";
import {
  RUN,
  bookWalkIn,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";

/**
 * Lab result entry without defaults (P0-1: HMIS-001, HMIS-125), in the browser.
 *
 * Owner rule: nothing clinical is ever pre-filled or inferred. So:
 *
 *  1. Every choice analyte on Blood Grouping, Dengue NS1, Widal, Blood Culture
 *     and Urine Routine opens on the empty "Select…" placeholder, and every
 *     numeric field opens blank.
 *  2. An untouched Blood Grouping form cannot be saved (the browser stops it)
 *     and so cannot be released.
 *  3. Crafted submissions write nothing and say so: a form sent with the
 *     browser check switched off (no v_0 at all), a choice the list does not
 *     offer ("Z"), and "abc" in a numeric field (the input turned into text).
 *  4. A culture saved as "Growth seen" without its organism and sensitivity,
 *     or as "No growth" with an organism, writes nothing; a complete growth
 *     stores exactly what was entered.
 *  5. A completed form stores exactly what was chosen ("B", "Negative": the
 *     values that used to be defaulted were "A", "Positive"), and the released
 *     report prints those; a numeric value still saves and is flagged.
 *  6. The other result form, the radiology report, pre-selects no reporting
 *     radiologist either (the same pattern: a required select that used to
 *     open on the first consultant).
 *
 * The pure half (the server's check, every option of every choice analyte) is
 * tests/lab-entry-rules.spec.ts.
 *
 * Tests a panel only when the service master carries it (the shipped seed
 * carries all six). WRITES DATA (one patient, one OPD visit, up to six lab
 * orders, samples and three entered results, one released report, one imaging
 * order marked performed per run): reset the demo afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

/** The panels whose choice analytes used to open on a value. */
const CHOICE_PANELS = [
  "Blood Grouping & Rh Typing",
  "Dengue NS1 Antigen",
  "Widal Test",
  "Blood Culture & Sensitivity",
  "Urine Routine & Microscopy",
];
const GROUPING = "Blood Grouping & Rh Typing";
const CULTURE = "Blood Culture & Sensitivity";
const NUMERIC = "Random Blood Sugar (RBS)";

let patient: Registered | undefined;
/** Lab order id by test name, for the panels this run ordered and collected. */
const orders = new Map<string, string>();
/** The imaging study ordered for the radiology check, "" when the master has none. */
let study = "";
const STUDY_HISTORY = `Fever for five days, rule out consolidation (${RUN})`;

/** The lab tests on the consultation's Investigations pad, by name. */
async function labTestsOnPad(page: Page): Promise<string[]> {
  const select = panel(page, /^Investigations$/).getByRole("combobox", { name: "Investigation", exact: true });
  const texts = await select.locator('optgroup[label="Laboratory"] option').allTextContents();
  return texts.map((t) => t.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim());
}

/** The result-entry form of an order: the one form posting `labOrderId` with analyte fields. */
function entryForm(page: Page): Locator {
  return page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
}

async function openOrder(page: Page, testName: string) {
  const id = orders.get(testName);
  expect(id, `${testName} was ordered and collected`).toBeTruthy();
  await page.goto(`/lab/results/${id}`);
  await expect(page.getByRole("heading", { name: testName, exact: true })).toBeVisible();
}

test("a patient with the choice panels and a numeric test ordered and collected", async ({ page }) => {
  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Revathi Subramaniam ${RUN}`,
    age: "34",
    sex: "Female",
    phone: `93${RUN}`,
    address: "Door No. 7, Kamaraj Salai, Velachery, Chennai",
  });
  await page.goto(`/patients/${patient.id}/book-opd`);
  const department = (await page.locator('a[href*="/book-opd?department="]').first().getAttribute("aria-label")) ?? "";
  expect(department, "a bookable department").not.toBe("");
  await bookWalkIn(page, patient.id, department);

  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, department);
  const onPad = await labTestsOnPad(page);
  const wanted = [...CHOICE_PANELS, NUMERIC].filter((t) => onPad.includes(t));
  test.info().annotations.push({ type: "panels on the master", description: wanted.join("; ") });
  expect(wanted, "Blood Grouping on the service master").toContain(GROUPING);
  for (const name of wanted) {
    await orderInvestigation(page, "lab", new RegExp(`^${rx(name)}\\s*·`));
  }
  // One imaging study, for the radiology report form's check.
  const imagingOnPad = await panel(page, /^Investigations$/)
    .getByRole("combobox", { name: "Investigation", exact: true })
    .locator('optgroup[label^="Imaging"] option')
    .count();
  if (imagingOnPad > 0) study = await orderInvestigation(page, "imaging", null, STUDY_HISTORY);

  await signInAs(page, "lab");
  for (const name of wanted) {
    const row = panel(page, "Awaiting Collection")
      .getByRole("row")
      .filter({ hasText: patient.uhid })
      .filter({ hasText: name });
    await expect(row, `${name} awaits collection`).toHaveCount(1);
    await row.getByRole("button", { name: "Collect" }).click();
    await expect(page.getByText("Sample collected.").first()).toBeVisible();
    await expect(row).toHaveCount(0);
  }

  await page.goto("/lab/results");
  for (const name of wanted) {
    const row = panel(page, /Samples on the Bench/)
      .getByRole("row")
      .filter({ hasText: patient.uhid })
      .filter({ hasText: name });
    const href = (await row.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "";
    const id = href.match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
    expect(id, `${name} on the bench`).not.toBe("");
    orders.set(name, id);
  }
});

test("every choice analyte opens on an empty Select…, and every number opens blank", async ({ page }) => {
  await signInAs(page, "lab");
  const panels = CHOICE_PANELS.filter((t) => orders.has(t));
  expect(panels.length).toBeGreaterThan(0);
  for (const name of panels) {
    await openOrder(page, name);
    const form = entryForm(page);
    const selects = form.locator('select[name^="v_"]');
    const count = await selects.count();
    expect(count, `${name} has choice analytes`).toBeGreaterThan(0);
    for (let i = 0; i < count; i++) {
      const select = selects.nth(i);
      await expect(select, `${name}: choice ${i + 1} starts empty`).toHaveValue("");
      await expect(select.locator("option:checked")).toHaveText("Select…");
      await expect(select.locator("option:checked")).toBeDisabled();
    }
    const numbers = form.locator('input[type="number"][name^="v_"]');
    for (let i = 0; i < (await numbers.count()); i++) {
      await expect(numbers.nth(i), `${name}: number ${i + 1} starts blank`).toHaveValue("");
    }
  }
});

test("an untouched Blood Grouping form cannot be saved, and so cannot be released", async ({ page }) => {
  await signInAs(page, "lab");
  await openOrder(page, GROUPING);
  const url = page.url();
  const form = entryForm(page);
  await form.getByRole("button", { name: "Save Results" }).click();
  // The browser refuses the empty required choice: no request, no navigation.
  expect(await form.locator('select[name="v_0"]').evaluate((el) => (el as HTMLSelectElement).validity.valueMissing)).toBe(true);
  await expect(page.getByText(/^Results saved\./)).toHaveCount(0);
  await page.goto(url);
  await expect(entryForm(page), "still waiting for results").toBeVisible();
  await expect(page.getByRole("button", { name: "Release Report" })).toHaveCount(0);
});

test("crafted submissions write nothing: no v_0, an unlisted choice, a non-number", async ({ page }) => {
  await signInAs(page, "lab");

  // 1. The browser check switched off: the untouched placeholder posts no v_0.
  await openOrder(page, GROUPING);
  let form = entryForm(page);
  await form.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(
    page.getByText("Nothing was saved. Enter or choose a result for ABO Blood Group and Rh (D) Typing.")
  ).toBeVisible();
  await expect(entryForm(page), "no result stored").toBeVisible();
  await expect(page.getByRole("button", { name: "Release Report" })).toHaveCount(0);

  // 2. A value the list does not offer.
  await openOrder(page, GROUPING);
  form = entryForm(page);
  await form.locator('select[name="v_0"]').evaluate((el) => {
    const select = el as HTMLSelectElement;
    select.add(new Option("Z", "Z"));
    select.value = "Z";
  });
  await form.locator('select[name="v_1"]').selectOption("Positive");
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText('Nothing was saved. "Z" is not a listed result for ABO Blood Group.')).toBeVisible();
  await expect(entryForm(page), "no result stored").toBeVisible();
  await expect(page.getByRole("button", { name: "Release Report" })).toHaveCount(0);

  // 3. "abc" in a numeric field, the number input turned into text.
  test.skip(!orders.has(NUMERIC), `${NUMERIC} is not on the service master`);
  await openOrder(page, NUMERIC);
  form = entryForm(page);
  // After hydration, or React restores type="number" and the browser's own
  // check blocks the submit before the server is ever asked.
  await page.waitForLoadState("networkidle");
  await form.locator('input[name="v_0"]').evaluate((el) => {
    const input = el as HTMLInputElement;
    input.type = "text";
    input.value = "abc";
    input.form!.noValidate = true;
  });
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText('Nothing was saved. Blood Glucose, Random must be a number, and "abc" is not one.')).toBeVisible();
  await expect(entryForm(page), "no result stored").toBeVisible();
  await expect(page.getByRole("button", { name: "Release Report" })).toHaveCount(0);
});

test("a culture with growth is refused without its organism and sensitivity, and stored once complete", async ({ page }) => {
  test.skip(!orders.has(CULTURE), `${CULTURE} is not on the service master`);
  await signInAs(page, "lab");

  // 1. Growth seen, organism and sensitivity left blank (HMIS-125: 1 of 3, then locked).
  await openOrder(page, CULTURE);
  let form = entryForm(page);
  await form.locator('select[name="v_0"]').selectOption("Growth seen");
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(
    page.getByText(
      'Nothing was saved. Culture, Aerobic (48 hours) is "Growth seen", so enter Organism Isolated and Antibiotic Sensitivity.'
    )
  ).toBeVisible();
  await expect(entryForm(page), "no result stored").toBeVisible();
  await expect(page.getByRole("button", { name: "Release Report" })).toHaveCount(0);

  // 2. No growth, yet an organism typed: a contradiction, refused too.
  await openOrder(page, CULTURE);
  form = entryForm(page);
  await form.locator('select[name="v_0"]').selectOption("No growth");
  await form.locator('input[name="v_1"]').fill("Klebsiella pneumoniae");
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(
    page.getByText('Nothing was saved. Culture, Aerobic (48 hours) is "No growth", so leave Organism Isolated blank.')
  ).toBeVisible();
  await expect(entryForm(page), "no result stored").toBeVisible();

  // 3. Complete: stored exactly as entered.
  await openOrder(page, CULTURE);
  form = entryForm(page);
  await form.locator('select[name="v_0"]').selectOption("Growth seen");
  await form.locator('input[name="v_1"]').fill("Klebsiella pneumoniae");
  await form.locator('input[name="v_2"]').fill("Sensitive to Meropenem, Amikacin");
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();
  const results = panel(page, /^Results$/);
  await expect(results.getByRole("row").filter({ hasText: "Culture, Aerobic (48 hours)" })).toContainText("Growth seen");
  await expect(results.getByRole("row").filter({ hasText: "Organism Isolated" })).toContainText("Klebsiella pneumoniae");
  await expect(results.getByRole("row").filter({ hasText: "Antibiotic Sensitivity" })).toContainText(
    "Sensitive to Meropenem, Amikacin"
  );
});

test("a completed form stores exactly what was chosen, and the released report prints it", async ({ page }) => {
  await signInAs(page, "lab");
  await openOrder(page, GROUPING);
  const form = entryForm(page);
  await form.locator('select[name="v_0"]').selectOption("B");
  await form.locator('select[name="v_1"]').selectOption("Negative");
  await form.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();

  const results = panel(page, /^Results$/);
  await expect(results.getByRole("row").filter({ hasText: "ABO Blood Group" })).toContainText("B");
  await expect(results.getByRole("row").filter({ hasText: "ABO Blood Group" })).not.toContainText(/\bA\b/);
  await expect(results.getByRole("row").filter({ hasText: "Rh (D) Typing" })).toContainText("Negative");
  await expect(results.getByRole("row").filter({ hasText: "Rh (D) Typing" })).not.toContainText("Positive");

  // Release Report asks once, inline (D-43); Confirm releases.
  await releaseReport(page);
  await page.waitForURL(new RegExp(`/print/lab-report/${orders.get(GROUPING)}$`));
  const abo = page.getByRole("row").filter({ hasText: "ABO Blood Group" });
  await expect(abo).toContainText("B");
  await expect(abo).not.toContainText(/\bA\b/);
  await expect(page.getByRole("row").filter({ hasText: "Rh (D) Typing" })).toContainText("Negative");

  // A numeric value still saves as typed and is flagged against its range.
  test.skip(!orders.has(NUMERIC), `${NUMERIC} is not on the service master`);
  await openOrder(page, NUMERIC);
  const rbs = entryForm(page);
  await rbs.locator('input[name="v_0"]').fill("260");
  await rbs.getByRole("button", { name: "Save Results" }).click();
  await expect(page.getByText("Results saved. The report now awaits release by the laboratory.")).toBeVisible();
  const row = panel(page, /^Results$/).getByRole("row").filter({ hasText: "Blood Glucose, Random" });
  await expect(row).toContainText("260");
  await expect(row).not.toContainText("Normal");
});

test("the radiology report form pre-selects no reporting radiologist", async ({ page }) => {
  test.skip(!study, "no imaging study on the service master");
  await signInAs(page, "radiology");
  const toPerform = page.getByRole("row").filter({ hasText: STUDY_HISTORY });
  await expect(toPerform).toHaveCount(1);
  await toPerform.getByRole("button", { name: "Mark Performed" }).click();
  await expect(page.getByText("Study marked as performed.").first()).toBeVisible();

  const toReport = panel(page, /Awaiting Report/).getByRole("row").filter({ hasText: STUDY_HISTORY });
  await toReport.locator('a[href^="/radiology/report/"]').click();
  await page.waitForURL(/\/radiology\/report\/\d+$/);
  // A radiology login is never linked to a consultant, so it must choose.
  const signer = page.locator('select[name="reportedBy"]');
  await expect(signer).toHaveValue("");
  await expect(signer.locator("option:checked")).toHaveText("Select…");
  await expect(signer.locator("option:checked")).toBeDisabled();
});
