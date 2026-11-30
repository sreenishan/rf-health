import { expect, test, type Locator, type Page } from "@playwright/test";
import { loginAs, pageShown, panel, pickProfile } from "./support/ui";
import { RUN, registerPatient, type NewPatient } from "./support/journey";

/**
 * Administrator-defined note fields per specialty, and notes that start empty.
 *
 * The administrator gives Geriatric Medicine a required number field ("MMSE
 * score", out of 30) and a list field ("Frailty (Clinical Frailty Scale)").
 * A doctor's Geriatric Medicine consultation asks for both after the
 * template's sections; signing without
 * the required one is refused (by the browser, and by the server when the
 * browser check is bypassed) with the note kept as typed; signed, the note
 * shows both. Once the administrator deactivates the field, the signed note
 * still shows it while a new note no longer asks for it.
 *
 * An Obstetrics & Gynaecology note starts with no fetal heart rate and no
 * finding chosen, and "Normal" puts normal findings in only when clicked,
 * asking before it replaces anything typed.
 *
 * Idempotent across runs: the specialty, consultant and fields are reused (a
 * field from an earlier run is reactivated, never added twice), and whatever
 * fails, the required field is left inactive afterwards so the next spec's
 * Geriatric Medicine note is not held back by it. The two Geriatric Medicine
 * visits are for two different patients, and a booking that asks to confirm a second visit
 * that day is confirmed. A visit an earlier run left open with the same
 * consultant the same day is used as it is. WRITES DATA (three OPD visits and
 * one signed note per run): reset the demo afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

const SPECIALTY = "Geriatric Medicine";
const GENERIC_TEMPLATE = "General Consultation Note (any specialty)";
const CONSULTANT = {
  name: "Dr. Anand Venugopal",
  qualification: "MBBS, MD (General Medicine), DM (Geriatric Medicine)",
  regNo: "SMC/61318",
};
const MMSE = "MMSE score";
const FRAILTY = "Frailty (Clinical Frailty Scale)";
const FRAILTY_OPTIONS = ["CFS 1", "CFS 2", "CFS 3", "CFS 4", "CFS 5", "CFS 6", "CFS 7", "CFS 8", "CFS 9"];
const OBG = "Obstetrics & Gynaecology";

/**
 * Patients of this run's own, so no other spec's open visits (same-day visit
 * rules) stand in the way of booking. Fresh mobile numbers per run.
 */
const GERIATRIC_PATIENT: NewPatient = {
  name: "Venkatesh Raghunathan",
  age: "76",
  sex: "Male",
  phone: `81${RUN}`,
  address: "No. 22, Kamaraj Salai, Mylapore, Chennai 600004",
};
const SECOND_GERIATRIC_PATIENT: NewPatient = {
  name: "Shanthi Gopalakrishnan",
  age: "72",
  sex: "Female",
  phone: `82${RUN}`,
  address: "Flat 3B, Lake View Apartments, Velachery, Chennai 600042",
};
const OBG_PATIENT: NewPatient = {
  name: "Divya Ramamoorthy",
  age: "29",
  sex: "Female",
  phone: `83${RUN}`,
  address: "No. 7, Second Cross Street, Adyar, Chennai 600020",
};

const NOTE = {
  complaint: "Slowness of walking and two falls in the last month, with forgetfulness of recent events.",
  diagnosis: "Frailty with recurrent falls; mild cognitive impairment suspected.",
};

let geriatricUhid = "";
let secondGeriatricUhid = "";
let obgUhid = "";
let signedVisitPath = "";

async function asAdmin(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL(/\/dashboard/);
}

/** Open Geriatric Medicine's edit form if it exists, else the add form. */
async function specialtyForm(page: Page) {
  await page.goto("/masters/specialties");
  await pageShown(page);
  const edit = page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true });
  if ((await edit.count()) > 0) {
    await edit.click();
    await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
    return { form: panel(page, `Edit ${SPECIALTY}`).locator("form"), isNew: false };
  }
  return { form: panel(page, "Add Specialty").locator("form"), isNew: true };
}

/** Geriatric Medicine's edit page, where its note fields are listed and added. */
async function openSpecialtyFields(page: Page) {
  await page.goto("/masters/specialties");
  await pageShown(page);
  await page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
}

function fieldRow(page: Page, label: string): Locator {
  return panel(page, `${SPECIALTY} Note Fields`)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: label, exact: true }) });
}

type FieldSpec = { label: string; type: string; unit?: string; options?: string[]; required: boolean };

/** Add the field, or bring back the one an earlier run left, as `spec` says. */
async function ensureField(page: Page, spec: FieldSpec) {
  await openSpecialtyFields(page);
  const existing = page.getByRole("link", { name: `Edit field ${spec.label}`, exact: true });
  let form: Locator;
  if ((await existing.count()) > 0) {
    await existing.first().click();
    await page.waitForURL(/&field=sf_/);
    form = panel(page, `Edit Field: ${spec.label}`).locator("form");
    await form.getByLabel("Status").selectOption("active");
  } else {
    form = panel(page, "Add Note Field").locator("form");
    // By role: a required field's label also holds its "*", so an exact label
    // match finds nothing; the accessible name leaves it out.
    await form.getByRole("textbox", { name: "Label", exact: true }).fill(spec.label);
    await form.getByRole("combobox", { name: "Type", exact: true }).selectOption({ label: spec.type });
  }
  if (spec.unit !== undefined) await form.getByLabel("Unit").fill(spec.unit);
  if (spec.options) await form.getByLabel("Options").fill(spec.options.join("\n"));
  await form.getByLabel(/^Required/).setChecked(spec.required);
  await form.getByRole("button", { name: /^(Add|Save) Field$/ }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+$/);
  await expect(fieldRow(page, spec.label)).toContainText("Active");
}

/**
 * Whatever happened above, leave "MMSE score" inactive: tests/specialty.spec
 * writes Geriatric Medicine notes next and does not fill it. Test 4 normally does this;
 * here it is done again when a failure skipped test 4.
 */
test.afterAll(async ({ browser }, testInfo) => {
  const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
  const page = await context.newPage();
  try {
    await asAdmin(page);
    await page.goto("/masters/specialties");
    await pageShown(page);
    if ((await page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true }).count()) === 0) return;
    await openSpecialtyFields(page);
    const row = fieldRow(page, MMSE);
    if ((await row.count()) === 0 || !/\bActive\b/.test(await row.innerText())) return;
    await page.getByRole("link", { name: `Edit field ${MMSE}`, exact: true }).click();
    await page.waitForURL(/&field=sf_/);
    const form = panel(page, `Edit Field: ${MMSE}`).locator("form");
    await form.getByLabel("Status").selectOption("inactive");
    await form.getByRole("button", { name: "Save Field" }).click();
    await page.waitForURL(/\/masters\/specialties\?edit=\d+$/);
    await expect(fieldRow(page, MMSE)).toContainText("Inactive");
  } finally {
    await context.close();
  }
});

test("administrator gives Geriatric Medicine a required number field and a list field", async ({ page }) => {
  await asAdmin(page);

  // Geriatric Medicine, active, on the generic template: whatever an earlier run left.
  const { form, isNew } = await specialtyForm(page);
  if (isNew) await form.getByRole("textbox", { name: "Name", exact: true }).fill(SPECIALTY);
  await form.getByLabel("Note template").selectOption({ label: GENERIC_TEMPLATE });
  await form.getByLabel("Status").selectOption("active");
  await form.getByRole("button", { name: isNew ? "Add Specialty" : "Save Changes" }).click();
  await page.waitForURL(/\/masters\/specialties$/);
  // A new specialty is added on this same URL, so the URL wait above returns at once; wait until
  // the list shows it before the consultant form needs it in its Department list.
  await expect(page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true })).toBeVisible();

  // A consultant in Geriatric Medicine to book with.
  await page.goto("/masters/consultants");
  await pageShown(page);
  const editConsultant = page.getByRole("link", { name: `Edit ${CONSULTANT.name}`, exact: true });
  const consultantExists = (await editConsultant.count()) > 0;
  if (consultantExists) {
    await editConsultant.click();
    // The Edit link jumps to the form (UI-38).
    await page.waitForURL(/\/masters\/consultants\?edit=\d+(?:#edit-form)?$/);
  }
  const cform = panel(page, consultantExists ? `Edit ${CONSULTANT.name}` : "Add Consultant").locator("form");
  await cform.getByRole("textbox", { name: "Name", exact: true }).fill(CONSULTANT.name);
  await cform.getByLabel("Department").selectOption(SPECIALTY);
  await cform.getByLabel("Qualification").fill(CONSULTANT.qualification);
  await cform.getByLabel("Registration No.").fill(CONSULTANT.regNo);
  await cform.getByRole("button", { name: consultantExists ? "Save Changes" : "Add Consultant" }).click();
  await page.waitForURL(/\/masters\/consultants$/);

  await ensureField(page, { label: MMSE, type: "Number", unit: "out of 30", required: true });
  await ensureField(page, { label: FRAILTY, type: "List (choose one)", options: FRAILTY_OPTIONS, required: false });

  await expect(fieldRow(page, MMSE)).toContainText("Number, out of 30");
  await expect(fieldRow(page, MMSE)).toContainText("Required");
  await expect(fieldRow(page, MMSE)).toContainText(/sf_mmse_score/);
  await expect(fieldRow(page, FRAILTY)).toContainText(`List (choose one): ${FRAILTY_OPTIONS.join(", ")}`);
  await expect(fieldRow(page, FRAILTY)).toContainText("Optional");

  // A list field with no options is refused, and nothing is added.
  const add = panel(page, "Add Note Field").locator("form");
  await add.getByRole("textbox", { name: "Label", exact: true }).fill("Walking aid");
  await add.getByRole("combobox", { name: "Type", exact: true }).selectOption({ label: "List (choose one)" });
  await add.getByRole("button", { name: "Add Field" }).click();
  await expect(page.getByText("A list field needs at least two options, one per line.")).toBeVisible();
  await expect(fieldRow(page, "Walking aid")).toHaveCount(0);
});

test("front desk books two Geriatric Medicine visits and an Obstetrics visit", async ({ page }) => {
  await loginAs(page, /Front Desk/, /\/opd$/);

  const geriatric = await registerPatient(page, GERIATRIC_PATIENT);
  const secondGeriatric = await registerPatient(page, SECOND_GERIATRIC_PATIENT);
  const obg = await registerPatient(page, OBG_PATIENT);

  const book = async (patientId: string, department: string, consultant?: string) => {
    await page.goto(`/patients/${patientId}/book-opd?department=${encodeURIComponent(department)}`);
    await expect(page.getByRole("link", { name: department, exact: true })).toHaveAttribute("aria-current", "true");
    const rows = page.getByRole("row").filter({ has: page.locator('input[name="consultantId"]') });
    const row = consultant ? rows.filter({ hasText: consultant }) : rows.first();
    await row.getByRole("radio").check();
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    // Same-day visit rules (owner decision, where the booking rules are in):
    // with another consultant's visit open today, a second visit is booked once
    // the desk confirms it; with this consultant's visit open, that visit stands
    // and no second one is opened.
    await page.waitForURL(
      (url) => url.pathname === "/opd" || url.searchParams.has("confirmSecond") || url.searchParams.has("openVisit")
    );
    if (new URL(page.url()).searchParams.has("confirmSecond")) {
      await page.getByRole("button", { name: "Book second visit" }).click();
      await page.waitForURL(/\/opd$/);
    }
  };

  // Two patients: one visit is signed, the other stays waiting for the new note.
  await book(geriatric.id, SPECIALTY, CONSULTANT.name);
  await book(secondGeriatric.id, SPECIALTY, CONSULTANT.name);
  await book(obg.id, OBG);
  // Read only once every visit is booked, so a later test never runs on a half-booked set.
  geriatricUhid = geriatric.uhid;
  secondGeriatricUhid = secondGeriatric.uhid;
  obgUhid = obg.uhid;
});

/** A waiting visit in the doctor's queue. */
function waitingVisit(page: Page, uhid: string, department: string): Locator {
  return page
    .getByRole("row")
    .filter({ hasText: uhid })
    .filter({ hasText: department })
    // Exact match on the status badge: the row's text runs cells together
    // ("...vitalsWaitingOpen..."), so a word-boundary regex never matches.
    .filter({ has: page.getByText("Waiting", { exact: true }) })
    .first();
}

test("doctor: the Geriatric Medicine fields are asked for, required on signing, and shown on the note", async ({ page }) => {
  expect(geriatricUhid, "the booking test ran first").not.toBe("");
  await loginAs(page, /Doctor/, /\/doctor\/dashboard$/);
  // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
  await page.goto("/doctor");

  await waitingVisit(page, geriatricUhid, SPECIALTY).getByRole("button", { name: "Open Consultation" }).click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);
  signedVisitPath = new URL(page.url()).pathname;

  const notePanel = panel(page, "General Consultation Note");
  const form = notePanel.locator("form");

  // The specialty's own section comes last, after the template's sections.
  await expect(form.getByRole("heading", { name: SPECIALTY, exact: true })).toBeVisible();
  const headings = await form.locator("section > h3").allTextContents();
  expect(headings[headings.length - 1]).toBe(SPECIALTY);
  expect(headings).toContain("Plan");

  const mmse = form.getByLabel(`${MMSE} (out of 30)`);
  const frailty = form.getByLabel(FRAILTY);
  await expect(mmse).toHaveValue("");
  await expect(frailty).toHaveValue("");
  await expect(mmse).toHaveAttribute("required", "");

  const complaint = form.getByRole("textbox", { name: "Presenting Complaints", exact: true });
  await complaint.fill(NOTE.complaint);
  await form.getByLabel("Provisional Diagnosis").fill(NOTE.diagnosis);
  await frailty.selectOption("CFS 5");

  // The browser holds the form back while the required field is empty...
  expect(await mmse.evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);

  // ...and with the browser check bypassed, the server refuses and writes nothing.
  await form.evaluate((el) => {
    (el as HTMLFormElement).noValidate = true;
  });
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(`Enter ${MMSE} before signing: it is required in ${SPECIALTY} notes.`)).toBeVisible();
  await expect(notePanel.getByText("Unsigned draft")).toBeVisible();
  // The note comes back as it was typed.
  await expect(complaint).toHaveValue(NOTE.complaint);
  await expect(form.getByLabel("Provisional Diagnosis")).toHaveValue(NOTE.diagnosis);
  await expect(form.getByLabel(FRAILTY)).toHaveValue("CFS 5");

  await form.getByLabel(`${MMSE} (out of 30)`).fill("24");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();

  const signed = panel(page, "General Consultation Note");
  await expect(signed.getByRole("heading", { name: SPECIALTY, exact: true })).toBeVisible();
  await expect(signed.locator("dt", { hasText: MMSE })).toBeVisible();
  await expect(signed.locator("dd", { hasText: /^24 out of 30$/ })).toBeVisible();
  await expect(signed.locator("dt", { hasText: FRAILTY })).toBeVisible();
  await expect(signed.locator("dd", { hasText: /^CFS 5$/ })).toBeVisible();
  await expect(signed).toContainText(NOTE.diagnosis);
});

test("administrator deactivates the required field", async ({ page }) => {
  await asAdmin(page);
  await openSpecialtyFields(page);
  await page.getByRole("link", { name: `Edit field ${MMSE}`, exact: true }).click();
  await page.waitForURL(/&field=sf_/);
  const form = panel(page, `Edit Field: ${MMSE}`).locator("form");
  await expect(form.getByLabel("Type")).toHaveValue("Number");
  await form.getByLabel("Status").selectOption("inactive");
  await form.getByRole("button", { name: "Save Field" }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+$/);
  await expect(fieldRow(page, MMSE)).toContainText("Inactive");
  await expect(fieldRow(page, FRAILTY)).toContainText("Active");
});

test("doctor: the signed note keeps the field; a new note no longer asks for it", async ({ page }) => {
  expect(signedVisitPath, "the signing test ran first").not.toBe("");
  expect(secondGeriatricUhid, "the booking test ran first").not.toBe("");
  await loginAs(page, /Doctor/, /\/doctor\/dashboard$/);

  await page.goto(signedVisitPath);
  const signed = panel(page, "General Consultation Note");
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(signed.locator("dt", { hasText: MMSE })).toBeVisible();
  await expect(signed.locator("dd", { hasText: /^24 out of 30$/ })).toBeVisible();

  // The other Geriatric Medicine visit, opened without starting the consultation.
  await page.goto("/doctor");
  await waitingVisit(page, secondGeriatricUhid, SPECIALTY).getByRole("link").first().click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);
  const form = panel(page, "General Consultation Note").locator("form");
  await expect(form.getByRole("heading", { name: SPECIALTY, exact: true })).toBeVisible();
  await expect(form.getByLabel(FRAILTY)).toBeVisible();
  await expect(form.getByLabel(new RegExp(`^${MMSE}`))).toHaveCount(0);
});

test("doctor: an Obstetrics note starts empty and Normal inserts only on a click", async ({ page }) => {
  expect(obgUhid, "the booking test ran first").not.toBe("");
  await loginAs(page, /Doctor/, /\/doctor\/dashboard$/);
  // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
  await page.goto("/doctor");

  await waitingVisit(page, obgUhid, OBG).getByRole("link").first().click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);
  const form = panel(page, "Obstetrics & Gynaecology Consultation Note").locator("form");

  // No measured value and no finding is there before the doctor puts it there.
  const fhr = form.getByLabel("Fetal Heart Rate (FHR)");
  await expect(fhr).toHaveValue("");
  await expect(fhr).toHaveAttribute("placeholder", /.+/);
  await expect(form.getByLabel("Per Vaginal (P/V)")).toHaveValue("");
  await expect(form.getByLabel("Per Abdomen (P/A)")).toHaveValue("");
  for (const label of ["General Condition", "Pallor", "Pedal Oedema", "Presentation", "Booking Status"]) {
    await expect(form.getByLabel(label, { exact: true })).toHaveValue("");
  }
  // By role: getByLabel would also match each field's "Insert normal findings
  // for ..." button, whose accessible name contains the field's label.
  const ps = form.getByRole("textbox", { name: "Per Speculum (P/S)", exact: true });
  const cvs = form.getByRole("textbox", { name: "CVS / RS", exact: true });
  await expect(ps).toHaveValue("");
  await expect(cvs).toHaveValue("");
  // Measured findings offer no shortcut.
  await expect(form.getByRole("button", { name: "Insert normal findings for Fetal Heart Rate (FHR)" })).toHaveCount(0);

  // Clicked into an empty field, the normal findings go straight in.
  await form.getByRole("button", { name: "Insert normal findings for Per Speculum (P/S)" }).click();
  await expect(ps).toHaveValue("Cervix and vagina healthy, no discharge, no bleeding");

  // Over typed text it asks first, and keeps the text unless told to replace it.
  await cvs.fill("Soft mid-systolic murmur at the apex; chest clear");
  const cvsNormal = form.getByRole("button", { name: "Insert normal findings for CVS / RS" });
  await cvsNormal.click();
  await expect(form.getByText("Replace the text in CVS / RS with the normal findings?")).toBeVisible();
  await form.getByRole("button", { name: "Keep my text" }).click();
  await expect(cvs).toHaveValue("Soft mid-systolic murmur at the apex; chest clear");

  // By keyboard: the prompt takes focus, Enter replaces.
  await cvsNormal.focus();
  await page.keyboard.press("Enter");
  await expect(form.getByRole("button", { name: "Replace", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cvs).toHaveValue("S1 S2 heard, no murmur; bilateral air entry equal, no added sounds");
});
