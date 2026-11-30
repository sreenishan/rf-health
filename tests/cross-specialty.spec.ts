import { expect, test, type Locator, type Page } from "@playwright/test";
import { canAccess, type Role } from "../src/lib/access";
import { ACTION_ROLES, canAct } from "../src/lib/action-roles";
import { ROLE_LABEL } from "../src/lib/constants";
import { fillRemainingRequired, pageShown, panel, rowFor, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  expectNoteStartsEmpty,
  expectNormalOnlyOnClick,
  expectOnPatientRecord,
  loginName,
  noteForm,
  openConsultation,
  orderInvestigation,
  prescribe,
  recordFollowUp,
  registerPatient,
  signInAs,
  signNote,
  type Drug,
  type InvestigationKind,
  type NewPatient,
  type Registered,
} from "./support/journey";

/**
 * The owner's cross-specialty acceptance tests.
 *
 * "Create a new specialty called Cardiology through the admin interface,
 * configure its clinical template, and verify that it works with patient
 * registration, appointments, EMR, prescriptions, investigations, and
 * follow-ups without modifying application code. Surgery must remain
 * unavailable unless an authorized admin enables it."
 *
 * Cardiology is now seeded with its own template (migration 0036), and so is
 * Geriatric Medicine (migration 0037), so this file runs the same acceptance test on
 * Geriatric Medicine, which the seed does not have, and never touches the
 * seeded specialties.
 *
 * 1. Geriatric Medicine, end to end, through the screens only:
 *    - the administrator adds (or reuses) Geriatric Medicine in Masters,
 *      Specialties on the general consultation template with surgery off; a
 *      second "geriatric medicine" is refused (names are unique ignoring
 *      case); its note gets a required number field "MMSE score" (out of 30)
 *      and a list field "Frailty (Clinical Frailty Scale)" (CFS 1 to CFS 9);
 *      a consultant is filed under it in Masters, Consultants;
 *    - the front desk registers a new patient with consent and books a
 *      Geriatric Medicine OPD visit with that consultant today (patient appointments
 *      were retired in feedback Step 2, 17 Nov 2026), and the visit is in the
 *      OPD queue;
 *    - the doctor's Geriatric Medicine note starts empty, asks for its fields
 *      after the template's sections, is refused without the required field
 *      (by the browser, and by the server when the browser check is bypassed)
 *      and, signed with values, shows them and names its signer;
 *    - a prescription, a laboratory test and an imaging study, and a follow-up
 *      from the consultation: the test reaches the lab bench and not
 *      Radiology, the study reaches the Radiology worklist and not the lab
 *      bench, the follow-up is on the follow-up list ready to book, and all of
 *      it is on the patient's record under Geriatric Medicine;
 *    - surgery gating: with surgery off the Geriatric Medicine consultant is not
 *      offered as a surgeon and a forged plan naming them is refused with
 *      nothing written; the doctor cannot reach Masters, Specialties, and a
 *      Specialties form sent by the doctor from a stale administrator screen
 *      changes nothing; once the administrator turns surgery on, the consultant
 *      is offered and a case is planned and sent for review; the administrator
 *      is not offered the fitness decision, and a decision sent as the
 *      administrator from a doctor's screen is refused; surgery is turned off
 *      again in `finally` and the consultant is no longer offered.
 * 2. The same core journey (new patient, visit, note in the specialty's
 *    template, prescription, an investigation, follow-up) in General Medicine,
 *    Paediatrics, Orthopaedics and Obstetrics & Gynaecology. Planning surgery
 *    offers the visit's consultant for the two specialties that perform surgery
 *    and no consultant of the two that do not.
 * 3. Role permissions on the new screens (/follow-ups, /surgeries,
 *    /surgeries/new, /masters/specialties) for every role, against the matrix
 *    in src/lib/access.ts (checked without a browser first), and only a doctor
 *    is offered the fitness decision on a case under review.
 *
 * Tenant isolation does not apply: RF Health runs one hospital per deployment,
 * with no tenants, so there is no cross-tenant case to test. Row-level security
 * and grants on the new tables are verified separately by the migration dry run.
 *
 * Independent of the specs that run before it on the same database: every
 * visit is for a patient this file registers (a new mobile number per run), so
 * no same-day booking rule is met and no "Book second visit" confirmation is
 * expected; any such question fails the test instead of being confirmed.
 * Geriatric Medicine and its consultant are reused when they already exist.
 *
 * Restores what it changes: Geriatric Medicine's template, status and surgery setting,
 * and its two note fields, are put back as this run found them (a field that
 * did not exist is left inactive: fields are never deleted), whatever fails.
 * The surgery cases it plans are cancelled.
 *
 * WRITES DATA, like the demo journey: seven patients, six OPD visits, five signed notes, prescriptions, orders, follow-ups and two
 * cancelled surgery cases per run. Reset the demo afterwards for a clean demo.
 */

/* ════════════════════════════════════════════════════════════════════════════
 * Masters, Specialties
 * ════════════════════════════════════════════════════════════════════════════ */

const SPECIALTY = "Geriatric Medicine";
const GENERIC_TEMPLATE = "General Consultation Note (any specialty)";
/** The heading a note written in the general consultation template carries. */
const GENERIC_TITLE = "General Consultation Note";
const CONSULTANT = {
  name: "Dr. Anand Venugopal",
  qualification: "MBBS, MD (General Medicine), DM (Geriatric Medicine)",
  regNo: "SMC/61318",
};

type FieldSpec = { label: string; type: string; unit?: string; options?: string[]; required: boolean };
const MMSE: FieldSpec = { label: "MMSE score", type: "Number", unit: "out of 30", required: true };
const FRAILTY: FieldSpec = {
  label: "Frailty (Clinical Frailty Scale)",
  type: "List (choose one)",
  options: ["CFS 1", "CFS 2", "CFS 3", "CFS 4", "CFS 5", "CFS 6", "CFS 7", "CFS 8", "CFS 9"],
  required: false,
};

function specialtyRow(page: Page, name: string): Locator {
  return panel(page, /^Specialties \(/)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name, exact: true }) });
}

/** A specialty's Surgery column: "Performs surgery" or "No". */
function surgeryCell(page: Page, name: string): Locator {
  return specialtyRow(page, name).getByRole("cell").nth(2);
}

/** The specialty's edit form in Masters, Specialties (as the administrator). */
async function openSpecialtyEdit(page: Page, name: string): Promise<Locator> {
  await page.goto("/masters/specialties");
  await pageShown(page);
  await page.getByRole("link", { name: `Edit ${name}`, exact: true }).click();
  // UI-38: an Edit link jumps to the form (#edit-form).
  await page.waitForURL(/\/masters\/specialties\?edit=\d+(?:#edit-form)?$/);
  return panel(page, `Edit ${name}`).locator("form");
}

/** Turn a specialty's "Performs surgery" on or off (as the administrator). */
async function setSurgery(page: Page, name: string, on: boolean) {
  const form = await openSpecialtyEdit(page, name);
  await form.getByLabel(/^Performs surgery/).setChecked(on);
  await form.getByRole("button", { name: "Save Changes" }).click();
  await page.waitForURL(/\/masters\/specialties$/);
  await expect(surgeryCell(page, name)).toHaveText(on ? "Performs surgery" : "No");
}

function fieldRow(page: Page, label: string): Locator {
  return panel(page, `${SPECIALTY} Note Fields`)
    .getByRole("row")
    .filter({ has: page.getByRole("cell", { name: label, exact: true }) });
}

type FieldState = "absent" | "active" | "inactive";

async function fieldState(page: Page, label: string): Promise<FieldState> {
  const row = fieldRow(page, label);
  if ((await row.count()) === 0) return "absent";
  return /\bInactive\b/.test(await row.innerText()) ? "inactive" : "active";
}

/** Add the field, or bring back the one an earlier run left, as `spec` says. */
async function ensureField(page: Page, spec: FieldSpec) {
  await openSpecialtyEdit(page, SPECIALTY);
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

/** Activate or deactivate an existing Geriatric Medicine field; nothing when it is absent or already so. */
async function setFieldActive(page: Page, label: string, active: boolean) {
  await openSpecialtyEdit(page, SPECIALTY);
  const state = await fieldState(page, label);
  if (state === "absent" || (state === "active") === active) return;
  await page.getByRole("link", { name: `Edit field ${label}`, exact: true }).click();
  await page.waitForURL(/&field=sf_/);
  const form = panel(page, `Edit Field: ${label}`).locator("form");
  await form.getByLabel("Status").selectOption(active ? "active" : "inactive");
  await form.getByRole("button", { name: "Save Field" }).click();
  await page.waitForURL(/\/masters\/specialties\?edit=\d+$/);
  expect(await fieldState(page, label)).toBe(active ? "active" : "inactive");
}

/** The heading of a note written in the template the master names (its Note Template column). */
function noteTitle(templateLabel: string): string {
  if (templateLabel === GENERIC_TEMPLATE || templateLabel.startsWith("Not available")) return GENERIC_TITLE;
  return templateLabel;
}

/* ════════════════════════════════════════════════════════════════════════════
 * 1 · Geriatric Medicine, added by the administrator
 * ════════════════════════════════════════════════════════════════════════════ */

const GERIATRIC_PATIENT: NewPatient = {
  name: "Venkatesh Subramanian",
  age: "78",
  sex: "Male",
  phone: `91${RUN}`,
  address: "Flat 7, Saraswati Apartments, Karve Road, Pune 411004",
};
const GERIATRIC_NOTE = {
  complaint: "Increasing forgetfulness over a year, getting lost in the neighbourhood, and a fall last week.",
  diagnosis: "Major neurocognitive disorder, probably Alzheimer type, with frailty and a recent fall.",
};
const GERIATRIC_DRUG: Drug = {
  name: "Tab. Donepezil 5 mg",
  dose: "1 tab",
  frequency: "0-0-1",
  duration: "1 month",
  quantity: "30",
};
const GERIATRIC_FOLLOW_UP = "Geriatric Medicine review with the thyroid profile and CT brain reports.";
const PROCEDURE = "Knee joint aspiration and steroid injection, right knee";
const DECISION_NOTES = "Fit for joint aspiration under local anaesthesia; anticoagulation reviewed, delirium precautions advised.";
const CANCEL_REASON = "Patient chose medical management after counselling.";

test.describe("Geriatric Medicine, added by an administrator without code changes", () => {
  test.describe.configure({ mode: "serial" });

  /** Geriatric Medicine as this run found it, put back in afterAll. Null until the first test reads it. */
  let original: {
    existed: boolean;
    templateKey?: string;
    active?: boolean;
    performsSurgery?: boolean;
    fields: Record<string, FieldState>;
  } | null = null;

  /** Carried from test to test, in order. */
  const run = {
    consultantId: "",
    patient: null as Registered | null,
    encounterId: "",
    doctorName: "",
    labTest: "",
    study: "",
    history: "",
    followUpId: "",
  };

  test.afterAll(async ({ browser }, testInfo) => {
    if (!original) return;
    const before = original;
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    try {
      await signInAs(page, "admin");
      await page.goto("/masters/specialties");
      await pageShown(page);
      if ((await page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true }).count()) === 0) return;

      // A field this run added is left inactive: fields are never deleted.
      for (const [label, state] of Object.entries(before.fields)) {
        await setFieldActive(page, label, state === "active");
      }

      const form = await openSpecialtyEdit(page, SPECIALTY);
      if (before.templateKey) await form.getByLabel("Note template").selectOption(before.templateKey);
      await form.getByLabel("Status").selectOption(before.active === false ? "inactive" : "active");
      await form.getByLabel(/^Performs surgery/).setChecked(before.performsSurgery === true);
      await form.getByRole("button", { name: "Save Changes" }).click();
      await page.waitForURL(/\/masters\/specialties$/);
      await expect(surgeryCell(page, SPECIALTY)).toHaveText(before.performsSurgery ? "Performs surgery" : "No");
    } finally {
      await context.close();
    }
  });

  test("the administrator sets up Geriatric Medicine in Masters: template, note fields, a consultant, surgery off", async ({
    page,
  }) => {
    await signInAs(page, "admin");

    await test.step("Geriatric Medicine, active, on the general consultation template, not performing surgery", async () => {
      await page.goto("/masters/specialties");
      await pageShown(page);
      const edit = page.getByRole("link", { name: `Edit ${SPECIALTY}`, exact: true });
      const existed = (await edit.count()) > 0;
      let form: Locator;
      if (existed) {
        form = await openSpecialtyEdit(page, SPECIALTY);
        original = {
          existed: true,
          templateKey: await form.getByLabel("Note template").inputValue(),
          active: (await form.getByLabel("Status").inputValue()) === "active",
          performsSurgery: await form.getByLabel(/^Performs surgery/).isChecked(),
          fields: {},
        };
      } else {
        original = { existed: false, fields: {} };
        form = panel(page, "Add Specialty").locator("form");
        await form.getByRole("textbox", { name: "Name", exact: true }).fill(SPECIALTY);
      }
      await form.getByLabel("Note template").selectOption({ label: GENERIC_TEMPLATE });
      await form.getByLabel("Status").selectOption("active");
      await form.getByLabel(/^Performs surgery/).uncheck();
      await form.getByRole("button", { name: existed ? "Save Changes" : "Add Specialty" }).click();
      await page.waitForURL(/\/masters\/specialties$/);

      const row = specialtyRow(page, SPECIALTY);
      await expect(row).toContainText(GENERIC_TEMPLATE);
      await expect(row).toContainText("Active");
      await expect(surgeryCell(page, SPECIALTY)).toHaveText("No");
    });

    await test.step("the same name in another case is refused, and nothing is added", async () => {
      const add = panel(page, "Add Specialty").locator("form");
      await add.getByRole("textbox", { name: "Name", exact: true }).fill(SPECIALTY.toLowerCase());
      await add.getByRole("button", { name: "Add Specialty" }).click();
      await expect(page.getByText(`A specialty named "${SPECIALTY}" already exists.`).first()).toBeVisible();
      await page.goto("/masters/specialties");
      await pageShown(page);
      await expect(
        panel(page, /^Specialties \(/).getByRole("cell", { name: new RegExp(`^${SPECIALTY}$`, "i") })
      ).toHaveCount(1);
    });

    await test.step("its note asks for a required MMSE score (out of 30) and an optional frailty scale", async () => {
      await openSpecialtyEdit(page, SPECIALTY);
      for (const f of [MMSE, FRAILTY]) original!.fields[f.label] = await fieldState(page, f.label);

      await ensureField(page, MMSE);
      await ensureField(page, FRAILTY);
      await expect(fieldRow(page, MMSE.label)).toContainText("Number, out of 30");
      await expect(fieldRow(page, MMSE.label)).toContainText("Required");
      await expect(fieldRow(page, FRAILTY.label)).toContainText(`List (choose one): ${FRAILTY.options!.join(", ")}`);
      await expect(fieldRow(page, FRAILTY.label)).toContainText("Optional");
    });

    await test.step("a consultant is filed under Geriatric Medicine in Masters, Consultants", async () => {
      await page.goto("/masters/consultants");
      await pageShown(page);
      const edit = page.getByRole("link", { name: `Edit ${CONSULTANT.name}`, exact: true });
      const exists = (await edit.count()) > 0;
      if (exists) {
        await edit.click();
        // The Edit link jumps to the form (UI-38).
        await page.waitForURL(/\/masters\/consultants\?edit=\d+(?:#edit-form)?$/);
      }
      const form = panel(page, exists ? `Edit ${CONSULTANT.name}` : "Add Consultant").locator("form");
      // The new specialty is offered as a department, with no code change.
      await expect(form.getByLabel("Department").locator("option", { hasText: SPECIALTY })).toHaveCount(1);
      await form.getByRole("textbox", { name: "Name", exact: true }).fill(CONSULTANT.name);
      await form.getByLabel("Department").selectOption(SPECIALTY);
      await form.getByLabel("Qualification").fill(CONSULTANT.qualification);
      await form.getByLabel("Registration No.").fill(CONSULTANT.regNo);
      await form.getByRole("button", { name: exists ? "Save Changes" : "Add Consultant" }).click();
      await page.waitForURL(/\/masters\/consultants$/);
      await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name })).toContainText(SPECIALTY);

      const href = await page.getByRole("link", { name: `Edit ${CONSULTANT.name}`, exact: true }).getAttribute("href");
      run.consultantId = href?.match(/[?&]edit=(\d+)/)?.[1] ?? "";
      expect(run.consultantId, "the consultant's id, from the master's edit link").not.toBe("");

      await page.goto("/masters/specialties");
      await pageShown(page);
      await expect(specialtyRow(page, SPECIALTY).getByRole("cell").nth(4)).not.toHaveText("0");
    });
  });

  test("the front desk registers a patient with consent and brings them to a Geriatric Medicine visit", async ({ page }) => {
    expect(run.consultantId, "the set-up test ran first").not.toBe("");
    await signInAs(page, "front_desk");

    const patient = await test.step("a new patient, with consent recorded", () =>
      registerPatient(page, GERIATRIC_PATIENT)
    );
    run.patient = patient;

    await test.step("Geriatric Medicine and its consultant are offered for booking", async () => {
      await page.goto(`/patients/${patient.id}/book-opd`);
      await expect(page.getByRole("link", { name: SPECIALTY, exact: true })).toBeVisible();
      await page.getByRole("link", { name: SPECIALTY, exact: true }).click();
      await expect(page.getByRole("link", { name: SPECIALTY, exact: true })).toHaveAttribute("aria-current", "true");
      await expect(page.getByRole("row").filter({ hasText: CONSULTANT.name })).not.toHaveCount(0);
    });

    // Patient appointments were retired (feedback Step 2, 17 Nov 2026): the visit is booked from Book OPD Visit.
    await test.step("an OPD visit today with the Geriatric Medicine consultant", async () => {
      await bookWalkIn(page, patient.id, SPECIALTY, CONSULTANT.name);
    });

    await test.step("the visit is in today's OPD queue under Geriatric Medicine", async () => {
      await page.goto("/opd");
      const row = rowFor(page, patient.uhid);
      await expect(row).toHaveCount(1);
      await expect(row).toContainText(SPECIALTY);
      await expect(row).toContainText(CONSULTANT.name);
    });
  });

  test("the doctor's Geriatric Medicine note: empty to start, its fields after the template, the required one enforced", async ({
    page,
  }) => {
    const patient = run.patient;
    expect(patient, "the booking test ran first").toBeTruthy();
    run.doctorName = await loginName(page, "doctor");
    await signInAs(page, "doctor");
    run.encounterId = await openConsultation(page, patient!.uhid, SPECIALTY);
    await expect(page.getByText(`${SPECIALTY} · Consultant ${CONSULTANT.name}`).first()).toBeVisible();

    const notePanel = panel(page, GENERIC_TITLE);
    const form = noteForm(page);
    const mmse = () => noteForm(page).getByLabel(`${MMSE.label} (${MMSE.unit})`);
    const frailty = () => noteForm(page).getByLabel(FRAILTY.label);

    await test.step("the template's sections come first, then Geriatric Medicine's own fields", async () => {
      await expect(page.getByRole("heading", { name: GENERIC_TITLE, exact: true })).toBeVisible();
      const headings = await form.locator("section > h3").allTextContents();
      expect(headings.length, "the template's sections and Geriatric Medicine's").toBeGreaterThan(1);
      expect(headings[headings.length - 1]).toBe(SPECIALTY);
      await expect(mmse()).toHaveAttribute("required", "");
      await expect(frailty()).toBeVisible();
    });

    await test.step("nothing is filled in before the doctor writes it", async () => {
      await expectNoteStartsEmpty(form);
      // The general template offers no Normal findings; if one did, it would fill only on a click.
      await expectNormalOnlyOnClick(form);
    });

    await test.step("signing without the required field is refused, by the browser and by the server", async () => {
      await form.locator('[name="f_chief_complaint"]').fill(GERIATRIC_NOTE.complaint);
      await form.locator('[name="f_provisional_diagnosis"]').fill(GERIATRIC_NOTE.diagnosis);
      await frailty().selectOption("CFS 5");
      expect(await mmse().evaluate((el) => (el as HTMLInputElement).validity.valueMissing)).toBe(true);

      await form.evaluate((el) => {
        (el as HTMLFormElement).noValidate = true;
      });
      await page.getByRole("button", { name: /Sign & Save Note/ }).click();
      await expect(
        page.getByText(`Enter ${MMSE.label} before signing: it is required in ${SPECIALTY} notes.`).first()
      ).toBeVisible();
      await expect(notePanel.getByText("Unsigned draft")).toBeVisible();
      // Nothing was signed, and the note comes back as it was typed.
      await expect(page.getByText(/^Signed by /)).toHaveCount(0);
      await expect(noteForm(page).locator('[name="f_provisional_diagnosis"]')).toHaveValue(GERIATRIC_NOTE.diagnosis);
      await expect(frailty()).toHaveValue("CFS 5");
    });

    await test.step("signed with the values, the note shows them and who signed it", async () => {
      await mmse().fill("18");
      await signNote(page, run.doctorName);
      const signed = panel(page, GENERIC_TITLE);
      await expect(signed.getByRole("heading", { name: SPECIALTY, exact: true })).toBeVisible();
      await expect(signed.locator("dt", { hasText: MMSE.label })).toBeVisible();
      await expect(signed.locator("dd", { hasText: /^18 out of 30$/ })).toBeVisible();
      await expect(signed.locator("dt", { hasText: FRAILTY.label })).toBeVisible();
      await expect(signed.locator("dd", { hasText: /^CFS 5$/ })).toBeVisible();
      await expect(signed).toContainText(GERIATRIC_NOTE.diagnosis);
    });
  });

  test("the doctor prescribes, orders a lab test and an imaging study, and recommends a follow-up", async ({
    page,
  }) => {
    expect(run.encounterId, "the note test ran first").not.toBe("");
    await signInAs(page, "doctor");
    await page.goto(`/doctor/consult/${run.encounterId}`);

    await test.step("a drug on the prescription", () => prescribe(page, GERIATRIC_DRUG));
    run.labTest = await test.step("a laboratory test", () => orderInvestigation(page, "lab", /Thyroid Profile/i));
    run.history = `Progressive memory loss for a year with a fall last week; rule out subdural haematoma. OP visit ${run.encounterId}.`;
    run.study = await test.step("an imaging study, with the clinical history", () =>
      orderInvestigation(page, "imaging", /CT Brain/i, run.history)
    );
    await expect(panel(page, /^Investigations$/)).toContainText("2 ordered");
    run.followUpId = await test.step("a follow-up in 30 days", () => recordFollowUp(page, "30", GERIATRIC_FOLLOW_UP));
  });

  test("the orders reach the lab bench and Radiology; all of it is on the record and the follow-up list", async ({
    page,
  }) => {
    const patient = run.patient;
    expect(patient, "the booking test ran first").toBeTruthy();
    expect(run.followUpId, "the orders test ran first").not.toBe("");
    const uhid = patient!.uhid;

    await test.step("the laboratory test is on the lab bench, the imaging study is not", async () => {
      await signInAs(page, "lab");
      const rows = page.getByRole("row").filter({ hasText: uhid });
      await expect(rows.filter({ hasText: run.labTest })).toHaveCount(1);
      await expect(rows.filter({ hasText: run.study })).toHaveCount(0);
    });

    await test.step("the imaging study is on the Radiology worklist, the laboratory test is not", async () => {
      await signInAs(page, "radiology");
      const study = page.getByRole("row").filter({ hasText: uhid }).filter({ hasText: run.history });
      await expect(study).toHaveCount(1);
      await expect(study).toContainText(run.study);
      await expect(page.getByRole("row").filter({ hasText: uhid }).filter({ hasText: run.labTest })).toHaveCount(0);
    });

    await test.step("the follow-up is on the front desk's follow-up list, ready to book", async () => {
      await signInAs(page, "front_desk");
      await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(uhid)}`);
      const row = page.getByRole("row").filter({ has: page.locator(`a[href="/follow-ups/${run.followUpId}"]`) });
      await expect(row).toBeVisible();
      await expect(row).toContainText(GERIATRIC_FOLLOW_UP);
      await expect(row).toContainText(CONSULTANT.name);
      await expect(row).toContainText("Recommended");
      // Ready to book: since feedback Step 2 the follow-up is attended by an OPD visit, offered on its own page.
      await page.goto(`/follow-ups/${run.followUpId}`);
      await expect(page.getByRole("link", { name: "Book OPD Visit" })).toBeVisible();
    });

    await test.step("the patient record has the visit, the drug, both investigations and the follow-up", async () => {
      await expectOnPatientRecord(page, patient!.id, {
        department: SPECIALTY,
        consultantName: CONSULTANT.name,
        drug: GERIATRIC_DRUG.name,
        investigation: { kind: "lab", name: run.labTest },
        followUpInstructions: GERIATRIC_FOLLOW_UP,
      });
      await page.goto(`/patients/${patient!.id}?tab=investigations`);
      await expect(panel(page, /^Imaging$/).getByRole("row").filter({ hasText: run.study })).toHaveCount(1);
    });
  });

  test("surgery stays unavailable for Geriatric Medicine until an administrator enables it; the decision stays a doctor's", async ({
    page,
    context,
  }) => {
    const patient = run.patient;
    expect(patient, "the booking test ran first").toBeTruthy();
    expect(run.consultantId).not.toBe("");
    const patientId = patient!.id;
    const surgeonOption = `${CONSULTANT.name} · ${SPECIALTY}`;
    let caseUrl = "";

    try {
      await test.step("with surgery off, the doctor is not offered the Geriatric Medicine consultant", async () => {
        await signInAs(page, "doctor");
        await page.goto(`/surgeries/new?patientId=${patientId}`);
        const surgeon = page.getByLabel("Surgeon");
        await expect(surgeon).toBeVisible();
        await expect(surgeon.locator("option", { hasText: CONSULTANT.name })).toHaveCount(0);
        await expect(surgeon.locator("option", { hasText: `· ${SPECIALTY}` })).toHaveCount(0);
      });

      await test.step("a forged plan naming the Geriatric Medicine consultant is refused, and nothing is written", async () => {
        await page.getByLabel("Procedure").fill(PROCEDURE);
        await page.getByLabel("Surgeon").evaluate(
          (el, o) => {
            const select = el as HTMLSelectElement;
            select.add(new Option(o.text, o.id));
            select.value = o.id;
          },
          { id: run.consultantId, text: surgeonOption }
        );
        await page.getByRole("button", { name: "Plan Surgery" }).click();
        await expect(
          page
            .getByText(
              `Not planned. ${SPECIALTY} is not currently set up to perform surgery. An administrator can turn it on in Masters, Specialties.`
            )
            .first()
        ).toBeVisible();
        await expect(page).toHaveURL(new RegExp(`/surgeries/new\\?patientId=${patientId}$`));
        await page.goto(`/patients/${patientId}?tab=surgeries`);
        await expect(page.getByText(PROCEDURE)).toHaveCount(0);
      });

      await test.step("the doctor cannot reach Masters, Specialties, nor change the setting from a stale screen", async () => {
        await page.goto("/masters/specialties");
        await pageShown(page);
        // Refused in place by the shell (the address stays), or sent to /no-access.
        await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
        // UI-38: the section's own title is the page heading.
        await expect(page.getByRole("heading", { level: 1, name: "Specialties" })).toHaveCount(0);

        // The administrator's Geriatric Medicine form is open; then this browser signs
        // in as the doctor, and the form is sent with surgery ticked.
        await signInAs(page, "admin");
        const form = await openSpecialtyEdit(page, SPECIALTY);
        const other = await context.newPage();
        await signInAs(other, "doctor");
        await other.close();
        await form.getByLabel(/^Performs surgery/).check();
        await form.getByRole("button", { name: "Save Changes" }).click();
        // Refused: back to a screen the doctor may not open, or the refusal itself.
        await expect(
          page
            .getByRole("heading", { name: "No access to this screen" })
            .or(page.getByText("Your role does not allow that action.", { exact: true }))
            .first()
        ).toBeVisible();

        await signInAs(page, "admin");
        await page.goto("/masters/specialties");
        await pageShown(page);
        await expect(surgeryCell(page, SPECIALTY), "the doctor's form changed nothing").toHaveText("No");
      });

      await test.step("the administrator turns surgery on for Geriatric Medicine", async () => {
        await setSurgery(page, SPECIALTY, true);
      });

      await test.step("now the doctor is offered the Geriatric Medicine consultant, plans a case and sends it for review", async () => {
        await signInAs(page, "doctor");
        await page.goto(`/patients/${patientId}`);
        await page.getByRole("link", { name: "Plan Surgery" }).first().click();
        await page.waitForURL(new RegExp(`/surgeries/new\\?patientId=${patientId}$`));
        const surgeon = page.getByLabel("Surgeon");
        await expect(surgeon.locator("option", { hasText: surgeonOption })).toHaveCount(1);
        await page.getByLabel("Procedure").fill(PROCEDURE);
        await surgeon.selectOption({ label: surgeonOption });
        await page.getByRole("button", { name: "Plan Surgery" }).click();
        await page.waitForURL(/\/surgeries\/\d+$/);
        caseUrl = new URL(page.url()).pathname;
        await expect(page.getByRole("heading", { name: PROCEDURE })).toBeVisible();
        await expect(page.getByText(/^Surgery planned as tentative\./).first()).toBeVisible();
        await page.getByRole("button", { name: "Send for Review" }).click();
        await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
        await expect(page.getByRole("button", { name: "Record Decision" })).toBeVisible();
      });

      await test.step("the administrator is not offered the decision, and one sent as the administrator is refused", async () => {
        // The doctor fills the decision in...
        const decision = panel(page, "Record Decision");
        await decision.getByRole("radio", { name: /^Fit for surgery/ }).check();
        await decision.getByLabel("Decision notes").fill(DECISION_NOTES);

        // ...then this browser signs in as the administrator, who is not offered it.
        const other = await context.newPage();
        await signInAs(other, "admin");
        await other.goto(caseUrl);
        await expect(other.getByRole("heading", { name: PROCEDURE })).toBeVisible();
        await expect(other.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
        await expect(other.getByRole("radio")).toHaveCount(0);
        // D-09: no move on the case at all; it is shown for reference.
        await expect(other.getByText("Doctors review, schedule, complete or cancel surgery cases.")).toBeVisible();
        await other.close();

        // The doctor's screen, now sent as the administrator, is refused by the
        // role check (the decision is clinical, D-09).
        await page.getByRole("button", { name: "Record Decision" }).click();
        await expect(page.getByText("Your role does not allow that action.", { exact: true }).first()).toBeVisible();
        await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
        await expect(panel(page, "Status History")).toContainText("Under review");
        await expect(panel(page, "Status History")).not.toContainText(DECISION_NOTES);
      });

      await test.step("the doctor cancels the case", async () => {
        await signInAs(page, "doctor");
        await page.goto(caseUrl);
        await page.getByLabel("Reason for cancelling").fill(CANCEL_REASON);
        await page.getByRole("button", { name: "Cancel Surgery" }).click();
        await expect(page.getByText("Surgery cancelled.", { exact: true }).first()).toBeVisible();
      });
    } finally {
      await signInAs(page, "admin");
      await setSurgery(page, SPECIALTY, false);
    }

    await test.step("with surgery off again, the Geriatric Medicine consultant is no longer offered", async () => {
      await signInAs(page, "doctor");
      await page.goto(`/surgeries/new?patientId=${patientId}`);
      await expect(page.getByLabel("Surgeon").locator("option", { hasText: CONSULTANT.name })).toHaveCount(0);
    });
  });
});

/* ════════════════════════════════════════════════════════════════════════════
 * 2 · The core journey in each shipped specialty
 * ════════════════════════════════════════════════════════════════════════════ */

type Journey = {
  specialty: string;
  /** The owner's configuration (Masters, Specialties): does it perform surgery? */
  surgical: boolean;
  /** Its template offers Normal findings, so the click-only check must run. */
  offersNormal: boolean;
  patient: NewPatient;
  complaint: string;
  diagnosis: string;
  drug: Drug;
  investigation: { kind: InvestigationKind; prefer: RegExp; history?: string };
  followUp: { dueIn: "7" | "14" | "30"; instructions: string };
};

const JOURNEYS: Journey[] = [
  {
    specialty: "General Medicine",
    surgical: false,
    offersNormal: true,
    patient: {
      name: "Lakshmi Narasimhan",
      age: "49",
      sex: "Female",
      phone: `92${RUN}`,
      address: "House 22, Gandhi Nagar, Yerawada, Pune 411006",
    },
    complaint: "Increased thirst and passing urine often for three months, with a weight loss of about 4 kg.",
    diagnosis: "Type 2 diabetes mellitus, newly detected; to be confirmed on HbA1c.",
    drug: { name: "Tab. Metformin 500mg", dose: "1 tab", frequency: "1-0-1", duration: "1 month", quantity: "60" },
    investigation: { kind: "lab", prefer: /HbA1c/i },
    followUp: { dueIn: "14", instructions: "Review with the HbA1c report and a week of fasting sugar readings." },
  },
  {
    specialty: "Paediatrics",
    surgical: false,
    offersNormal: false,
    patient: {
      name: "Aarav Kulkarni",
      age: "6",
      sex: "Male",
      phone: `93${RUN}`,
      address: "B-304, Sai Residency, Baner, Pune 411045",
    },
    complaint: "Fever for two days with a running nose and dry cough; feeding well.",
    diagnosis: "Acute upper respiratory tract infection.",
    drug: { name: "Syp. Paracetamol 250mg/5ml", dose: "5 ml", frequency: "SOS", duration: "3 days", quantity: "1" },
    investigation: { kind: "lab", prefer: /Complete Blood/i },
    followUp: { dueIn: "7", instructions: "Review if the fever lasts beyond three days, with the blood count report." },
  },
  {
    specialty: "Orthopaedics",
    surgical: true,
    offersNormal: false,
    patient: {
      name: "Ramesh Gowda Patil",
      age: "42",
      sex: "Male",
      phone: `94${RUN}`,
      address: "Plot 9, Shivaji Colony, Hadapsar, Pune 411028",
    },
    complaint: "Pain and swelling of the right ankle since twisting it on a step yesterday; walks with pain.",
    diagnosis: "Lateral ligament sprain, right ankle; fracture to be excluded on X-ray.",
    drug: { name: "Tab. Aceclofenac 100 mg", dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: "10" },
    investigation: {
      kind: "imaging",
      prefer: /X-Ray Limb/i,
      history: "Inversion injury of the right ankle yesterday, tender over the lateral malleolus.",
    },
    followUp: { dueIn: "14", instructions: "Review with the X-ray; ankle exercises once the swelling settles." },
  },
  {
    specialty: "Obstetrics & Gynaecology",
    surgical: true,
    offersNormal: true,
    patient: {
      name: "Divya Shetty",
      age: "27",
      sex: "Female",
      phone: `95${RUN}`,
      address: "Flat 12, Green Meadows, Wakad, Pune 411057",
    },
    complaint: "Missed period for eight weeks with a positive home pregnancy test; mild nausea in the mornings.",
    diagnosis: "Intrauterine pregnancy of about eight weeks by dates, for a dating scan.",
    drug: { name: "Tab. Folic Acid 5mg", dose: "1 tab", frequency: "1-0-0", duration: "1 month", quantity: "30" },
    investigation: {
      kind: "imaging",
      prefer: /Ultrasound/i,
      history: "Eight weeks of amenorrhoea with a positive urine pregnancy test; dating scan.",
    },
    followUp: { dueIn: "30", instructions: "Antenatal review with the scan report and blood group." },
  },
];

test.describe("the core journey in each shipped specialty", () => {
  for (const j of JOURNEYS) {
    test(`${j.specialty}: registration, visit, note in its template, prescription, investigation, follow-up`, async ({
      page,
    }) => {
      let title = "";
      await test.step("the master: active, its note template, and the owner's surgery setting", async () => {
        await signInAs(page, "admin");
        await page.goto("/masters/specialties");
        await pageShown(page);
        const row = specialtyRow(page, j.specialty);
        await expect(row).toHaveCount(1);
        await expect(row).toContainText("Active");
        title = noteTitle((await row.getByRole("cell").nth(1).innerText()).trim());
        await expect(
          surgeryCell(page, j.specialty),
          `${j.specialty} ${j.surgical ? "performs" : "does not perform"} surgery`
        ).toHaveText(j.surgical ? "Performs surgery" : "No");
      });

      await signInAs(page, "front_desk");
      const patient = await test.step("a new patient, with consent recorded", () => registerPatient(page, j.patient));
      const visit = await test.step(`a walk-in ${j.specialty} visit`, () =>
        bookWalkIn(page, patient.id, j.specialty)
      );

      const doctor = await loginName(page, "doctor");
      await signInAs(page, "doctor");
      await openConsultation(page, patient.uhid, j.specialty);
      await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
      const form = noteForm(page);

      await test.step("the note starts empty; Normal fills a field only when clicked", async () => {
        await expectNoteStartsEmpty(form);
        const normal = await expectNormalOnlyOnClick(form);
        if (j.offersNormal) expect(normal, `the ${title} offers Normal findings`).not.toBeNull();
      });

      await test.step("the doctor writes and signs it", async () => {
        await form.locator('[name="f_chief_complaint"]').fill(j.complaint);
        await form.locator('[name="f_provisional_diagnosis"]').fill(j.diagnosis);
        // Any field an administrator made required for this specialty.
        await fillRemainingRequired(form, j.complaint);
        await signNote(page, doctor);
        await expect(panel(page, title)).toContainText(j.diagnosis);
      });

      let investigation = "";
      await test.step("a prescription, an investigation and a follow-up", async () => {
        await prescribe(page, j.drug);
        investigation = await orderInvestigation(page, j.investigation.kind, j.investigation.prefer, j.investigation.history);
        await recordFollowUp(page, j.followUp.dueIn, j.followUp.instructions);
      });

      await test.step("all of it is on the patient record and the follow-up list", async () => {
        await expectOnPatientRecord(page, patient.id, {
          department: j.specialty,
          consultantName: visit.consultantName,
          drug: j.drug.name,
          investigation: { kind: j.investigation.kind, name: investigation },
          followUpInstructions: j.followUp.instructions,
        });
        await page.goto(`/follow-ups?view=all&q=${encodeURIComponent(patient.uhid)}`);
        const row = page.getByRole("row").filter({ hasText: j.followUp.instructions });
        await expect(row).toHaveCount(1);
        await expect(row).toContainText(visit.consultantName);
      });

      await test.step(
        j.surgical
          ? "planning surgery offers this visit's consultant"
          : "planning surgery offers no consultant of this specialty",
        async () => {
          await page.goto(`/surgeries/new?patientId=${patient.id}`);
          const surgeon = page.getByLabel("Surgeon");
          await expect(surgeon).toBeVisible();
          if (j.surgical) {
            await expect(surgeon.locator("option", { hasText: `${visit.consultantName} · ${j.specialty}` })).toHaveCount(1);
            // Today's visit is the one the case is filed against, unless the doctor changes it.
            await expect(page.getByLabel("Visit or admission").locator("option:checked")).toContainText(j.specialty);
          } else {
            await expect(surgeon.locator("option", { hasText: `· ${j.specialty}` })).toHaveCount(0);
          }
        }
      );
    });
  }
});

/* ════════════════════════════════════════════════════════════════════════════
 * 3 · Role permissions on the new screens
 * ════════════════════════════════════════════════════════════════════════════ */

const ROLES: Role[] = [
  "front_desk",
  "doctor",
  "nurse",
  "billing",
  "lab",
  "radiology",
  "pharmacy",
  "insurance",
  "mrd",
  "admin",
];

/**
 * Who may open each new screen. /surgeries/new sits under /surgeries in the
 * menus (front desk and nurses read the OT list), but planning is a doctor's,
 * so canAccess (GAP-210) and the page itself turn everyone else away: the
 * administrator too, since planning is clinical (D-09).
 */
const ROUTES: { path: string; title: string; roles: Role[] }[] = [
  { path: "/follow-ups", title: "Follow-ups", roles: ["front_desk", "doctor", "admin"] },
  { path: "/surgeries", title: "Surgeries", roles: ["front_desk", "doctor", "nurse", "admin"] },
  { path: "/surgeries/new", title: "Plan Surgery", roles: ["doctor"] },
  // UI-38: each Masters section opens on its own title.
  { path: "/masters/specialties", title: "Specialties", roles: ["admin"] },
];

/** Who may open a surgery case record. */
const CASE_ROLES: Role[] = ["front_desk", "doctor", "nurse", "admin"];

const ROLE_CASE_PATIENT: NewPatient = {
  name: "Mohammed Irfan Shaikh",
  age: "61",
  sex: "Male",
  phone: `90${RUN}`,
  address: "House 5, East Street, Camp, Pune 411001",
};
const ROLE_CASE_PROCEDURE = "Excision of a sebaceous cyst, left forearm";

/** Pure: needs no browser and no server, so it runs on its own (no hooks reach it). */
test.describe("the access matrix", () => {
  test("is the one the code defines (src/lib/access.ts and the action roles)", () => {
    for (const r of ROUTES) {
      for (const role of ROLES) {
        const byCode = canAccess(role, r.path) && (r.path !== "/surgeries/new" || canAct(role, "planSurgery"));
        expect(byCode, `${role} on ${r.path}`).toBe(r.roles.includes(role));
      }
    }
    for (const role of ROLES) {
      expect(canAccess(role, "/surgeries/1"), `${role} on a surgery case`).toBe(CASE_ROLES.includes(role));
    }
    // Configuration is the administrator's; surgery planning and the fitness decision are a doctor's.
    expect([...ACTION_ROLES.saveSpecialty]).toEqual(["admin"]);
    expect([...ACTION_ROLES.saveSpecialtyField]).toEqual(["admin"]);
    expect([...ACTION_ROLES.saveConsultant]).toEqual(["admin"]);
    expect([...ACTION_ROLES.planSurgery]).toEqual(["doctor"]);
    expect([...ACTION_ROLES.recordSurgeryDecision]).toEqual(["doctor"]);
  });
});

test.describe("role permissions on the new screens", () => {
  /** A surgery case under review, planned by this describe for its own new patient. */
  let caseUrl = "";

  test.beforeAll(async ({ browser }, testInfo) => {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    try {
      await signInAs(page, "front_desk");
      const patient = await registerPatient(page, ROLE_CASE_PATIENT);
      await signInAs(page, "doctor");
      await page.goto(`/surgeries/new?patientId=${patient.id}`);
      const surgeon = page.getByLabel("Surgeon");
      const first = await surgeon.locator('option:not([value=""])').first().getAttribute("value");
      expect(first, "a consultant in a specialty that performs surgery").toBeTruthy();
      await page.getByLabel("Procedure").fill(ROLE_CASE_PROCEDURE);
      await surgeon.selectOption(first!);
      await page.getByRole("button", { name: "Plan Surgery" }).click();
      await page.waitForURL(/\/surgeries\/\d+$/);
      caseUrl = new URL(page.url()).pathname;
      await page.getByRole("button", { name: "Send for Review" }).click();
      await expect(page.getByText(/^Sent for review\./).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  test.afterAll(async ({ browser }, testInfo) => {
    if (!caseUrl) return;
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL });
    const page = await context.newPage();
    try {
      await signInAs(page, "doctor");
      await page.goto(caseUrl);
      const reason = page.getByLabel("Reason for cancelling");
      if ((await reason.count()) === 0) return;
      await reason.fill("Patient preferred to have the cyst removed later.");
      await page.getByRole("button", { name: "Cancel Surgery" }).click();
      await expect(page.getByText("Surgery cancelled.", { exact: true }).first()).toBeVisible();
    } finally {
      await context.close();
    }
  });

  for (const role of ROLES) {
    test(`${ROLE_LABEL[role]}: the new screens it may open, and the decision form only for a doctor`, async ({
      page,
    }) => {
      expect(caseUrl, "the case under review was planned").not.toBe("");
      await signInAs(page, role);

      for (const r of ROUTES) {
        await test.step(r.path, async () => {
          await page.goto(r.path);
          if (r.roles.includes(role)) {
            await expect(page, `${ROLE_LABEL[role]} opens ${r.path}`).not.toHaveURL(/\/no-access$/);
            await expect(page.getByRole("heading", { level: 1, name: r.title, exact: true })).toBeVisible();
            await expect(page.getByRole("heading", { name: "No access to this screen" })).toHaveCount(0);
          } else {
            // A screen outside the role's menu is refused in place by the shell
            // (the address stays); a narrower page check sends to /no-access.
            // Either way the refusal shows and the screen itself does not.
            await expect(
              page.getByRole("heading", { name: "No access to this screen" }),
              `${ROLE_LABEL[role]} is turned away from ${r.path}`
            ).toBeVisible();
            await expect(page.getByRole("heading", { level: 1, name: r.title, exact: true })).toHaveCount(0);
          }
        });
      }

      await test.step("a surgery case under review", async () => {
        await page.goto(caseUrl);
        if (!CASE_ROLES.includes(role)) {
          await expect(page.getByRole("heading", { name: "No access to this screen" })).toBeVisible();
          await expect(page.getByRole("heading", { name: ROLE_CASE_PROCEDURE })).toHaveCount(0);
          return;
        }
        await expect(page.getByRole("heading", { name: ROLE_CASE_PROCEDURE })).toBeVisible();
        if (role === "doctor") {
          await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(1);
          await expect(panel(page, "Record Decision").getByRole("radio")).not.toHaveCount(0);
        } else {
          await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
          await expect(page.getByRole("radio")).toHaveCount(0);
          await expect(page.getByLabel("Decision notes")).toHaveCount(0);
        }
        if (role === "admin") {
          // D-09: the administrator has no move on a surgery case; the case is shown for reference.
          await expect(page.getByText("Doctors review, schedule, complete or cancel surgery cases.")).toBeVisible();
          for (const name of ["Send for Review", "Resume Review", "Schedule Surgery", "Mark Completed", "Reschedule Surgery", "Cancel Surgery"]) {
            await expect(page.getByRole("button", { name }), name).toHaveCount(0);
          }
        }
      });
    });
  }
});
