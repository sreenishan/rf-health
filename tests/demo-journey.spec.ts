import { expect, test, type Locator, type Page } from "@playwright/test";
import { testAadhaar } from "./support/aadhaar";
import { generateFinalBill } from "./support/final-bill";
import {
  control,
  fillField,
  fillRemainingRequired,
  loginAs,
  panel,
  parseRupees,
  rowFor,
  rx,
  selectField,
  settlementAmount,
  setOptionalDateTime,
  startDischarge,
  switchRole,
} from "./support/ui";
import { istYear } from "../src/lib/numbering";
import { SUMMARY_DRAFT_SAVED, signSummary } from "./support/a-discharge";

/**
 * The §5 demo walkthrough, end to end, in the order a presenter performs it.
 *
 * Every screen in this app has been reached by HTTP crawling and every write
 * path has been exercised on its own. What has never been run is the *chain* —
 * register → book → triage → consult → admit → ward → discharge → bill, with
 * each step consuming what the previous one wrote. That is what this covers.
 *
 * It is one test, not thirteen: the journey is a single mutation chain and a
 * stage in isolation is meaningless. `test.step` gives per-stage reporting
 * without pretending the stages are independent.
 *
 * The app is forward-only — no edit, cancel, void or delete anywhere — so this
 * run permanently adds one patient, one encounter, one admission and one bill
 * to data/demo.db. That is expected. Reset the demo from the admin header
 * between stakeholder walkthroughs; do not try to clean up from here.
 */

/** Realistic registration data — never "Test Patient 1" (docs/CONVENTIONS.md). */
const PATIENT = {
  name: "Rajeshwari Devi Kondapalli",
  age: "54",
  sex: "Female",
  phone: "98490 71432",
  address: "Flat 302, Sai Ganesh Residency, Nizampet Road, Mill Road, Pune 500085",
  bloodGroup: "B+",
  allergies: "Penicillin",
};

const DEPARTMENT = "General Medicine";

const CONSULT_NOTE = {
  chiefComplaint: "Fever with chills for 4 days, generalised body ache and reduced appetite.",
  diagnosis: "Acute febrile illness, dengue fever with thrombocytopenia to be ruled out.",
  plan: "Admit for observation. IV fluids, antipyretics, serial platelet counts twice daily.",
};

const PHARMACY_LINES = [
  { description: "Inj. Ceftriaxone 1 g (vial)", qty: "4", rate: "95" },
  { description: "IV Fluid, Ringer Lactate 500 ml", qty: "6", rate: "65" },
];

/**
 * The standard deposit the walkthrough collects once the patient is admitted:
 * a Deposit receipt on the visit's Payments page (billing payments, 24 Nov
 * 2026; the admission form no longer takes an advance).
 */
const ADVANCE = 20000;

/** As the prescription pad lists it from the drug master. */
const DRUG = "Tab. Paracetamol 650mg";

test.describe.configure({ mode: "serial" });

test("§5 demo walkthrough — registration through final bill", async ({ page }) => {
  /* Carried forward between steps. Each is read off the screen that created it
     rather than hardcoded, so the chain proves the data really persisted. */
  let uhid = "";
  let consultantName = "";
  let consultantRegNo = "";
  let payerName = "";
  let encounterId = "";
  let bedNumber = "";
  let labOne = "";
  let labTwo = "";
  let wardLab = "";
  let dischargeSummaryUrl = "";

  /* ── 1 · Front desk signs in ───────────────────────────────────────────── */
  await test.step("1 · Sign in as Front Desk", async () => {
    await loginAs(page, /Front Desk/, /\/opd$/);
    await expect(page.getByRole("heading", { name: "OPD Queue" })).toBeVisible();
  });

  /* ── 2 · Register a patient ────────────────────────────────────────────── */
  await test.step("2 · Register a walk-in patient", async () => {
    await sidebar(page).getByRole("link", { name: "Register Patient" }).click();
    await page.waitForURL(/\/patients\/new$/);

    const form = page.locator("form");
    await fillField(form, /^Full Name/, PATIENT.name);
    await fillField(form, /^Age/, PATIENT.age);
    await selectField(form, /^Sex/, PATIENT.sex);
    await fillField(form, /^Mobile Number/, PATIENT.phone);
    await fillField(form, /^Address/, PATIENT.address);
    // Required, and unique across patients: a fresh number on every run.
    const aadhaar = testAadhaar();
    await fillField(form, /^Aadhaar Number/, aadhaar);
    await selectField(form, /^Blood Group/, PATIENT.bloodGroup);
    await fillField(form, /^Known Allergies/, PATIENT.allergies);
    // Required and never pre-ticked: the clerk confirms the patient's consent.
    await form.getByRole("checkbox", { name: /I confirm that the patient has provided consent/ }).check();

    const registeringFrom = new Date();
    await page.getByRole("button", { name: "Register Patient" }).click();

    // A previous run (without a Reset Demo since) left this same name and mobile
    // number behind, so the counter asks before creating a second record. The
    // form comes back with what was typed; confirm it is a new registration.
    await page.waitForURL(/\/patients\/(\d+$|new\?duplicate=\d+)/);
    if (page.url().includes("duplicate=")) {
      await expect(page.getByRole("alert").filter({ hasText: "may already be registered" })).toBeVisible();
      await expect(form.getByLabel(/^Full Name/)).toHaveValue(PATIENT.name);
      // All but the Aadhaar number: that is typed again.
      await fillField(form, /^Aadhaar Number/, aadhaar);
      await page.getByRole("button", { name: "Register as a new patient" }).click();
    }

    // Lands on the profile, with a UHID allocated on save.
    await page.waitForURL(/\/patients\/\d+$/);
    await expect(page.getByRole("heading", { name: PATIENT.name })).toBeVisible();
    await expect(page.locator("[data-consent-status]")).toContainText("Consent recorded:");

    uhid =(await page.getByText(/^RFH\/\d{4}\/\d{5}$/).first().innerText()).trim();
    expect(uhid, "UHID allocated on registration").toMatch(/^RFH\/\d{4}\/\d{5}$/);
    // Its year is the IST year of the registration (either side of a midnight
    // that fell while the form was being saved).
    expect(
      [istYear(registeringFrom), istYear(new Date())],
      "UHID year is the IST year of registration"
    ).toContain(Number(uhid.split("/")[1]));
  });

  /* ── 3 · Book an OPD visit against a TPA ───────────────────────────────── */
  await test.step("3 · Book an OPD visit — department, consultant, TPA payer", async () => {
    // The header action and the empty-state action are the same offer; either
    // takes the clerk to the booking screen.
    await page.getByRole("link", { name: "Book OPD Visit" }).first().click();
    await page.waitForURL(/\/book-opd/);

    // Department is a link that re-queries the consultant list server-side.
    await page.getByRole("link", { name: DEPARTMENT, exact: true }).click();
    await page.waitForURL(new RegExp(`department=${encodeURIComponent(DEPARTMENT)}`));

    const consultantRow = page
      .getByRole("row")
      .filter({ has: page.locator('input[name="consultantId"]') })
      .first();
    await expect(consultantRow).toBeVisible();

    // The name sits in a <label> tied to the row's radio; the registration
    // number is the one slash-formatted token on the row. The label's first
    // line is the name; a note such as "On leave today" may follow (Step 5d).
    consultantName = (await consultantRow.locator("label").first().innerText()).split(/\r?\n/)[0].trim();
    consultantRegNo = (await consultantRow.innerText()).match(/[A-Z]{2,}\/[A-Z0-9/-]{3,}/)?.[0] ?? "";
    expect(consultantName, "consultant name on the booking table").not.toBe("");
    expect(consultantRegNo, "consultant registration number on the booking table").not.toBe("");

    await consultantRow.getByRole("radio").check();

    // A TPA, never Cash — the payer split and the room-rent differential on the
    // final bill are the whole point of the billing half of the demo.
    const payerSelect = control(page, /^Billed to/);
    const tpa = payerSelect.locator("option").filter({ hasText: /TPA/ }).first();
    const tpaValue = await tpa.getAttribute("value");
    payerName = ((await tpa.textContent()) ?? "").split("·")[0].trim();
    expect(payerName, "a TPA payer exists on the master").not.toMatch(/^cash$/i);
    await payerSelect.selectOption(tpaValue!);

    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    await page.waitForURL(/\/opd$/);

    await expect(rowFor(page, uhid), "patient joins today's OPD queue").toContainText("Waiting");
  });

  /* ── 4 · Nurse records triage vitals ───────────────────────────────────── */
  await test.step("4 · Nurse records vitals — status becomes Vitals Done", async () => {
    await switchRole(page, /Nurse/, /\/nurse$/);

    await rowFor(page, uhid).getByRole("link", { name: "Record Vitals" }).click();
    await page.waitForURL(/\/nurse\/vitals\/\d+$/);

    const form = page.locator("form").filter({ has: page.locator('input[name="bp"]') });
    await fillField(form, /^BP/, "138/88");
    await fillField(form, /^Pulse/, "98 /min");
    await fillField(form, /^Temp/, "101.4 °F");
    await fillField(form, /^SpO/, "97 %");
    await fillField(form, /^Weight/, "62 kg");

    await page.getByRole("button", { name: "Save Vitals" }).click();
    await page.waitForURL(/\/nurse$/);

    await expect(rowFor(page, uhid)).toContainText("Vitals Done");
    await expect(rowFor(page, uhid), "the reading reaches the queue").toContainText("138/88");
  });

  /* ── 5 · Doctor consults, orders, prescribes, signs, advises admission ─── */
  await test.step("5 · Doctor: note, two lab orders, a prescription, sign, advise admission", async () => {
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
    await page.goto("/doctor");

    await rowFor(page, uhid).getByRole("button", { name: /Open Consultation/ }).click();
    await page.waitForURL(/\/doctor\/consult\/\d+$/);
    encounterId = page.url().match(/\/doctor\/consult\/(\d+)/)![1];

    const notePanel = panel(page, /Consultation Note/);
    const labPanel = panel(page, /^Investigations$/);
    const rxPanel = panel(page, /^Prescription$/);

    /**
     * The note renders from a per-specialty JSON template, so fields are
     * addressed by their visible labels, never by `f_<key>` input names.
     *
     * It is written twice on purpose. Raising an order posts a server action
     * that redirects back to this same URL, and the note form is uncontrolled
     * (`defaultValue`), so anything typed but not yet signed is discarded by
     * that navigation. Re-running the fill is what lets the test follow the
     * presenter's order — note, then orders, then sign — reproducibly.
     */
    const writeNote = async () => {
      const form = notePanel.locator("form");
      await fillField(form, /^Chief Complaint/, CONSULT_NOTE.chiefComplaint);
      await fillField(form, /^Provisional Diagnosis/, CONSULT_NOTE.diagnosis);
      await fillField(form, /^Plan of Management/, CONSULT_NOTE.plan);
      await fillRemainingRequired(form, CONSULT_NOTE.chiefComplaint);
    };

    await writeNote();

    // Two investigations, taken from the service master as it is rendered.
    const labOptions = await labServiceOptions(labPanel);
    expect(labOptions.length, "laboratory services on the master").toBeGreaterThanOrEqual(3);
    labOne = labOptions[0].name;
    labTwo = labOptions[1].name;

    for (const [i, chosen] of [labOptions[0], labOptions[1]].entries()) {
      await labPanel.getByRole("combobox", { name: /investigation/i }).selectOption(chosen.value);
      await labPanel.getByRole("button", { name: "Add", exact: true }).click();
      // Assert on the running count, not on the name: the name also appears in
      // the select's own option list, so matching it proves nothing was ordered.
      await expect(labPanel).toContainText(`${i + 1} ordered`);
    }

    // One prescription. Dose, frequency, duration and quantity start empty:
    // the prescriber chooses each one.
    await selectField(rxPanel, /^Drug/, DRUG);
    await selectField(rxPanel, /^Dose/, "1 tab");
    await selectField(rxPanel, /^Frequency/, "1-0-1 · twice daily (BD)");
    await selectField(rxPanel, /^Duration/, "5 days");
    await fillField(rxPanel, /^Quantity/, "10");
    await rxPanel.getByRole("button", { name: /^Add to /i }).click();
    await expect(rxPanel).toContainText(DRUG);

    await writeNote();
    await page.getByRole("button", { name: /Sign & Save Note/ }).click();

    // Signing swaps the form for the read-only note at the same URL, so wait on
    // the content the write produced rather than on a navigation.
    await expect(page.getByText(/^Signed by /)).toBeVisible();

    // Both orders and the prescription survived the signature.
    await expect(labPanel).toContainText(labOne);
    await expect(labPanel).toContainText(labTwo);
    await expect(rxPanel).toContainText(DRUG);
    await expect(notePanel).toContainText(CONSULT_NOTE.diagnosis);

    await page.getByRole("button", { name: "Advise Admission" }).click();
    await page.waitForURL(/\/doctor$/);
    await expect(rowFor(page, uhid)).toContainText("Admission Advised");
  });

  /* ── 6 · Printed prescription ──────────────────────────────────────────── */
  await test.step("6 · Printed prescription carries the letterhead and the consultant", async () => {
    await page.goto(`/print/prescription/${encounterId}`);

    await expect(page.getByText("RF Hospital").first()).toBeVisible();
    await expect(page.getByText("PRESCRIPTION", { exact: true })).toBeVisible();

    // Consultant attestation. "Reg. No." is the signature block's own line —
    // the letterhead's hospital registration reads "Regn. No.".
    const attestation = page.getByText(/^Reg\. No\. /);
    await expect(attestation, "consultant registration line").toHaveCount(1);
    await expect(attestation).toContainText(consultantRegNo);
    await expect(page.getByText(consultantName).first()).toBeVisible();

    await expect(page.getByText(PATIENT.name).first()).toBeVisible();
    await expect(page.getByText(uhid).first()).toBeVisible();
    await expect(page.getByText(DRUG).first()).toBeVisible();
  });

  /* ── 7 · Front desk admits into a Private bed ──────────────────────────── */
  await test.step("7 · Front desk admits — Private bed, attendant (the advance is a deposit, step 8b)", async () => {
    await backToApp(page);
    await switchRole(page, /Front Desk/, /\/opd$/);
    await sidebar(page).getByRole("link", { name: "Admission Requests" }).click();
    await page.waitForURL(/\/admissions$/);

    await rowFor(page, uhid).getByRole("link", { name: "Admit", exact: true }).click();
    await page.waitForURL(/\/admissions\/\d+\/admit$/);

    const form = page.locator("form").filter({ has: page.locator('input[name="bedId"]') });

    /* The picker renders one <section> per ward. Private is the section that
       mentions "Private" and is not the Semi-Private one — the tariff figures
       inside it are deliberately not part of the locator, since ward rates are
       being edited elsewhere. */
    const privateWard = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: /private/i }) })
      .filter({ hasNotText: /semi-private/i });
    await expect(privateWard, "the Private ward section on the bed board").toHaveCount(1);

    // A vacant tile is a <label> wrapping the bed's radio; occupied tiles are
    // inert divs. So "first label with a radio" is "first vacant Private bed".
    const vacantTile = privateWard
      .locator("label")
      .filter({ has: page.locator('input[name="bedId"]') })
      .first();
    await expect(vacantTile, "a vacant Private bed is available").toBeVisible();
    bedNumber = (await vacantTile.innerText()).split("\n")[0].trim();
    expect(bedNumber, "bed number read off the tile").not.toBe("");

    await vacantTile.click();
    await expect(vacantTile.locator('input[name="bedId"]')).toBeChecked();

    await fillField(form, /^Attendant Name/, "Srinivas Kondapalli");
    await fillField(form, /^Attendant Phone/, "9848012233");
    await selectField(form, /^Admission Type/, "Emergency");

    // The advance is no longer typed here: it is taken as a deposit receipt after admission (step 8b).
    await expect(form.locator('input[name="advanceAmount"]'), "no advance field on the admission form").toHaveCount(0);

    /* Another workstream is adding an "Admitted On" datetime to this form.
       Set it when it is there; carry on unchanged when it is not. Its max is
       the server's "now" as it rendered the form, so the helper types now but
       never later than that max (a minute passing in between cannot block
       the submit). */
    const admittedOnPresent = await setOptionalDateTime(
      form,
      /admitted\s*(on|at)|admission\s*(date|time)/i,
      new Date()
    );
    test.info().annotations.push({
      type: "admitted-on field",
      description: admittedOnPresent ? "present, filled" : "absent, skipped",
    });

    await page.getByRole("button", { name: "Confirm Admission" }).click();
    await page.waitForURL(/\/beds\?admitted=\d+/);
  });

  /* ── 8 · Bed board shows the bed occupied ──────────────────────────────── */
  await test.step("8 · Bed board — the chosen bed is occupied by the patient", async () => {
    await expect(page.getByText(new RegExp(`${rx(PATIENT.name)} admitted to`))).toBeVisible();

    await page.goto("/beds");
    const tile = bedTile(page, bedNumber);
    await expect(tile, `${bedNumber} shows the admitted patient`).toContainText(PATIENT.name);
    await expect(tile).not.toContainText("Vacant");
  });

  /* ── 8b · The advance, as a deposit receipt ────────────────────────────── */
  await test.step("8b · Front desk takes the ₹20,000 advance as a deposit receipt", async () => {
    await sidebar(page).getByRole("link", { name: "Payments", exact: true }).click();
    await page.waitForURL(/\/billing\/payments$/);
    await rowFor(page, uhid).getByRole("link", { name: /^Take Deposit / }).first().click();
    await page.waitForURL(/\/billing\/payments\/\d+$/);
    const form = page.locator("form[data-take-receipt]");
    await fillField(form, /^Amount/, String(ADVANCE));
    await selectField(form, /^Mode/, "Cash");
    await form.getByRole("button", { name: "Take Deposit" }).click();
    await expect(page.getByText(new RegExp(`^Deposit of ₹20,000 recorded as receipt RCP-${istYear(new Date())}-\\d{6}\\.$`)).first()).toBeVisible();
    const row = page.locator("tr[data-receipt-row]").first();
    await expect(row).toContainText("Deposit");
    await expect(row).toContainText("₹20,000");
    await expect(page.locator("[data-balance]")).toHaveAttribute("data-settlement", /^(credit|due|settled)$/);
  });

  /* ── 9 · Nurse charts the ward round ───────────────────────────────────── */
  await test.step("9 · Nurse adds a nursing note and a ward vitals entry", async () => {
    await switchRole(page, /Nurse/, /\/nurse$/);
    await sidebar(page).getByRole("link", { name: "Ward Patients" }).click();
    await page.waitForURL(/\/nurse\/inpatients$/);

    await rowFor(page, uhid).getByRole("link", { name: "Ward Chart" }).click();
    await page.waitForURL(/\/nurse\/inpatients\/\d+$/);

    const observation =
      "Febrile on admission, settled after paracetamol. IV fluids running. " +
      "Attendant briefed on fluid intake and platelet monitoring.";
    const noteForm = page.locator("#note-form");
    await fillField(noteForm, /^Observation/, observation);
    await noteForm.getByRole("button", { name: "Save Note" }).click();
    await expect(panel(page, /^Ward Round and Nursing Notes$/).getByText(observation)).toBeVisible();

    const vitalsForm = page.locator("#vitals-form");
    await fillField(vitalsForm, /^BP/, "124/80");
    await fillField(vitalsForm, /^Pulse/, "86 /min");
    await fillField(vitalsForm, /^Temp/, "99.2 °F");
    await fillField(vitalsForm, /^SpO/, "98 %");
    await vitalsForm.getByRole("button", { name: "Save Vitals" }).click();
    await expect(panel(page, /^Vitals Chart$/).getByText("124/80")).toBeVisible();
  });

  /* ── 10 · Doctor rounds, orders once more, discharges ──────────────────── */
  await test.step("10 · Doctor: round note, one more lab, discharge", async () => {
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    // D-42: the doctor's menu says "Inpatients" (it was "My Inpatients").
    await sidebar(page).getByRole("link", { name: "Inpatients", exact: true }).click();
    await page.waitForURL(/\/doctor\/inpatients$/);

    await rowFor(page, uhid).getByRole("link", { name: "Open Chart" }).click();
    await page.waitForURL(/\/doctor\/inpatients\/\d+$/);

    const roundText =
      "Fever settled since last night, taking orals well. No fresh bleeding. " +
      "Platelet count improving.";
    const roundPanel = panel(page, /^Ward Round Note$/);
    await fillField(roundPanel, /^Subjective/, roundText);
    await fillField(
      roundPanel,
      /^Plan for Today/,
      "Continue IV fluids, repeat platelet count this evening, plan discharge tomorrow."
    );
    await fillRemainingRequired(roundPanel.locator("form"), roundText);
    await roundPanel.getByRole("button", { name: "Save Round Note" }).click();
    // Round notes are listed with the nursing notes since hospital feedback round 1 (1.4).
    await expect(panel(page, /^Ward Round and Nursing Notes$/).getByText(roundText)).toBeVisible();

    // One more investigation, raised from the ward rather than the clinic.
    const labPanel = panel(page, /^Investigations$/);
    const options = await labServiceOptions(labPanel);
    const fresh = options.find((o) => o.name !== labOne && o.name !== labTwo);
    expect(fresh, "a third laboratory service to order").toBeTruthy();
    wardLab = fresh!.name;
    const raisedBefore = (await labPanel.innerText()).match(/(\d+) ordered/)?.[1] ?? "0";
    await labPanel.getByRole("combobox", { name: /investigation/i }).selectOption(fresh!.value);
    await labPanel.getByRole("button", { name: "Add", exact: true }).click();
    // Count again rather than matching the name — the name is also in the
    // select's option list, so a name match would pass without an order.
    await expect(labPanel).toContainText(`${Number(raisedBefore) + 1} ordered`);

    // Discharge (hospital feedback step 3): the summary is drafted and signed
    // on its own page, then the chart completes the discharge behind "Start
    // discharge" (D-43). Nothing is discharged until the summary is signed.
    const chartUrl = page.url();
    const summaryPanel = panel(page, /^Discharge Summary$/);
    await summaryPanel.getByRole("link", { name: "Write Discharge Summary" }).click();
    await page.waitForURL(/\/summaries\/\d+$/);
    const dischargePanel = panel(page, /^Start the Discharge Summary$/);

    // Owner decision: nothing on the chart is in the summary until the doctor
    // puts it there. The consultation's provisional diagnosis is shown for
    // reference in "On the chart" and goes in only through its Add button; the
    // type is chosen.
    const finalDiagnosis = control(dischargePanel, /^Final Diagnosis/);
    await expect(control(dischargePanel, /^Discharge Type/)).toHaveValue("");
    await expect(finalDiagnosis).toHaveValue("");
    await expect(dischargePanel.locator('input[name="f_medDrug_0"]')).toHaveValue("");
    await expect(dischargePanel).toContainText(CONSULT_NOTE.diagnosis);
    await dischargePanel
      .getByRole("button", { name: `Add to Final Diagnosis: ${CONSULT_NOTE.diagnosis}`, exact: true })
      .click();
    await expect(finalDiagnosis).toHaveValue(CONSULT_NOTE.diagnosis);

    await selectField(dischargePanel, /^Discharge Type/, "Normal");
    await fillField(
      dischargePanel,
      /^Final Diagnosis/,
      "Dengue fever with thrombocytopenia, recovered."
    );
    await fillField(
      dischargePanel,
      /^Procedures/,
      "Nil. Managed conservatively with IV fluids and supportive care."
    );
    await fillField(
      dischargePanel,
      /^Course in Hospital/,
      "Admitted with high-grade fever and thrombocytopenia. Started on IV fluids and " +
        "antipyretics. Platelet count nadir 78,000 on day 1, rising to 1.4 lakh by discharge. " +
        "Remained haemodynamically stable throughout with no bleeding manifestation."
    );
    await fillField(
      dischargePanel,
      /^Condition at Discharge/,
      "Afebrile for 24 hours, haemodynamically stable, ambulant and tolerating orals."
    );
    // Take-home medicines are prescription-shaped rows since step 3.
    await dischargePanel.locator('input[name="f_medDrug_0"]').fill(DRUG);
    await dischargePanel.locator('select[name="f_medDose_0"]').selectOption("1 tab");
    await dischargePanel.locator('select[name="f_medFrequency_0"]').selectOption("1-0-1");
    await dischargePanel.locator('select[name="f_medDuration_0"]').selectOption("5 days");
    await dischargePanel.locator('input[name="f_medDrug_1"]').fill("ORS sachet");
    await dischargePanel.locator('select[name="f_medFrequency_1"]').selectOption("SOS");
    await dischargePanel.locator('select[name="f_medDuration_1"]').selectOption("5 days");
    const doses = await dischargePanel.locator('select[name="f_medDose_1"] option').allTextContents();
    await dischargePanel.locator('select[name="f_medDose_1"]').selectOption(doses.find((d) => /sachet/i.test(d)) ?? "1 tab");
    await fillField(
      dischargePanel,
      /^Advice/,
      "Review in OPD after 7 days with a repeat platelet count. Plenty of oral fluids and rest."
    );
    await fillField(
      dischargePanel,
      /^Return Immediately If/,
      "Fever recurs, bleeding from any site or reduced urine output."
    );
    await dischargePanel.getByRole("button", { name: "Save Draft" }).click();
    await expect(page.getByText(SUMMARY_DRAFT_SAVED)).toBeVisible();
    await signSummary(page);

    await page.goto(chartUrl);
    await startDischarge(page);
    await panel(page, /^Discharge Summary$/).getByRole("button", { name: /Complete Discharge/ }).click();
    await page.waitForURL(/\/print\/discharge-summary\/\d+$/);
    dischargeSummaryUrl = page.url();

    // Discharge hands the bed to housekeeping; once it is turned round it is
    // vacant again. Housekeeping is ward work, so the nurse marks it clean
    // (the doctor's role is refused that action).
    await page.goto("/beds");
    await switchRole(page, /Nurse/, /\/nurse$/);
    await page.goto("/beds");
    const tile = bedTile(page, bedNumber);
    await expect(tile, `${bedNumber} goes for cleaning`).toContainText("Cleaning");
    await expect(tile).not.toContainText(PATIENT.name);
    await tile.click();
    await page.waitForURL(/\/beds\/\d+$/);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await expect(page.getByText("Bed cleaned and ready for the next admission.")).toBeVisible();
    await page.goto("/beds");
    await expect(bedTile(page, bedNumber), `${bedNumber} is vacant again`).toContainText("Vacant");
  });

  /* ── 11 · Printed discharge summary ────────────────────────────────────── */
  await test.step("11 · Discharge summary renders with the consultant signature block", async () => {
    await page.goto(dischargeSummaryUrl);

    await expect(page.getByText("RF Hospital").first()).toBeVisible();
    await expect(page.getByText("DISCHARGE SUMMARY", { exact: true })).toBeVisible();
    await expect(page.getByText(PATIENT.name).first()).toBeVisible();
    await expect(page.getByText(uhid).first()).toBeVisible();

    // The captured sections reached the document.
    for (const heading of [
      "Final Diagnosis",
      "Procedures / Surgery",
      "Course in Hospital",
      "Condition at Discharge",
      "Discharge Medication",
      "Advice",
      "Return Immediately If",
    ]) {
      await expect(page.getByText(heading).first(), `${heading} block`).toBeVisible();
    }

    // Investigations raised in clinic and on the ward are all carried over.
    for (const name of [labOne, labTwo, wardLab]) {
      await expect(page.getByText(name).first()).toBeVisible();
    }

    const attestation = page.getByText(/^Reg\. No\. /);
    await expect(attestation, "consultant signature block").toHaveCount(1);
    await expect(attestation).toContainText(consultantRegNo);
    await expect(page.getByText(consultantName).first()).toBeVisible();
  });

  /* ── 12 · Billing posts everything and raises the final bill ───────────── */
  await test.step("12 · Billing: Post All, two manual pharmacy lines, generate the bill", async () => {
    await backToApp(page);
    await switchRole(page, /Billing/, /\/billing$/);

    await expect(rowFor(page, uhid), "billed against the TPA chosen at booking").toContainText(
      payerName
    );
    await rowFor(page, uhid).getByRole("link", { name: "Post Charges" }).click();
    await page.waitForURL(new RegExp(`/billing/${encounterId}$`));

    await page.getByRole("button", { name: /^Post All/ }).click();
    await expect(page.getByText("Everything is posted")).toBeVisible();

    // Consultation, both clinic labs, the ward lab and the bed-day are posted.
    const posted = panel(page, /^Posted Charges/);
    for (const name of [labOne, labTwo, wardLab]) {
      await expect(posted.getByRole("cell", { name, exact: true })).toBeVisible();
    }
    await expect(posted, "the Private bed-day is on the bill").toContainText("Room Rent");

    // Two pharmacy issues, keyed in by hand on the Add Charge form. There are no
    // quick-issue chips (GAP-063, owner decision D-16 A): they posted fixed prices
    // that differed from the drug master and moved no stock.
    const addCharge = panel(page, /^Add Charge$/);
    await expect(addCharge.getByText("Quick issue", { exact: true })).toHaveCount(0);
    await expect(addCharge.locator("form")).toHaveCount(1);
    for (const line of PHARMACY_LINES) {
      await fillField(addCharge, /^Description/, line.description);
      await selectField(addCharge, /^Category/, "Pharmacy");
      await control(addCharge, /^Qty/).fill(line.qty);
      await control(addCharge, /^Rate/).fill(line.rate);
      await addCharge.getByRole("button", { name: "Add Charge" }).click();
      await expect(
        panel(page, /^Posted Charges/).getByRole("cell", {
          name: line.description,
          exact: true,
        })
      ).toBeVisible();
    }

    await generateFinalBill(page);
    await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  });

  /* ── 13 · The printed bill adds up ─────────────────────────────────────── */
  await test.step("13 · Final bill — shares re-add to the gross and the deposit is set off", async () => {
    await expect(page.getByText("RF Hospital").first()).toBeVisible();
    await expect(page.getByText("FINAL BILL", { exact: true })).toBeVisible();
    await expect(page.getByText(PATIENT.name).first()).toBeVisible();
    await expect(page.getByText(payerName).first()).toBeVisible();

    const gross = await settlementAmount(page, /^Gross Total$/);
    const payerShare = await settlementAmount(page, /^Less: Covered by/);
    const patientShare = await settlementAmount(page, /^Patient Share$/);
    const advance = await settlementAmount(page, /^Less: Paid$/);
    const balance = await settlementAmount(page, /^(Balance Due|Refund Due)$/);

    expect(gross, "a gross total is printed").toBeGreaterThan(0);
    expect(payerShare, "the TPA carries part of the bill").toBeGreaterThan(0);
    expect(patientShare, "the patient carries part of the bill").toBeGreaterThan(0);

    // The assertion the whole billing half of the demo rests on.
    expect(
      payerShare + patientShare,
      `payer ${payerShare} + patient ${patientShare} must re-add to gross ${gross}`
    ).toBe(gross);

    expect(advance, "the ₹20,000 deposit taken after admission is set off").toBe(ADVANCE);
    expect(balance, "balance is the patient share net of the deposit").toBe(
      Math.abs(patientShare - advance)
    );

    // The line-item table's own totals row must agree with the settlement block.
    const figures = (await page.getByRole("row").filter({ hasText: /Gross Total/ }).first().innerText())
      .split(/[\t\n]+/)
      .filter((cell) => cell.includes("₹"))
      .map(parseRupees);
    expect(figures, "gross / payer / patient on the printed totals row").toEqual([
      gross,
      payerShare,
      patientShare,
    ]);
  });
});

/* ── Screen-specific helpers ─────────────────────────────────────────────── */

function sidebar(page: Page): Locator {
  return page.locator("[data-app-sidebar]");
}

/** Printed documents render outside the app shell, with no role switcher. */
async function backToApp(page: Page) {
  await page.getByRole("link", { name: /Back to hospital system/ }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/print/"));
}

/**
 * A bed tile on the board, keyed on the bed number's own element so "P-03" can
 * never be satisfied by "SP-03". Every tile is a link: occupied beds carry the
 * patient name, free beds their state ("Vacant", "Cleaning", "Reserved"...).
 */
function bedTile(page: Page, bed: string): Locator {
  return page
    .getByText(bed, { exact: true })
    .locator("xpath=ancestor-or-self::*[self::a or self::div][1]");
}

/** The lab service master as the "Add investigation" select renders it. */
async function labServiceOptions(labPanel: Locator) {
  // Located by accessible name rather than by the visible caption above it —
  // the caption is presentation and has been reworded once already.
  const raw = await labPanel
    .getByRole("combobox", { name: /investigation/i })
    .locator("option:not([disabled])")
    .evaluateAll((els) =>
      els.map((el) => ({
        value: (el as HTMLOptionElement).value,
        label: (el as HTMLOptionElement).textContent ?? "",
      }))
    );
  // Option text is "<service name> · ₹<rate>"; the rate is not part of the name.
  return raw
    .filter((o) => o.value !== "")
    .map((o) => ({ value: o.value, name: o.label.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim() }));
}
