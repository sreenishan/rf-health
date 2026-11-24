import { expect, test, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import {
  RUN,
  bookWalkIn,
  noteForm,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";
import { pageShown, panel, rx } from "./support/ui";
import { releaseReport } from "./support/lab-release";

/**
 * UI review Batch 1a, safety cues (presentation only), in the browser:
 *
 *  UI-01  Allergy status always shown: the red strip when an allergy is
 *         recorded, "Allergies: Nil known" for a none-phrase, an amber
 *         "Allergies not recorded" when blank (with Update for a role that may
 *         edit the patient), on the banner, the record and the prints. The
 *         registration hint and its "No known allergies" button, which never
 *         overwrites a recorded allergy on Edit Patient (unavailable there,
 *         still reachable by Tab, and it says why). The blood group chip
 *         (banner and Clinical Flags) is no longer red.
 *  UI-03  Empty vitals, radiology report and culture result boxes show no
 *         value-like placeholder: units and formats in labels and hints,
 *         prompts only (the allergy example is an italic prompt). The default
 *         Technique is tinted but keeps the control edge.
 *  UI-04  A critical lab value is set apart from a merely out-of-range one on
 *         Result Entry, Released Reports and the patient record.
 *  UI-07  On an unsigned note the second submit reads "Sign & Advise
 *         Admission", and the bar says both buttons sign the note.
 *  UI-10  On that note, an error toast sits clear of the sticky Sign bar on a
 *         desktop (1024) and a phone (390).
 *
 * WRITES DATA (four patients, two OPD visits, two lab orders entered and
 * released, one culture ordered and collected, one imaging study marked
 * performed): run on a disposable copy.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const RBS = "Random Blood Sugar (RBS)";
const ELECTROLYTES = "Serum Electrolytes (Na / K / Cl)";
const CULTURE = "Blood Culture & Sensitivity";

let blank: Registered;
let allergic: Registered;
let nil: Registered;
let blankVisit = "";
let nilVisit = "";
let rbsId = "";
let lytesId = "";

async function toast(page: Page, text: string | RegExp) {
  await expect(page.locator('[role="status"], [role="alert"]').filter({ hasText: text }).first()).toBeVisible();
}

/**
 * Register with allergy text typed in (the shared helper leaves the field
 * blank), and a blood group when one is given.
 */
async function registerWithAllergy(
  page: Page,
  name: string,
  phone: string,
  allergies: string,
  bloodGroup?: string
): Promise<Registered> {
  await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await form.locator('input[name="name"]').fill(name);
  await form.locator('input[name="age"]').fill("47");
  await form.locator('select[name="sex"]').selectOption({ label: "Female" });
  await form.locator('input[name="phone"]').fill(phone);
  await form.locator('textarea[name="address"]').fill("No. 9, Gandhi Road, Tambaram, Chennai 600045");
  // Required, and unique across patients: a fresh number per registration.
  const aadhaar = testAadhaar();
  await form.locator('input[name="aadhaar"]').fill(aadhaar);
  if (bloodGroup) await form.locator('select[name="bloodGroup"]').selectOption(bloodGroup);
  await form.locator('[name="allergies"]').fill(allergies);
  await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();
  await page.getByRole("button", { name: "Register Patient" }).click();
  await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
  if (page.url().includes("duplicate=")) {
    // The warning brings the form back without the Aadhaar number: type it again.
    await form.locator('input[name="aadhaar"]').fill(aadhaar);
    await page.getByRole("button", { name: "Register as a new patient" }).click();
    await page.waitForURL(/\/patients\/\d+$/);
  }
  const id = page.url().match(/\/patients\/(\d+)$/)?.[1] ?? "";
  expect(id).not.toBe("");
  const uhid = (await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
  return { id, uhid, name };
}

/* ── UI-01 ─────────────────────────────────────────────────────────────── */

test("UI-01: registration says what blank means, and the No known allergies button fills the field", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto("/patients/new");
  const form = page.locator('form:has(input[name="consent"])');
  await expect(form.getByText("Type NKDA if the patient has none. Leave blank only if not asked.", { exact: true })).toBeVisible();
  const field = form.locator('input[name="allergies"]');
  await expect(field, "nothing is filled in for the clerk").toHaveValue("");
  // The example in the empty box is set as a prompt (italic), never as text
  // that reads as recorded (UI-03).
  await expect(field).toHaveClass(/(^|\s)placeholder:italic(\s|$)/);
  await form.getByRole("button", { name: "No known allergies" }).click();
  await expect(field).toHaveValue("No known allergies");
});

test("UI-01: the banner and the record show all three allergy states; the blood group chip is not red", async ({ page }) => {
  await signInAs(page, "front_desk");
  blank = await registerPatient(page, {
    name: `Revathi Subramaniam ${RUN}`,
    age: "52",
    sex: "Female",
    phone: `81${RUN}`,
    address: "No. 14, Kamaraj Salai, Velachery, Chennai 600042",
  });
  // Blank: amber "Allergies not recorded", with Update for the front desk.
  const banner = page.locator("[data-patient-banner]");
  const notRecorded = banner.locator('[data-allergy-status="not-recorded"]');
  await expect(notRecorded).toBeVisible();
  await expect(notRecorded).toContainText("Allergies not recorded");
  await expect(notRecorded.getByRole("link", { name: "Update" })).toHaveAttribute("href", `/patients/${blank.id}/edit`);
  await expect(banner.locator("[data-allergy-banner]")).toHaveCount(0);
  // The record's Clinical Flags says the same, ahead of Registration.
  await expect(page.locator('[data-allergy="not-recorded"]')).toContainText("Allergies not recorded");
  const flagsFirst = await page.evaluate(() => {
    const titles = [...document.querySelectorAll("h2, h3")].map((h) => h.textContent?.trim());
    return titles.indexOf("Clinical Flags") < titles.indexOf("Registration");
  });
  expect(flagsFirst, "Clinical Flags comes before Registration").toBe(true);

  // A none-phrase: "Allergies: Nil known", quiet, no red strip.
  await registerWithAllergy(page, `Kalaiselvi Murugesan ${RUN}`, `82${RUN}`, "NKDA");
  const nilChip = page.locator('[data-patient-banner] [data-allergy-status="none-known"]');
  await expect(nilChip).toHaveText("Nil known");
  await expect(page.locator("[data-patient-banner] dl")).toContainText("Allergies");
  await expect(page.locator("[data-patient-banner] [data-allergy-banner]")).toHaveCount(0);
  await expect(page.locator('[data-patient-banner] [data-allergy-status="not-recorded"]')).toHaveCount(0);

  // Recorded: the red strip, unchanged. Registered with a blood group too.
  allergic = await registerWithAllergy(page, `Bhuvaneswari Rajan ${RUN}`, `83${RUN}`, "Penicillin", "B+");
  await expect(page.locator("[data-patient-banner] [data-allergy-banner]")).toContainText("Penicillin");
  await expect(page.locator("[data-patient-banner] [data-allergy-status]")).toHaveCount(0);

  // The blood group: a neutral chip on the banner and in the record's Clinical Flags.
  const bannerGroup = page.locator("[data-patient-banner] [data-blood-group]");
  const flagsGroup = panel(page, "Clinical Flags").locator("[data-blood-group]");
  await expect(bannerGroup).toHaveCount(1);
  await expect(flagsGroup).toHaveCount(1);
  for (const chip of [bannerGroup, flagsGroup]) {
    await expect(chip).toHaveText("B+");
    await expect(chip).not.toHaveClass(/critical/);
  }
});

test("UI-01: on Edit Patient, No known allergies never overwrites a recorded allergy", async ({ page }) => {
  await signInAs(page, "front_desk");
  await page.goto(`/patients/${allergic.id}/edit`);
  const field = page.locator('input[name="allergies"]');
  const fill = page.getByRole("button", { name: "No known allergies" });
  await expect(field).toHaveValue("Penicillin");
  await expect(fill).toBeDisabled();
  await expect(fill).toHaveAttribute("aria-disabled", "true");
  await expect(fill).toHaveAttribute("title", "Clear the field first");
  await expect(fill, "the reason is given to a screen reader too").toHaveAccessibleDescription("Clear the field first");
  // It stays in the Tab order, and pressing it from the keyboard changes nothing.
  await field.focus();
  await page.keyboard.press("Tab");
  await expect(fill).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(field, "the recorded allergy is left as it was").toHaveValue("Penicillin");
  await fill.click({ force: true });
  await expect(field, "the recorded allergy is left as it was").toHaveValue("Penicillin");
  // Cleared by hand, the button writes the phrase; over a none-phrase too.
  // (Nothing is saved: the form is left unsent.)
  await field.fill("");
  await expect(fill).toBeEnabled();
  await expect(fill).not.toHaveAttribute("aria-disabled", /.*/);
  await expect(fill).toHaveAccessibleDescription("");
  await field.fill("NKDA");
  await expect(fill).toBeEnabled();
  await fill.click();
  await expect(field).toHaveValue("No known allergies");
  await field.fill("Sulpha drugs");
  await expect(fill).toBeDisabled();
});

test("UI-01: a doctor sees the amber state without Update, and the prescription prints Not recorded", async ({ page }) => {
  await signInAs(page, "front_desk");
  await bookWalkIn(page, blank.id, DEPARTMENT);
  await signInAs(page, "doctor");
  blankVisit = await openConsultation(page, blank.uhid, DEPARTMENT);
  const chip = page.locator('[data-patient-banner] [data-allergy-status="not-recorded"]');
  await expect(chip).toContainText("Allergies not recorded");
  await expect(chip.getByRole("link")).toHaveCount(0);
  await page.goto(`/print/prescription/${blankVisit}`);
  await expect(page.locator('[data-allergy="not-recorded"]')).toHaveText(/Known allergies:\s*Not recorded/i);
});

/* ── UI-07 ─────────────────────────────────────────────────────────────── */

test("UI-07: on an unsigned note, Advise Admission says it signs, and the bar says both buttons sign", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${blankVisit}`);
  const form = page.locator('form:has(input[name="templateKey"])');
  await expect(form.getByRole("button", { name: "Sign & Advise Admission" })).toBeVisible();
  await expect(form.getByRole("button", { name: "Sign & Save Note" })).toBeVisible();
  await expect(form.getByText(/Both buttons sign the note\./)).toBeVisible();
  // Print Prescription stays in the page header only, not in the signing bar.
  await expect(form.getByRole("link", { name: "Print Prescription" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Print Prescription" })).toHaveCount(1);
});

test("UI-10: on the consultation, an error toast sits clear of the sticky Sign bar, on a desktop and a phone", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${blankVisit}`);
  await pageShown(page);
  // A real server refusal, which writes nothing: the order pad sent with no
  // investigation chosen (the browser's own required check lifted).
  const pad = panel(page, /^Investigations$/);
  await pad.getByRole("combobox", { name: "Investigation", exact: true }).evaluate((el) => el.removeAttribute("required"));
  await pad.getByRole("button", { name: "Add", exact: true }).click();
  const error = page.locator('[role="alert"][data-toast="error"]').filter({ hasText: "Choose an investigation from the list." });
  await expect(error).toBeVisible();
  const bar = noteForm(page).locator("[data-sticky-action-bar]");
  await expect(bar).toHaveCount(1);
  const barBottom = async () => {
    const b = await bar.boundingBox();
    return b ? Math.round(b.y + b.height) : -1;
  };
  for (const [width, height] of [
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height });
    // The note runs past the bottom of the screen, so its bar sticks there.
    await noteForm(page).evaluate((f) => window.scrollTo(0, f.getBoundingClientRect().top + window.scrollY - 140));
    await expect.poll(barBottom).toBe(height);
    const t = (await error.boundingBox())!;
    const b = (await bar.boundingBox())!;
    expect(t.x < b.x + b.width && b.x < t.x + t.width, `at ${width} the toast and the bar share columns`).toBe(true);
    expect(t.y + t.height, `at ${width} the toast ends above the Sign bar`).toBeLessThanOrEqual(b.y);
  }
  await error.getByRole("button", { name: "Dismiss notification" }).click();
  await expect(error).toHaveCount(0);
});

/* ── UI-03 ─────────────────────────────────────────────────────────────── */

test("UI-03: empty vitals boxes show no example reading; units and formats are in labels and hints", async ({ page }) => {
  await signInAs(page, "nurse");
  await page.goto(`/nurse/vitals/${blankVisit}`);
  const form = page.locator('form:has(input[name="bp"])');
  for (const name of ["bp", "pulse", "temp", "spo2", "weight"]) {
    const placeholder = (await form.locator(`input[name="${name}"]`).getAttribute("placeholder")) ?? "";
    expect(placeholder, `${name}: no value-like placeholder`).not.toMatch(/\d/);
  }
  await expect(form.getByText("systolic / diastolic", { exact: true })).toBeVisible();
  await expect(form.getByText("Optional", { exact: true })).toHaveCount(3);
  await expect(form.getByText(/Leave a box empty if it was not measured\./)).toBeVisible();
});

test("UI-03: the radiology report form shows prompts, not a written report, and flags the default technique", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${blankVisit}`);
  await orderInvestigation(page, "imaging", /^X-Ray Chest/, `Breathlessness on exertion ${RUN}`);
  await signInAs(page, "radiology");
  const row = page.getByRole("row").filter({ hasText: `Breathlessness on exertion ${RUN}` });
  const orderId = (await row.locator('input[name="orderId"]').getAttribute("value")) ?? "";
  expect(orderId).not.toBe("");
  await row.getByRole("button", { name: "Mark Performed" }).click();
  await toast(page, "Study marked as performed.");
  await page.goto(`/radiology/report/${orderId}`);

  const findings = (await page.locator("#findings").getAttribute("placeholder")) ?? "";
  expect(findings, "a structure prompt, not report sentences").toContain(" · ");
  expect(findings).not.toMatch(/\b(clear|normal|unremarkable|no)\b/i);
  await expect(page.locator("#impression")).toHaveAttribute("placeholder", "One-line conclusion the ward will act on");

  const technique = page.locator("#technique");
  await expect(technique).not.toHaveValue("");
  await expect(technique).toHaveAttribute("data-default", "unedited");
  await expect(page.locator("#technique-hint")).toContainText("Standard technique for this study");
  // Only the ground is tinted: the box keeps the same 3:1 control edge as
  // every other field, so it is as easy to find.
  const edge = (l: typeof technique) => l.evaluate((el) => getComputedStyle(el).borderTopColor);
  expect(await edge(technique), "the unedited Technique keeps the control edge").toBe(await edge(page.locator("#findings")));
  await technique.fill("Portable AP radiograph of the chest, supine.");
  await expect(technique).not.toHaveAttribute("data-default", /.*/);
});

/* ── UI-04 ─────────────────────────────────────────────────────────────── */

test("UI-04: a critical value is set apart from an out-of-range one on Result Entry, Released Reports and the record", async ({ page }) => {
  await signInAs(page, "front_desk");
  nil = await registerWithAllergy(page, `Saranya Velmurugan ${RUN}`, `84${RUN}`, "Nil known");
  await bookWalkIn(page, nil.id, DEPARTMENT);
  await signInAs(page, "doctor");
  nilVisit = await openConsultation(page, nil.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));
  await orderInvestigation(page, "lab", new RegExp(`^${rx(ELECTROLYTES)}\\s*·`));

  await signInAs(page, "lab");
  for (const name of [RBS, ELECTROLYTES]) {
    const row = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: name });
    await row.getByRole("button", { name: "Collect" }).click();
    await toast(page, "Sample collected.");
    await expect(row).toHaveCount(0);
  }
  await page.goto("/lab/results");
  for (const name of [RBS, ELECTROLYTES]) {
    const row = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: name });
    const id = ((await row.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "").match(/(\d+)$/)?.[1] ?? "";
    expect(id).not.toBe("");
    if (name === RBS) rbsId = id;
    else lytesId = id;
  }
  // RBS 45 mg/dL: past the panic limit. Sodium 130: low, nothing critical.
  for (const [id, values] of [
    [rbsId, ["45"]],
    [lytesId, ["130", "4.2", "101", "25"]],
  ] as const) {
    await page.goto(`/lab/results/${id}`);
    const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
    for (const [i, v] of values.entries()) await entry.locator(`input[name="v_${i}"]`).fill(v);
    await entry.getByRole("button", { name: "Save Results" }).click();
    await toast(page, "Results saved. The report now awaits release by the laboratory.");
  }

  // Awaiting Release (D-39): the critical panel first in red and tinted; the low one says L, not H.
  await page.goto("/lab/results");
  const awaiting = panel(page, /Awaiting Release/);
  const critical = awaiting.getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: RBS });
  await expect(critical).toHaveAttribute("data-critical-row", "true");
  await expect(critical.locator("[data-critical-mark]")).toHaveText(/C \*\s*1 critical/);
  const low = awaiting.getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: ELECTROLYTES });
  await expect(low).not.toHaveAttribute("data-critical-row", /.*/);
  await expect(low.locator("[data-critical-mark]")).toHaveCount(0);
  await expect(low.locator("[data-flag-summary]")).toContainText("L1");
  await expect(low.locator("[data-flag-summary]")).not.toContainText("H");
  await expect(low.locator("[data-flag-summary]")).toContainText("1 of 4");

  // Before release the record shows no flag, mark, count or value (no interim results): only where it stands.
  await signInAs(page, "doctor");
  await page.goto(`/patients/${nil.id}?tab=investigations`);
  for (const id of [rbsId, lytesId]) {
    const unreleased = page.locator(`tr[data-lab-order="${id}"]`);
    await expect(unreleased.locator("[data-investigation-stage]")).toHaveText("Result entered, awaiting release");
    await expect(unreleased).not.toHaveAttribute("data-critical-row", /.*/);
    await expect(unreleased).not.toHaveClass(/critical/);
    await expect(unreleased.locator("[data-critical-mark], [data-out-of-range]")).toHaveCount(0);
    await expect(unreleased).not.toContainText(/outside range|within range|critical/i);
  }
  await signInAs(page, "lab");

  // Released, the same marks on Released Reports.
  for (const id of [rbsId, lytesId]) {
    await page.goto(`/lab/results/${id}`);
    // Release Report asks once, inline (D-43); Confirm releases.
    await releaseReport(page);
    await page.waitForURL(new RegExp(`/print/lab-report/${id}$`));
  }
  await page.goto("/lab/reports");
  const releasedCritical = page.getByRole("row").filter({ hasText: nil.name }).filter({ hasText: RBS });
  await expect(releasedCritical).toHaveAttribute("data-critical-row", "true");
  await expect(releasedCritical.locator("[data-critical-mark]")).toBeVisible();
  const releasedLow = page.getByRole("row").filter({ hasText: nil.name }).filter({ hasText: ELECTROLYTES });
  await expect(releasedLow.locator("[data-critical-mark]")).toHaveCount(0);
  await expect(releasedLow.locator("[data-flag-summary]")).toContainText("L1");

  // The record: red only for the critical value; out of range is warn, not red.
  await signInAs(page, "doctor");
  await page.goto(`/patients/${nil.id}?tab=investigations`);
  const recCritical = page.locator(`tr[data-lab-order="${rbsId}"]`);
  await expect(recCritical).toHaveAttribute("data-critical-row", "true");
  await expect(recCritical.locator("[data-critical-mark]")).toHaveText(/1 critical/);
  const recLow = page.locator(`tr[data-lab-order="${lytesId}"]`);
  await expect(recLow.locator("[data-critical-mark]")).toHaveCount(0);
  await expect(recLow.locator("[data-out-of-range]")).toHaveText("1 of 4 outside range");
  await expect(recLow.locator("[data-out-of-range]")).not.toHaveClass(/text-critical/);
});

/* ── UI-03, extended to the culture entry screen ───────────────────────── */

test("UI-03: the culture entry screen prompts for the organism and sensitivity, never shows one", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/doctor/consult/${nilVisit}`);
  await pageShown(page);
  const ordered = await orderInvestigation(page, "lab", new RegExp(`^${rx(CULTURE)}\\s*·`));
  expect(ordered, `${CULTURE} on the service master`).toBe(CULTURE);

  await signInAs(page, "lab");
  const pending = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: CULTURE });
  await pending.getByRole("button", { name: "Collect" }).click();
  await toast(page, "Sample collected.");
  await page.goto("/lab/results");
  const bench = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: nil.uhid }).filter({ hasText: CULTURE });
  const id = ((await bench.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "").match(/(\d+)$/)?.[1] ?? "";
  expect(id).not.toBe("");
  await page.goto(`/lab/results/${id}`);

  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  await expect(entry.locator('input[name="v_1"]')).toHaveAttribute("placeholder", "Organism, as identified");
  await expect(entry.locator('input[name="v_2"]')).toHaveAttribute("placeholder", "Antibiotics tested: sensitive / resistant");
  // No value-like placeholder anywhere on the form: no figure, no organism, no drug.
  const VALUE_LIKE = /\d|klebsiella|coli|staph|strep|pseudomonas|acinetobacter|salmonella|enterococc|candida|cillin|penem|mycin|micin|ceph|cef|floxacin|cycline|colistin|vancomycin/i;
  const fields = entry.locator("input[placeholder]");
  expect(await fields.count()).toBeGreaterThan(0);
  for (const field of await fields.all()) {
    const placeholder = (await field.getAttribute("placeholder")) ?? "";
    expect(placeholder, "a prompt, not a result").not.toMatch(VALUE_LIKE);
    await expect(field).toHaveClass(/placeholder:italic/);
    await expect(field).toHaveValue("");
  }
});
