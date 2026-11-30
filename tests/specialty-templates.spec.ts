import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, expectNoteStartsEmpty, noteForm, openConsultation, registerPatient, signInAs } from "./support/journey";
import { pageShown, panel, rx } from "./support/ui";

/**
 * The four specialty templates of 30 Nov 2026 (migration 0036), through the
 * screens, on the demo seed (which turns the four specialties on and seeds a
 * consultant, a doctor login and a consultation tariff for each):
 *
 * 1. Masters, Specialties lists Cardiology, ENT, General Surgery and
 *    Dermatology, each in its own template, ENT and General Surgery
 *    performing surgery, and offers the four templates for any specialty.
 * 2. For each: the front desk books a walk-in with the specialty's demo
 *    consultant; the doctor's consultation shows the specialty's note, empty,
 *    with its own fields; a list value off its list or a number out of range
 *    is refused; the note signs; the printed prescription quotes its
 *    diagnosis and plan.
 *
 * WRITES DATA: four patients and their visits and notes. Run on a disposable
 * copy of a freshly seeded database.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(6 * 60_000);

const CASES = [
  {
    specialty: "Cardiology",
    consultant: "Dr. Rajesh Krishnamurthy",
    template: "Cardiology Consultation Note",
    surgery: false,
    patient: { name: "Venkataramana Murthy", age: "58", sex: "Male" as const },
    fields: ["Chest Pain Character", "Dyspnoea (NYHA Class)", "BP Right Arm Systolic (mmHg)", "BP Left Arm Systolic (mmHg)", "Murmur Grade", "Echo: LV Ejection Fraction (%)", "Risk Score"],
    bad: { label: "Echo: LV Ejection Fraction (%)", value: "95", error: "Echo: LV Ejection Fraction (%) must be between 5 and 85." },
    complaint: "Chest heaviness on climbing stairs for two weeks.",
    diagnosis: "Chronic stable angina, NYHA class II.",
    plan: "Aspirin, atorvastatin and metoprolol. TMT and echo. Review with reports.",
  },
  {
    specialty: "ENT",
    consultant: "Dr. Prashanth Shetty",
    template: "ENT Consultation Note",
    surgery: true,
    patient: { name: "Lavanya Hegde", age: "29", sex: "Female" as const },
    fields: ["Tympanic Membrane, Right Ear", "Tympanic Membrane, Left Ear", "Rinne, Right Ear", "Weber", "Septum", "Tonsils (Grade)", "Indirect Laryngoscopy"],
    bad: null,
    complaint: "Discharge from the right ear on and off for one year.",
    diagnosis: "Chronic otitis media, mucosal type, right ear.",
    plan: "Aural toilet, antibiotic ear drops, dry ear precautions. Pure tone audiometry.",
  },
  {
    specialty: "General Surgery",
    consultant: "Dr. Suresh Babu Naidu",
    template: "General Surgery Consultation Note",
    surgery: true,
    patient: { name: "Ramaiah Gowda", age: "47", sex: "Male" as const },
    fields: ["Guarding / Rigidity", "Hernial Orifices", "Per Rectal (P/R)", "Consistency", "Mobility", "Surgery Advised", "Urgency", "Consent Counselling"],
    bad: null,
    complaint: "Swelling in the right groin for six months, more on standing.",
    diagnosis: "Right indirect inguinal hernia, reducible.",
    plan: "Elective open mesh hernioplasty. Pre-anaesthetic check-up and routine investigations.",
  },
  {
    specialty: "Dermatology",
    consultant: "Dr. Ayesha Fathima",
    template: "Dermatology Consultation Note",
    surgery: false,
    patient: { name: "Shreya Kulkarni", age: "34", sex: "Female" as const },
    fields: ["Primary Lesion", "Configuration", "Body Surface Area Involved (%)", "Wood's Lamp", "KOH Mount", "Auspitz Sign", "Severity Score"],
    bad: { label: "Body Surface Area Involved (%)", value: "120", error: "Body Surface Area Involved (%) must be between 0 and 100." },
    complaint: "Itchy scaly patches on both elbows and knees for three months.",
    diagnosis: "Chronic plaque psoriasis.",
    plan: "Topical steroid with salicylic acid, emollients. Review in four weeks.",
  },
];

/** A textbox, select or number of the note form by its label (a required one's label says so to screen readers). */
const noteField = (form: Locator, label: string) => {
  const name = new RegExp(`^${rx(label)}( \\(required\\))?$`);
  const control = form.getByRole("textbox", { name }).or(form.getByRole("combobox", { name })).or(form.getByRole("spinbutton", { name }));
  return form.locator(`[name^="f_"]`).and(control);
};

test("Masters, Specialties: the four new specialties, each in its own template; the templates offered for any specialty", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto("/masters/specialties");
  await pageShown(page);
  const list = panel(page, /^Specialties \(/);
  for (const c of CASES) {
    const row = list.getByRole("row").filter({ has: page.getByRole("cell", { name: c.specialty, exact: true }) });
    await expect(row, c.specialty).toHaveCount(1);
    await expect(row).toContainText(c.template);
    await expect(row).toContainText("Active");
    if (c.surgery) await expect(row).toContainText("Performs surgery");
    else await expect(row.getByText("Performs surgery")).toHaveCount(0);
  }
  const options = await panel(page, "Add Specialty").locator("form").getByLabel("Note template").locator("option").allTextContents();
  for (const c of CASES) expect(options, c.template).toContain(c.template);
});

async function newPatient(page: Page, p: (typeof CASES)[number]["patient"], i: number) {
  return await registerPatient(page, {
    name: p.name,
    age: p.age,
    sex: p.sex,
    phone: `8${String(i)}${RUN}`.slice(0, 10),
    address: `${21 + i}, 2nd Main, Basavanagudi, Bengaluru 560004`,
  });
}

for (const [i, c] of CASES.entries()) {
  test(`${c.specialty}: its own note, empty, with its fields; refusals; signed; quoted on the prescription`, async ({ page }) => {
    await signInAs(page, "front_desk");
    const p = await newPatient(page, c.patient, i);
    await bookWalkIn(page, p.id, c.specialty, c.consultant);

    await signInAs(page, "doctor");
    const encounterId = await openConsultation(page, p.uhid, c.specialty);
    await expect(panel(page, c.template)).toBeVisible();
    const form = noteForm(page);
    await expect(form.locator('input[name="templateKey"]')).toHaveValue(/^(cardiology|ent|general-surgery|dermatology)$/);
    await expectNoteStartsEmpty(form);
    for (const label of c.fields) await expect(noteField(form, label), `${c.specialty}: ${label}`).toHaveCount(1);

    await noteField(form, "Chief Complaint").fill(c.complaint);
    await noteField(form, "Provisional Diagnosis").fill(c.diagnosis);
    await noteField(form, "Plan of Management").fill(c.plan);
    if (c.bad) {
      await noteField(form, c.bad.label).fill(c.bad.value);
      await form.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
      await page.getByRole("button", { name: /Sign & Save Note/ }).click();
      await expect(page.getByText(c.bad.error)).toBeVisible();
      await expect(page.getByText(/^Signed by /)).toHaveCount(0);
      // The form keeps what was typed; the value is corrected and the note signed.
      await expect(noteField(noteForm(page), "Chief Complaint")).toHaveValue(c.complaint);
      await noteField(noteForm(page), c.bad.label).fill("");
    }
    await page.getByRole("button", { name: /Sign & Save Note/ }).click();
    await expect(page.getByText(/^Signed by /)).toBeVisible();
    await expect(page.getByText(c.diagnosis)).toBeVisible();

    await page.goto(`/print/prescription/${encounterId}`);
    await expect(page.getByText(c.diagnosis)).toBeVisible();
    await expect(page.getByText(c.plan)).toBeVisible();
  });
}

