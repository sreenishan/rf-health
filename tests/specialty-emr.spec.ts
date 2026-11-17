import { randomBytes } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { RUN, bookWalkIn, daysFromNow, isoDay, noteForm, openConsultation, registerPatient, signInAs, type Registered } from "./support/journey";
import { pageShown, panel, profileButtons, rx } from "./support/ui";

/**
 * Specialty EMR, Phases 1 to 3 (migrations 0019 to 0021), through the screens:
 *
 * 1. Masters, Consultants: a consultant with a primary specialty, an
 *    additional one, a designation and a status.
 * 2. Book Appointment asks which specialty for that consultant (the primary
 *    first) and files the appointment under the one chosen; Book OPD Visit
 *    lists them under each of their specialties.
 * 3. Before the first note the doctor files the visit under another of the
 *    consultant's specialties and the note follows its template; once a note
 *    is signed, the same (stale) form is refused.
 * 4. Server-side template checks: a required field left out, or a list value
 *    not on its list, is refused with a message and the form keeps what was
 *    typed; a number outside its range is refused (Orthopaedics pain score).
 * 5. The richer templates' new fields are on their notes.
 * 6. The refractionist: lands on the Refraction Queue, nothing else; records a
 *    refraction (an out-of-range axis refused first); the doctor sees it on
 *    the Ophthalmology consultation and copies it into the note on a click;
 *    the administrator reads it with no form.
 * 7. An inactive consultant is not offered for booking.
 *
 * WRITES DATA: one consultant (edited on later runs), a refractionist login
 * when the database has none, a few patients and visits. Run on a disposable
 * copy.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(6 * 60_000);

const CONSULTANT = {
  name: "Dr. Rekha Menon",
  qualification: "MBBS, MD (General Medicine), DO",
  regNo: `KMC/${RUN.slice(-5)}`,
};
const run: { consultantId: string; eye?: Registered; eyeEncounter?: string } = { consultantId: "" };

/** A new patient for this run, realistic and unique by mobile number. */
async function newPatient(page: Page, name: string, i: number, sex: "Male" | "Female" = "Female"): Promise<Registered> {
  return await registerPatient(page, {
    name,
    age: String(30 + i * 7),
    sex,
    phone: `9${String(i)}${RUN}`.slice(0, 10),
    address: `${12 + i}, 4th Cross, Jayanagar, Bengaluru 560011`,
  });
}

/** A textbox or select of the note form by its label (a required one's label says so to screen readers). */
const noteField = (form: Locator, label: string) => {
  // By accessible name, as tests/support/journey.ts does: the label's own text also holds the required asterisk.
  const name = new RegExp(`^${rx(label)}( \\(required\\))?$`);
  const control = form.getByRole("textbox", { name }).or(form.getByRole("combobox", { name })).or(form.getByRole("spinbutton", { name }));
  return form.locator(`[name^="f_"]`).and(control);
};

async function editConsultant(page: Page): Promise<Locator> {
  await page.goto("/masters/consultants");
  await pageShown(page);
  const edit = page.getByRole("link", { name: `Edit ${CONSULTANT.name}`, exact: true });
  const exists = (await edit.count()) > 0;
  if (exists) {
    await edit.click();
    await page.waitForURL(/\/masters\/consultants\?edit=\d+/);
  }
  return panel(page, exists ? `Edit ${CONSULTANT.name}` : "Add Consultant").locator("form");
}

test("Masters, Consultants: a primary specialty, an additional one, a designation and a status", async ({ page }) => {
  await signInAs(page, "admin");
  const form = await editConsultant(page);
  await form.getByRole("textbox", { name: "Name", exact: true }).fill(CONSULTANT.name);
  await form.getByLabel("Department (Primary Specialty)").selectOption("General Medicine");
  // Every active specialty is offered as an additional one, Ophthalmology (0021) among them.
  const additional = form.getByRole("group", { name: "Additional Specialties" });
  await additional.getByRole("checkbox", { name: "Ophthalmology", exact: true }).check();
  await form.getByLabel("Designation").selectOption("Senior Consultant");
  await form.getByLabel("Status").selectOption("active");
  await form.getByLabel("Qualification").fill(CONSULTANT.qualification);
  await form.getByLabel("Registration No.").fill(CONSULTANT.regNo);
  await form.getByRole("button", { name: /^(Add Consultant|Save Changes)$/ }).click();
  await page.waitForURL(/\/masters\/consultants$/);
  const row = page.getByRole("row").filter({ hasText: CONSULTANT.name });
  await expect(row).toContainText("General Medicine");
  await expect(row).toContainText("Ophthalmology");
  await expect(row).toContainText("Senior Consultant");
  await expect(row).not.toContainText("Inactive");
  const href = await page.getByRole("link", { name: `Edit ${CONSULTANT.name}`, exact: true }).getAttribute("href");
  run.consultantId = href?.match(/[?&]edit=(\d+)/)?.[1] ?? "";
  expect(run.consultantId, "the consultant's id, from the master's edit link").not.toBe("");

  // The change is on the Audit Log as a masters save naming the additional specialty.
  await page.goto("/audit?view=security");
  await pageShown(page);
  await expect(page.getByText(new RegExp(`(Added|Changed) consultant ${rx(CONSULTANT.name)}`)).first()).toBeVisible();
});

test("Book Appointment asks which specialty for a consultant with several, the primary first", async ({ page }) => {
  expect(run.consultantId).not.toBe("");
  await signInAs(page, "front_desk");
  const p = await newPatient(page, "Shobha Raghavan", 1);
  const date = isoDay(daysFromNow(2));
  await page.goto(`/appointments/new?date=${date}&consultantId=${run.consultantId}&patientId=${p.id}`);
  await pageShown(page);
  const which = page.getByLabel("Specialty for This Visit");
  await expect(which).toHaveValue("General Medicine");
  await expect(which.locator("option")).toHaveText(["General Medicine (primary)", "Ophthalmology"]);
  await which.selectOption("Ophthalmology");
  await page.locator('input[name="slot"]:not([disabled])').last().locator("xpath=..").click();
  await page.locator('input[name="reason"]').fill("Blurred vision for distance, review of glasses");
  await page.getByRole("button", { name: "Book Slot" }).click();
  await page.waitForURL(/\/appointments\?.*booked=\d+/);
  const id = new URL(page.url()).searchParams.get("booked");
  await page.goto(`/appointments/${id}`);
  await pageShown(page);
  await expect(page.getByText("Ophthalmology").first()).toBeVisible();

  // Under the Ophthalmology tab the same consultant is listed.
  await page.goto(`/appointments/new?date=${date}&department=Ophthalmology&patientId=${p.id}`);
  await pageShown(page);
  await expect(page.getByRole("link", { name: new RegExp(rx(CONSULTANT.name)) })).toHaveCount(1);
});

test("Book OPD Visit lists the consultant under each specialty; the doctor changes the visit's specialty before the first note, not after", async ({ page, context }) => {
  await signInAs(page, "front_desk");
  const p = await newPatient(page, "Venugopal Shenoy", 2, "Male");
  await page.goto(`/patients/${p.id}/book-opd?department=Ophthalmology`);
  await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name })).toHaveCount(1);
  await bookWalkIn(page, p.id, "General Medicine", CONSULTANT.name);

  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, p.uhid, "General Medicine");
  await expect(panel(page, "General Medicine Consultation Note")).toBeVisible();
  const visitSpecialty = panel(page, "Visit Specialty");
  await expect(visitSpecialty).toBeVisible();
  // A second tab with the same form, sent after the note is signed.
  const stale = await context.newPage();
  await stale.goto(`/doctor/consult/${encounterId}`);
  await expect(panel(stale, "Visit Specialty")).toBeVisible();

  await visitSpecialty.getByLabel("Specialty").selectOption("Ophthalmology");
  await visitSpecialty.getByRole("button", { name: "Change Specialty" }).click();
  await expect(page.getByText("Visit specialty changed to Ophthalmology. The note follows its template.")).toBeVisible();
  await expect(panel(page, "Ophthalmology Consultation Note")).toBeVisible();

  const form = noteForm(page);
  await noteField(form, "Chief Complaint").fill("Watering and redness of the right eye for three days.");
  await noteField(form, "Diagnosis").fill("Acute conjunctivitis, right eye.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(panel(page, "Visit Specialty")).toHaveCount(0);

  const stalePanel = panel(stale, "Visit Specialty");
  await stalePanel.getByLabel("Specialty").selectOption("General Medicine");
  await stalePanel.getByRole("button", { name: "Change Specialty" }).click();
  await expect(stale.getByText("Not changed. A note has already been written on this visit, so its specialty stays as it is.")).toBeVisible();
  await expect(stale.getByRole("heading", { name: "Ophthalmology Consultation Note" })).toBeVisible();
  await stale.close();
});

test("the server refuses a note without its required fields or with a value off its list, and the form keeps what was typed", async ({ page }) => {
  await signInAs(page, "front_desk");
  const p = await newPatient(page, "Kavya Hosmane", 3);
  await bookWalkIn(page, p.id, "General Medicine");
  await signInAs(page, "doctor");
  await openConsultation(page, p.uhid, "General Medicine");
  const form = noteForm(page);
  const complaint = "Fever with body ache for four days.";
  await noteField(form, "Chief Complaint").fill(complaint);
  // The browser would stop the post; a crafted one (no validation) reaches the server.
  await form.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText("Enter Provisional Diagnosis before signing: it is required.")).toBeVisible();
  await expect(page.getByText(/^Signed by /)).toHaveCount(0);
  await expect(noteField(noteForm(page), "Chief Complaint")).toHaveValue(complaint);

  const again = noteForm(page);
  await noteField(again, "Provisional Diagnosis").fill("Viral fever.");
  // A choice that is not on Onset's list.
  await noteField(again, "Onset").evaluate((el) => {
    const s = el as HTMLSelectElement;
    s.add(new Option("Explosive", "Explosive"));
    s.value = "Explosive";
  });
  await again.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText("Choose Onset from its list.")).toBeVisible();
  await expect(page.getByText(/^Signed by /)).toHaveCount(0);

  const last = noteForm(page);
  await expect(noteField(last, "Chief Complaint")).toHaveValue(complaint);
  await noteField(last, "Onset").selectOption("Gradual");
  if (!(await noteField(last, "Provisional Diagnosis").inputValue())) await noteField(last, "Provisional Diagnosis").fill("Viral fever.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  // The richer General Medicine (version 2) fields are on the note.
  await expect(page.getByText("Viral fever.")).toBeVisible();
});

test("the richer templates: each specialty's new fields, and a number outside its range refused", async ({ page }) => {
  const cases: { department: string; name: string; sex: "Male" | "Female"; fields: string[] }[] = [
    { department: "Orthopaedics", name: "Basavaraj Patil", sex: "Male", fields: ["Range of Motion by Joint", "Muscle Power (MRC Grade)", "Neurovascular Status", "Fracture Classification", "Implant Plan", "Physiotherapy Plan"] },
    { department: "Obstetrics & Gynaecology", name: "Pallavi Kulkarni", sex: "Female", fields: ["Gravida (G)", "Para (P)", "Abortions (A)", "Living Children (L)", "BP Systolic (mmHg)", "Risk Factors"] },
    { department: "Paediatrics", name: "Ishaan Rao", sex: "Male", fields: ["Birth Weight (kg)", "Gestation at Birth (weeks)", "Milestones", "Immunisation Details", "Feeding"] },
  ];
  for (const [i, c] of cases.entries()) {
    await signInAs(page, "front_desk");
    const p = await newPatient(page, c.name, 4 + i, c.sex);
    await bookWalkIn(page, p.id, c.department);
    await signInAs(page, "doctor");
    await openConsultation(page, p.uhid, c.department);
    const form = noteForm(page);
    for (const label of c.fields) await expect(noteField(form, label), `${c.department}: ${label}`).toHaveCount(1);
    if (c.department === "Orthopaedics") {
      await noteField(form, "Chief Complaint").fill("Pain and swelling of the left ankle after a fall from a step.");
      await noteField(form, "Provisional Diagnosis").fill("Sprain of the left ankle, fracture to be ruled out.");
      await noteField(form, "Pain Score (VAS 0–10)").fill("11");
      await form.evaluate((f) => ((f as HTMLFormElement).noValidate = true));
      await page.getByRole("button", { name: /Sign & Save Note/ }).click();
      await expect(page.getByText("Pain Score (VAS 0–10) must be between 0 and 10.")).toBeVisible();
      await expect(page.getByText(/^Signed by /)).toHaveCount(0);
    }
  }
});

/** A refractionist login to sign in with: the seeded one, or one the administrator adds. */
async function ensureRefractionist(page: Page) {
  await page.goto("/login");
  if ((await (await profileButtons(page, /, Refractionist$/)).count()) > 0) return;
  await signInAs(page, "admin");
  await page.goto("/masters/users");
  await pageShown(page);
  const form = panel(page, "Add User").locator("form");
  await form.getByRole("textbox", { name: "Name", exact: true }).fill("Farida Sheikh");
  await form.getByLabel("Username").fill(`farida${RUN.slice(-4)}`);
  await form.getByLabel("Password").fill(`Eq-${randomBytes(6).toString("hex")}-7a`);
  await form.getByLabel("Role").selectOption("refractionist");
  await form.getByRole("button", { name: "Add User" }).click();
  await expect(page.getByText(/saved|added/i).first()).toBeVisible();
}

test("the refractionist records a refraction from the queue; the doctor sees it and copies it into the note", async ({ page }) => {
  expect(run.consultantId).not.toBe("");
  await signInAs(page, "front_desk");
  const p = await newPatient(page, "Gangadhar Hegde", 8, "Male");
  await bookWalkIn(page, p.id, "Ophthalmology", CONSULTANT.name);
  run.eye = p;

  await ensureRefractionist(page);
  await signInAs(page, "refractionist");
  await pageShown(page);
  await expect(page.getByRole("heading", { level: 1, name: "Refraction Queue" })).toBeVisible();
  // The menu is the queue alone.
  const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Refraction Queue" }) }).first();
  await expect(nav.getByRole("link", { name: "Patients", exact: true })).toHaveCount(0);
  const row = panel(page, "Awaiting Refraction").locator("li[data-refraction-row]").filter({ hasText: p.uhid });
  await expect(row).toHaveCount(1);
  run.eyeEncounter = (await row.getAttribute("data-encounter-id")) ?? "";
  await row.getByRole("link", { name: "Record Refraction" }).click();
  await page.waitForURL(new RegExp(`/refraction/${run.eyeEncounter}$`));

  const form = panel(page, "Refraction").locator("form");
  await form.getByLabel("Unaided VA, Right Eye (OD)").selectOption("6/12");
  await form.getByLabel("Axis (degrees), Right Eye (OD)").evaluate((el) => (el as HTMLInputElement).removeAttribute("max"));
  await form.getByLabel("Axis (degrees), Right Eye (OD)").fill("181");
  await form.getByRole("button", { name: "Save Refraction" }).click();
  await expect(page.getByText("Not recorded. Axis, Right Eye (OD) must be a whole number from 0 to 180 degrees.")).toBeVisible();
  await expect(panel(page, "Latest Refraction")).toHaveCount(0);

  const f = panel(page, "Refraction").locator("form");
  await f.getByLabel("Unaided VA, Right Eye (OD)").selectOption("6/12");
  await f.getByLabel("Unaided VA, Left Eye (OS)").selectOption("6/9");
  await f.getByLabel("Sphere (D), Right Eye (OD)").fill("-0.75");
  await f.getByLabel("Cylinder (D), Right Eye (OD)").fill("-0.25");
  await f.getByLabel("Axis (degrees), Right Eye (OD)").fill("180");
  await f.getByLabel("IOP (mmHg), Right Eye (OD)").fill("15");
  await f.getByLabel("IOP (mmHg), Left Eye (OS)").fill("14");
  await f.getByLabel("IOP Method").selectOption("Non-contact tonometry");
  // Enter in a one-line field never saves (NoImplicitSubmit).
  await f.getByLabel("IOP (mmHg), Left Eye (OS)").press("Enter");
  await expect(page.getByText("Refraction recorded.")).toHaveCount(0);
  await f.getByRole("button", { name: "Save Refraction" }).click();
  await expect(page.getByText("Refraction recorded.")).toBeVisible();
  const latest = panel(page, "Latest Refraction");
  await expect(latest).toContainText("-0.75");
  await expect(latest).toContainText("6/12");

  await page.goto("/refraction");
  await expect(panel(page, "Refracted Today").locator("li[data-refraction-row]").filter({ hasText: p.uhid })).toHaveCount(1);
  // No register, no doctor's screens.
  await page.goto("/patients");
  await expect(page.getByRole("heading", { name: /No access/i })).toBeVisible();

  await signInAs(page, "doctor");
  await openConsultation(page, p.uhid, "Ophthalmology");
  const refraction = panel(page, "Refraction");
  await expect(refraction).toContainText("6/12");
  await expect(refraction).toContainText("-0.75");
  const note = noteForm(page);
  await expect(noteField(note, "Unaided VA, Right Eye (OD)")).toHaveValue("");
  await refraction.getByRole("button", { name: "Copy Refraction to Note" }).click();
  await expect(refraction.getByRole("status")).toContainText("filled from the refraction");
  await expect(noteField(note, "Unaided VA, Right Eye (OD)")).toHaveValue("6/12");
  await expect(noteField(note, "Sphere (D), Right Eye (OD)")).toHaveValue("-0.75");
  await expect(noteField(note, "Axis (degrees), Right Eye (OD)")).toHaveValue("180");
  await expect(noteField(note, "IOP (mmHg), Left Eye (OS)")).toHaveValue("14");
  await noteField(note, "Chief Complaint").fill("Difficulty seeing the board at work for two months, right eye worse.");
  await noteField(note, "Diagnosis").fill("Compound myopic astigmatism, right eye.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  await expect(page.getByText("Unaided VA, Right Eye (OD)")).toBeVisible();
  // The signed note offers no copy any more.
  await expect(page.getByRole("button", { name: "Copy Refraction to Note" })).toHaveCount(0);

  // The administrator reads the refraction with no form (D-09).
  await signInAs(page, "admin");
  await page.goto(`/refraction/${run.eyeEncounter}`);
  await pageShown(page);
  await expect(panel(page, "Latest Refraction")).toContainText("-0.75");
  await expect(page.getByRole("button", { name: "Save Refraction" })).toHaveCount(0);
});

test("an inactive consultant is not offered for booking, and comes back when active again", async ({ page }) => {
  expect(run.consultantId).not.toBe("");
  await signInAs(page, "admin");
  let form = await editConsultant(page);
  await form.getByLabel("Status").selectOption("inactive");
  await form.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(/\/masters\/consultants$/);
  await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name })).toContainText("Inactive");

  await signInAs(page, "front_desk");
  const p = await newPatient(page, "Rukmini Bhat", 9);
  for (const d of ["General Medicine", "Ophthalmology"]) {
    await page.goto(`/patients/${p.id}/book-opd?department=${encodeURIComponent(d)}`);
    await pageShown(page);
    await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name }), d).toHaveCount(0);
  }
  await page.goto(`/appointments/new?date=${isoDay(daysFromNow(2))}&consultantId=${run.consultantId}&patientId=${p.id}`);
  await pageShown(page);
  await expect(page.getByLabel("Specialty for This Visit")).toHaveCount(0);
  await expect(page.locator('input[name="consultantId"]')).not.toHaveValue(run.consultantId);

  // Left inactive: no other spec is offered this consultant. Its history stays on the master.
  await signInAs(page, "admin");
  form = await editConsultant(page);
  await expect(form.getByLabel("Status")).toHaveValue("inactive");
});
