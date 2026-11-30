import { expect, test, type Page } from "@playwright/test";
import { loginAs, pageShown, panel, pickProfile } from "./support/ui";
import { RUN, registerPatient } from "./support/journey";

/**
 * Specialties are a master, and the shared workflows stay specialty-neutral:
 * an administrator adds a specialty that has no template of its own, a
 * consultant joins it, the front desk books a visit with them, and the doctor's
 * consultation renders and saves the generic consultation template. A shipped
 * specialty (Orthopaedics) still renders its own template.
 *
 * Idempotent across runs: the specialty and the consultant are reused when an
 * earlier run created them. WRITES DATA (two OPD visits and one signed note per
 * run), like the demo journey: reset the demo afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

const SPECIALTY = "Geriatric Medicine";
const GENERIC_TEMPLATE = "General Consultation Note (any specialty)";
const CONSULTANT = {
  name: "Dr. Anand Venugopal",
  qualification: "MBBS, MD (General Medicine), DM (Geriatric Medicine)",
  regNo: "SMC/61318",
};
/** A seeded patient, only to look at the booking screen's specialty list. */
const SEEDED_PATIENT_ID = 3;
/** The patient this run books: its own, so no other spec's open visits stand in the way. */
const PATIENT = {
  name: "Arumugam Natarajan",
  age: "57",
  sex: "Male" as const,
  phone: `84${RUN}`,
  address: "No. 15, Nehru Street, T. Nagar, Chennai 600017",
};

const NOTE = {
  complaint: "Forgetfulness for six months and two falls at home in the last month.",
  diagnosis: "Mild cognitive impairment with recurrent falls, to be evaluated.",
  plan: "MMSE, thyroid profile, vitamin B12 and CT brain. Medication review and a home safety assessment.",
};

/** Read off the patient's record, then used to find the visits in the queues. */
let uhid = "";

async function asAdmin(page: Page) {
  await page.goto("/login");
  await pickProfile(page, /, Administrator$/);
  await page.waitForURL(/\/dashboard/);
}

/** Open the specialty's edit form if it exists, else the add form. Returns the form. */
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

function specialtyRow(page: Page) {
  return panel(page, /^Specialties \(/)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: SPECIALTY, exact: true }) });
}

test("administrator adds a specialty on the generic template, and a consultant in it", async ({ page }) => {
  await asAdmin(page);

  // Active, generic template, no surgery: whatever an earlier run left behind.
  const { form, isNew } = await specialtyForm(page);
  // By role: a required field's label also holds its "*", so an exact label
  // match finds nothing; the accessible name leaves it out.
  if (isNew) await form.getByRole("textbox", { name: "Name", exact: true }).fill(SPECIALTY);
  await form.getByLabel("Note template").selectOption({ label: GENERIC_TEMPLATE });
  await form.getByLabel("Status").selectOption("active");
  await form.getByLabel(/^Performs surgery/).uncheck();
  await form.getByRole("button", { name: isNew ? "Add Specialty" : "Save Changes" }).click();
  await page.waitForURL(/\/masters\/specialties$/);
  await expect(specialtyRow(page)).toContainText(GENERIC_TEMPLATE);
  await expect(specialtyRow(page)).toContainText("Active");

  // The same name in another case is refused.
  if (isNew) {
    const again = panel(page, "Add Specialty").locator("form");
    await again.getByRole("textbox", { name: "Name", exact: true }).fill(SPECIALTY.toLowerCase());
    await again.getByRole("button", { name: "Add Specialty" }).click();
    await expect(page.getByText(`A specialty named "${SPECIALTY}" already exists.`)).toBeVisible();
  }

  // A consultant in the new specialty, through the consultant master.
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
  await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name })).toContainText(SPECIALTY);

  // The master counts them.
  await page.goto("/masters/specialties");
  await pageShown(page);
  await expect(specialtyRow(page).getByRole("cell").nth(4)).not.toHaveText("0");

  // Deactivated, it warns about its consultants and leaves the booking screen;
  // reactivated, it comes back.
  const deactivate = await specialtyForm(page);
  await deactivate.form.getByLabel("Status").selectOption("inactive");
  await deactivate.form.getByRole("button", { name: "Save Changes" }).click();
  await expect(page.getByText(new RegExp(`${SPECIALTY} saved as inactive\\. \\d+ consultants? (is|are) still filed under it`))).toBeVisible();
  await page.goto(`/patients/${SEEDED_PATIENT_ID}/book-opd`);
  await pageShown(page);
  await expect(page.getByRole("link", { name: SPECIALTY, exact: true })).toHaveCount(0);

  const reactivate = await specialtyForm(page);
  await reactivate.form.getByLabel("Status").selectOption("active");
  await reactivate.form.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(/\/masters\/specialties$/);
  await expect(specialtyRow(page)).toContainText("Active");
});

test("front desk books OPD visits in the new specialty and in Orthopaedics", async ({ page }) => {
  await loginAs(page, /Front Desk/, /\/opd$/);

  const patient = await registerPatient(page, PATIENT);

  const book = async (department: string, consultant?: string) => {
    await page.goto(`/patients/${patient.id}/book-opd?department=${encodeURIComponent(department)}`);
    await expect(page.getByRole("link", { name: department, exact: true })).toHaveAttribute("aria-current", "true");
    // A consultant this patient has an appointment with today is not offered
    // for a walk-in (its radio is disabled): book with one that is.
    const rows = page.getByRole("row").filter({ has: page.locator('input[name="consultantId"]:not([disabled])') });
    const row = consultant ? rows.filter({ hasText: consultant }) : rows.first();
    await row.getByRole("radio").check();
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    // Owner decision: while the patient has a visit open today with another
    // consultant, a second one is booked only once the desk confirms it.
    await page.waitForURL(/\/opd$|\/book-opd\?.*confirmSecond=1/);
    if (page.url().includes("confirmSecond=1")) {
      await page.getByRole("button", { name: "Book second visit" }).click();
      await page.waitForURL(/\/opd$/);
    }
  };

  await book(SPECIALTY, CONSULTANT.name);
  await book("Orthopaedics");
  uhid = patient.uhid;
});

test("doctor writes and signs a note on the generic template; Orthopaedics keeps its own", async ({ page }) => {
  expect(uhid, "the booking test ran first").not.toBe("");
  await loginAs(page, /Doctor/, /\/doctor\/dashboard$/);
  // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
  await page.goto("/doctor");

  // The queue shows every consultant's patients.
  const visit = page
    .getByRole("row")
    .filter({ hasText: uhid })
    .filter({ hasText: SPECIALTY })
    // Exact match on the status badge: the row's text runs cells together
    // ("...vitalsWaitingOpen..."), so a word-boundary regex never matches.
    .filter({ has: page.getByText("Waiting", { exact: true }) })
    .first();
  await visit.getByRole("button", { name: "Open Consultation" }).click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);

  const notePanel = panel(page, "General Consultation Note");
  for (const section of [
    "Presenting Complaints",
    "History",
    "Allergies",
    "Examination Findings",
    "Assessment & Diagnosis",
    "Plan",
  ]) {
    await expect(notePanel.getByRole("heading", { name: section, exact: true })).toBeVisible();
  }

  const form = notePanel.locator("form");
  await form.getByRole("textbox", { name: "Presenting Complaints", exact: true }).fill(NOTE.complaint);
  await form.getByLabel("Allergies Reviewed").selectOption("Reviewed, no known allergies");
  await form.getByLabel("Provisional Diagnosis").fill(NOTE.diagnosis);
  await form.getByLabel("Treatment Plan").fill(NOTE.plan);
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();

  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(notePanel).toContainText(NOTE.diagnosis);
  await expect(notePanel).toContainText("Reviewed, no known allergies");

  // A shipped specialty still renders its own template.
  await page.goto("/doctor");
  const ortho = page
    .getByRole("row")
    .filter({ hasText: uhid })
    .filter({ hasText: "Orthopaedics" })
    // Exact match on the status badge: the row's text runs cells together
    // ("...vitalsWaitingOpen..."), so a word-boundary regex never matches.
    .filter({ has: page.getByText("Waiting", { exact: true }) })
    .first();
  await ortho.getByRole("link", { name: /./ }).first().click();
  await page.waitForURL(/\/doctor\/consult\/\d+$/);
  await expect(page.getByRole("heading", { name: "Orthopaedics Consultation Note" })).toBeVisible();
  await expect(page.getByLabel("Mechanism of Injury")).toBeVisible();
});
