import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { CLAIM_STATUS, PREAUTH_STATUS } from "../src/lib/constants";
import { inr } from "../src/lib/money";
import {
  RUN,
  bookWalkIn,
  noteForm,
  openConsultation,
  orderInvestigation,
  prescribe,
  recordFollowUp,
  registerPatient,
  signInAs,
  type NewPatient,
  type Registered,
} from "./support/journey";
import { control, fillField, fillRemainingRequired, pageShown, panel, rowFor, rx, selectField } from "./support/ui";

/**
 * Owner decision, 20 Oct 2026: Enter never submits a consequential form.
 *
 * The browser submits a form when Enter is pressed in a one-line field, by
 * pressing the form's first submit button. On these forms that button decides
 * something: Approve in Full (after a partial amount was typed), Record
 * Settlement, Reserve Selected Bed (instead of Confirm Admission, and without
 * validation), Save Correction, Amend Result, Close Visit, Reverse Charge,
 * Issue, Cancel Follow-up. Each now opens on a disabled default button
 * (`<NoImplicitSubmit />`), so Enter sends nothing, and each explicit button
 * still works exactly as before. Each test types into the form, presses Enter
 * in its one-line fields (nothing is posted, nothing changes on the server),
 * then clicks the button and sees the work done.
 *
 * The rule over every form in the source is tests/no-implicit-submit.spec.ts.
 * The consultation note's own test is tests/note-enter-key.spec.ts.
 *
 * Each test sets up its own patient, so one failing never skips the others.
 * WRITES DATA (nine patients with OPD visits; a pre-authorisation, a final
 * bill and a settled claim; an admission; two lab orders corrected or
 * amended; a closed visit; a voided bill with a reversal; a dispensed line; a
 * cancelled follow-up): run it against a disposable server, or reset the demo
 * afterwards.
 */

const DEPARTMENT = "General Medicine";
const TPA = "Arogya TPA Services";
const STATIN = "Tab. Atorvastatin 10mg";
const RBS = "Random Blood Sugar (RBS)";
const GLUCOSE = "Blood Glucose, Random";

/* ── People ──────────────────────────────────────────────────────────────── */

let seq = 0;
/** A new patient for this run: realistic details, a mobile number unique to the run (prefixes 90 to 99). */
function person(name: string, sex: "Male" | "Female", age: string, address: string): NewPatient {
  seq += 1;
  return { name, sex, age, address, phone: `${89 + seq}${RUN}` };
}

/* ── What Enter does ─────────────────────────────────────────────────────── */

/**
 * Press Enter in `field` and wait a moment: nothing is posted to the screen
 * (no server action, and no form sent without script), the screen stays where
 * it was, and what was typed is still in the field.
 */
async function enterSendsNothing(page: Page, field: Locator, what: string): Promise<void> {
  const here = page.url();
  const path = new URL(here).pathname;
  const value = await field.inputValue();
  const posts: string[] = [];
  const seen = (r: Request) => {
    if (r.method() === "POST" && new URL(r.url()).pathname === path) posts.push(r.url());
  };
  page.on("request", seen);
  try {
    await field.press("Enter");
    await page.waitForTimeout(1_500);
  } finally {
    page.off("request", seen);
  }
  expect(posts, `Enter in ${what} sent nothing`).toEqual([]);
  expect(page.url(), `Enter in ${what} left the screen as it was`).toBe(here);
  await expect(field, `what was typed in ${what} is kept`).toHaveValue(value);
}

/**
 * The form's first submit button (the one Enter presses) is the disabled
 * guard. Soft, so on a form without it the test goes on to show what Enter does.
 */
async function expectGuarded(form: Locator, what: string): Promise<void> {
  await expect(form).toHaveCount(1);
  const submits = await form.evaluate((f) =>
    [...(f as HTMLFormElement).elements]
      .filter((el): el is HTMLButtonElement => el instanceof HTMLButtonElement && el.type === "submit")
      .map((b) => (b.disabled ? "(disabled)" : (b.textContent ?? "").trim()))
  );
  expect.soft(submits[0], `${what}: the first submit button is the disabled default (${JSON.stringify(submits)})`).toBe("(disabled)");
  expect.soft(submits.length, `${what}: a real button after it`).toBeGreaterThan(1);
}

/* ── Screens ─────────────────────────────────────────────────────────────── */

/** Load `path` and wait for its content (not the loading skeleton). */
async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

async function toast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).first()).toBeVisible();
}

/** The value of a read-only fact on the insurance screens, by its caption. */
function fact(page: Page, label: string): Locator {
  return page
    .locator(".microlabel")
    .filter({ hasText: new RegExp(`^${rx(label)}$`) })
    .locator("xpath=following-sibling::div[1]");
}

/* ── Setup ───────────────────────────────────────────────────────────────── */

/** A new patient's General Medicine walk-in, booked by the front desk (billed to `payer` when given). */
async function walkIn(page: Page, p: NewPatient, payer?: string): Promise<Registered> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await bookWalkIn(page, patient.id, DEPARTMENT, undefined, payer);
  return patient;
}

/** A walk-in consulted and signed off by the doctor. Ends on the consultation, as the doctor. */
async function consultedVisit(page: Page, p: NewPatient, payer?: string): Promise<{ patient: Registered; encounterId: string }> {
  const patient = await walkIn(page, p, payer);
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  const form = noteForm(page);
  await form.locator('[name="f_chief_complaint"]').fill("Cough with wheeze for four days.");
  await form.locator('[name="f_provisional_diagnosis"]').fill("Acute bronchitis.");
  await fillRemainingRequired(form, "Cough with wheeze for four days.");
  await page.getByRole("button", { name: /Sign & Save Note/ }).click();
  await expect(page.getByText(/^Signed by /)).toBeVisible();
  return { patient, encounterId };
}

/**
 * At least `want` vacant beds on the board: beds left in Cleaning are turned
 * round the way housekeeping does (as in tests/transfers.spec.ts). Run as a
 * nurse or the front desk.
 */
async function ensureVacantBeds(page: Page, want: number): Promise<void> {
  const vacant = () => page.locator('a[href^="/beds/"][title$=" · Vacant"]').count();
  for (let i = 0; i < 30; i++) {
    await open(page, "/beds");
    if ((await vacant()) >= want) return;
    const cleaning = page.locator('a[href^="/beds/"][title*=" · Cleaning"]').first();
    if ((await cleaning.count()) === 0) break;
    await open(page, (await cleaning.getAttribute("href"))!);
    await page.getByRole("button", { name: /Mark Clean/ }).click();
    await toast(page, "Bed cleaned and ready for the next admission.");
  }
  expect(await vacant(), `${want} vacant beds on the board`).toBeGreaterThanOrEqual(want);
}

const resultRow = (page: Page, analyte: string) => page.locator(`[data-result-row="${analyte}"]`);
const revisions = (page: Page) => page.locator("[data-revision]");

async function openOrder(page: Page, id: string): Promise<void> {
  await page.goto(`/lab/results/${id}`);
  await expect(page.getByRole("heading", { name: RBS, exact: true })).toBeVisible();
}

/**
 * A new patient's random blood sugar: ordered by the doctor, collected and
 * entered (126) by the lab, not yet released. Returns the lab order id; ends
 * on the order's screen, as the lab.
 */
async function enteredBloodSugar(page: Page, p: NewPatient): Promise<string> {
  const patient = await walkIn(page, p);
  await signInAs(page, "doctor");
  await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));

  await signInAs(page, "lab");
  const waiting = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  await expect(waiting, "the blood sugar awaits collection").toHaveCount(1);
  await waiting.getByRole("button", { name: "Collect" }).click();
  await toast(page, "Sample collected.");
  await page.goto("/lab/results");
  const bench = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: RBS });
  const href = (await bench.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "";
  const id = href.match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
  expect(id, "the blood sugar on the bench").not.toBe("");

  await openOrder(page, id);
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  await entry.locator('input[name="v_0"]').fill("126");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await toast(page, "Results saved. The report now awaits pathologist release.");
  await expect(resultRow(page, GLUCOSE)).toContainText("126");
  return id;
}

/* ── Insurance ───────────────────────────────────────────────────────────── */

test("pre-authorisation: Enter after typing a partial amount decides nothing; Approve Partially records the partial approval", async ({
  page,
}) => {
  const p = await walkIn(page, person("Gowri Shankar Iyer", "Male", "44", "No. 18, Lloyds Road, Royapettah, Chennai 600014"), TPA);
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, p.uhid, DEPARTMENT);

  await signInAs(page, "insurance");
  const here = `/insurance/${encounterId}`;
  await open(page, here);
  const raise = page.locator('form:has(textarea[name="diagnosis"])');
  await raise.locator('textarea[name="diagnosis"]').fill("Acute febrile illness, under evaluation");
  await raise.locator('input[name="estimatedAmount"]').fill("25000");
  await raise.getByRole("button", { name: "Raise Pre-Authorisation" }).click();
  await toast(page, "Pre-authorisation request raised.");

  const decide = page.locator('form:has(input[name="approvedAmount"])');
  await expectGuarded(decide, "the payer's decision");
  const amount = decide.locator('input[name="approvedAmount"]');
  await amount.fill("18000");
  await enterSendsNothing(page, amount, "Amount approved");

  // From the server: the request still awaits the payer's decision.
  await open(page, here);
  await expect(decide, "the decision is still to be recorded").toBeVisible();
  await expect(page.getByText(PREAUTH_STATUS.requested, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Approved amount"), "nothing approved").toHaveCount(0);

  // Approve Partially, clicked, records the partial approval as before.
  await amount.fill("18000");
  await decide.getByRole("button", { name: "Approve Partially" }).click();
  await toast(page, "Payer decision recorded.");
  await expect(decide).toHaveCount(0);
  await expect(page.getByText(PREAUTH_STATUS.partially_approved, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Approved amount").first()).toHaveText(inr(18000));
  await expect(fact(page, "Not sanctioned")).toHaveText(inr(7000));
});

test("claim outcome: Enter in Settled or Disallowed records nothing; Record Settlement records the settlement", async ({ page }) => {
  const { encounterId } = await consultedVisit(
    page,
    person("Bhuvaneswari Raghunathan", "Female", "39", "No. 6, Venkatesa Agraharam, Mylapore, Chennai 600004"),
    TPA
  );

  await signInAs(page, "billing");
  await open(page, `/billing/${encounterId}`);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await toast(page, "All pending charges posted to the bill.");
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));

  await signInAs(page, "insurance");
  const here = `/insurance/claims/${encounterId}`;
  await open(page, here);
  await page.getByRole("button", { name: /^Submit Claim/ }).click();
  await toast(page, "Claim submitted to the payer.");

  const outcome = page.locator('form:has(input[name="settledAmount"])');
  await expectGuarded(outcome, "the claim outcome");
  const settled = outcome.locator('input[name="settledAmount"]');
  const disallowed = outcome.locator('input[name="disallowedAmount"]');
  const claimed = Number(await settled.getAttribute("max"));
  expect(claimed, "the claimed amount").toBeGreaterThan(100);
  await settled.fill(String(claimed - 100));
  await enterSendsNothing(page, settled, "Settled amount");
  await disallowed.fill("100");
  await enterSendsNothing(page, disallowed, "Disallowed");

  // From the server: the claim is still open, as submitted.
  await open(page, here);
  await expect(outcome, "the outcome is still to be recorded").toBeVisible();
  await expect(page.getByText(CLAIM_STATUS.submitted, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Settled"), "nothing settled").toHaveCount(0);

  // Record Settlement, clicked, records it as before.
  await settled.fill(String(claimed - 100));
  await disallowed.fill("100");
  await outcome.getByRole("button", { name: "Record Settlement" }).click();
  await toast(page, "Claim outcome recorded.");
  await expect(outcome).toHaveCount(0);
  await expect(page.getByText(CLAIM_STATUS.settled, { exact: true }).first()).toBeVisible();
  await expect(fact(page, "Settled")).toHaveText(inr(claimed - 100));
  await expect(fact(page, "Disallowed")).toHaveText(inr(100));
});

/* ── Admission ───────────────────────────────────────────────────────────── */

test("admission: Enter in the attendant or advance fields reserves no bed and admits no one; Confirm Admission admits", async ({
  page,
}) => {
  const p = await walkIn(page, person("Saravanan Pillai", "Male", "61", "No. 33, Gandhi Road, Tambaram, Chennai 600045"));
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, p.uhid, DEPARTMENT);
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous fluids.");
  await page.getByRole("button", { name: "Sign & Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);

  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 1);
  const here = `/admissions/${encounterId}/admit`;
  await open(page, here);
  const form = page.locator('form:has(input[name="attendantName"])');
  await expectGuarded(form, "the admission");
  const bed = form.locator('label:has(input[name="bedId"])').first();
  await bed.click();
  await expect(bed.locator('input[name="bedId"]')).toBeChecked();
  const attendant = form.locator('input[name="attendantName"]');
  const phone = form.locator('input[name="attendantPhone"]');
  const advance = form.locator('input[name="advanceAmount"]');
  await attendant.fill("Murali Krishnan");
  await enterSendsNothing(page, attendant, "Attendant Name");
  await phone.fill("9840012345");
  await enterSendsNothing(page, phone, "Attendant Phone");
  await enterSendsNothing(page, advance, "Advance Collected");

  // From the server: no bed reserved for the patient, and no stay opened.
  await open(page, here);
  await expect(page.getByText(/is reserved for this patient/), "no bed reserved").toHaveCount(0);
  await expect(form.getByRole("button", { name: "Confirm Admission" }), "still awaiting admission").toBeVisible();
  const inBed = page.locator(`a[href^="/beds/"][title*="(${p.uhid})"]`);
  await open(page, "/beds");
  await expect(inBed, "in no bed on the board").toHaveCount(0);

  // Confirm Admission, clicked, admits as before.
  await open(page, here);
  await bed.click();
  await attendant.fill("Murali Krishnan");
  await phone.fill("9840012345");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+$/);
  await pageShown(page);
  await expect(inBed, "in an occupied bed on the board").toHaveCount(1);
  await expect(inBed).toHaveAttribute("title", / · Occupied · /);
});

/* ── Laboratory ──────────────────────────────────────────────────────────── */

test("lab correction before release: Enter in the new value or the note saves nothing; Save Correction saves it", async ({ page }) => {
  const id = await enteredBloodSugar(page, person("Lakshmi Narayanan", "Female", "58", "No. 18, Bharathi Street, Mylapore, Chennai 600004"));

  const form = page.locator('form[data-revision-form="before_release"]');
  await expectGuarded(form, "the correction");
  const box = form.getByLabel(`New value for ${GLUCOSE}`);
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  await box.fill("162");
  await reason.selectOption("Transcription error");
  await enterSendsNothing(page, box, "the new value");
  await note.fill("Read off the analyser printout again");
  await enterSendsNothing(page, note, "the note");

  // From the server: the value entered is unchanged and no correction is listed.
  await openOrder(page, id);
  await expect(resultRow(page, GLUCOSE)).toContainText("126");
  await expect(resultRow(page, GLUCOSE)).not.toContainText("162");
  await expect(revisions(page)).toHaveCount(0);

  // Save Correction, clicked, saves it as before.
  await box.fill("162");
  await reason.selectOption("Transcription error");
  await note.fill("Read off the analyser printout again");
  await form.getByRole("button", { name: "Save Correction" }).click();
  await toast(page, "Correction saved (1 value). The report still awaits release.");
  await expect(resultRow(page, GLUCOSE)).toContainText("162");
  await expect(revisions(page)).toHaveCount(1);
});

test("lab amendment after release: Enter in the new value or the note amends nothing; Amend Result amends it", async ({ page }) => {
  const id = await enteredBloodSugar(page, person("Kamala Subramaniam", "Female", "63", "No. 9, Kutchery Road, Mylapore, Chennai 600004"));
  await page.getByRole("button", { name: "Release Report" }).click();
  await page.waitForURL(new RegExp(`/print/lab-report/${id}$`));
  await openOrder(page, id);

  const form = page.locator('form[data-revision-form="after_release"]');
  await expectGuarded(form, "the amendment");
  const box = form.getByLabel(`New value for ${GLUCOSE}`);
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  await box.fill("300");
  await reason.selectOption("Wrong sample tested");
  await enterSendsNothing(page, box, "the new value");
  await note.fill("Repeat on the correctly labelled tube");
  await enterSendsNothing(page, note, "the note");

  // From the server: the released value stands, and the report is not amended.
  await openOrder(page, id);
  await expect(resultRow(page, GLUCOSE)).toContainText("126");
  await expect(resultRow(page, GLUCOSE)).not.toContainText("Amended");
  await expect(revisions(page)).toHaveCount(0);

  // Amend Result, clicked, amends it as before.
  await box.fill("300");
  await reason.selectOption("Wrong sample tested");
  await note.fill("Repeat on the correctly labelled tube");
  await form.getByRole("button", { name: "Amend Result" }).click();
  await toast(page, /^Result amended \(1 value\)\./);
  await expect(resultRow(page, GLUCOSE)).toContainText("300");
  await expect(resultRow(page, GLUCOSE)).toContainText("Amended");
  await expect(revisions(page)).toHaveCount(1);
});

/* ── Single-button forms ─────────────────────────────────────────────────── */

test("close a visit: Enter in the note closes nothing; Close Visit closes it", async ({ page }) => {
  const p = await walkIn(page, person("Meenakshi Sundaram", "Female", "46", "No. 22, Lakshmi Road, T. Nagar, Chennai 600017"));
  await open(page, "/opd");
  const closer = rowFor(page, p.uhid).locator("[data-close-visit]");
  await closer.locator("summary").click();
  const form = closer.locator("form");
  await expectGuarded(form, "Close Visit");
  const reason = closer.getByRole("combobox", { name: "Reason for closing the visit" });
  const note = closer.getByRole("textbox", { name: "Note (optional)" });
  await reason.selectOption({ label: "Wrong patient" });
  await note.fill(`Booked against the wrong record at the desk (${RUN})`);
  await enterSendsNothing(page, note, "the closing note");

  // From the server: the visit is still waiting in the queue.
  await open(page, "/opd");
  await expect(rowFor(page, p.uhid)).toContainText("Waiting");

  // Close Visit, clicked, closes it as before.
  await closer.locator("summary").click();
  await reason.selectOption({ label: "Wrong patient" });
  await note.fill(`Booked against the wrong record at the desk (${RUN})`);
  await closer.getByRole("button", { name: "Close Visit", exact: true }).click();
  await toast(page, "Visit closed as Entered in Error. It has left the queues.");
  await pageShown(page);
  await expect(rowFor(page, p.uhid)).toHaveCount(0);
});

test("reverse a charge on a voided bill: Enter in the note reverses nothing; Reverse Charge reverses it", async ({ page }) => {
  const { encounterId } = await consultedVisit(page, person("Murali Venkatesan", "Male", "58", "No. 31, Nehru Street, Chromepet, Chennai 600044"));
  const description = `Nebulisation with Salbutamol (${RUN})`;
  const here = `/billing/${encounterId}`;
  const lines = (text: string) => panel(page, /^Posted Charges/).locator("tr[data-line-id]").filter({ hasText: text });

  await signInAs(page, "billing");
  await open(page, here);
  await page.getByRole("button", { name: /^Post All/ }).click();
  await toast(page, "All pending charges posted to the bill.");
  const addCharge = panel(page, /^Add Charge$/);
  await fillField(addCharge, /^Description/, description);
  await selectField(addCharge, /^Category/, "Procedure");
  await control(addCharge, /^Qty/).fill("1");
  await control(addCharge, /^Rate/).fill("450");
  await addCharge.getByRole("button", { name: "Add Charge" }).click();
  await expect(lines(description)).toHaveCount(1);
  await page.getByRole("button", { name: "Generate Final Bill" }).first().click();
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await open(page, here);
  await page.locator('select[name="reason"]').selectOption("Incorrect charges posted");
  await page.getByRole("button", { name: "Void Bill" }).click();
  await toast(page, /voided\. Correct the charges/);

  const row = lines(description);
  await row.getByText("Reverse", { exact: true }).click();
  const form = row.locator("form");
  await expectGuarded(form, "Reverse Charge");
  const note = form.locator('input[name="note"]');
  await form.locator('select[name="reason"]').selectOption("Charge posted in error");
  await note.fill("Nebulisation was advised, not given");
  await enterSendsNothing(page, note, "the reversal note");

  // From the server: no reversal entry.
  await open(page, here);
  await expect(lines(description)).toHaveCount(1);
  await expect(lines(`Reversal of ${description}`)).toHaveCount(0);

  // Reverse Charge, clicked, reverses it as before.
  await row.getByText("Reverse", { exact: true }).click();
  await form.locator('select[name="reason"]').selectOption("Charge posted in error");
  await note.fill("Nebulisation was advised, not given");
  await form.getByRole("button", { name: "Reverse Charge" }).click();
  await toast(page, `Charge reversed: ${description}.`);
  await expect(lines(`Reversal of ${description}`)).toHaveCount(1);
});

test("pharmacy: Enter in the quantity issues nothing; Issue dispenses it", async ({ page }) => {
  const { encounterId } = await consultedVisit(page, person("Dinesh Kumar Pandian", "Male", "38", "No. 5, Bharathiyar Road, Coimbatore 641044"));
  await prescribe(page, { name: STATIN, dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "10" });

  await signInAs(page, "pharmacy");
  const here = `/pharmacy/${encounterId}`;
  await open(page, here);
  const row = page.getByRole("row").filter({ hasText: STATIN }).first();
  const form = row.locator('form:has(input[name="prescriptionId"])');
  await expectGuarded(form, "Issue");
  const issued = row.locator("td").nth(2);
  const before = (await issued.innerText()).trim();
  const qty = form.locator('input[name="qty"]');
  await qty.fill("5");
  await enterSendsNothing(page, qty, "the quantity");

  // From the server: nothing issued.
  await open(page, here);
  await expect(issued).toHaveText(before);

  // Issue, clicked, dispenses as before.
  await qty.fill("5");
  await form.getByRole("button", { name: "Issue", exact: true }).click();
  await toast(page, "Medicine dispensed.");
  await open(page, here);
  await expect(issued).toHaveText("5");
});

test("cancel a follow-up: Enter in the reason cancels nothing; Cancel Follow-up cancels it", async ({ page }) => {
  const { encounterId } = await consultedVisit(page, person("Revathi Chandrasekaran", "Female", "34", "No. 7, Gandhi Street, Mylapore, Chennai 600004"));
  await recordFollowUp(page, "14", "Review with the fasting sugar report.");
  const here = `/doctor/consult/${encounterId}`;
  const followUp = panel(page, /^Follow-up$/);
  const form = followUp.locator('form:has(input[name="cancelReason"])');
  await expectGuarded(form, "Cancel Follow-up");
  const reason = form.locator('input[name="cancelReason"]');
  await reason.fill("Patient will review at a hospital near home");
  await enterSendsNothing(page, reason, "the reason for cancelling");

  // From the server: the follow-up is still recommended.
  await open(page, here);
  await expect(followUp).toContainText("Recommended");
  await expect(form).toBeVisible();

  // Cancel Follow-up, clicked, cancels it as before.
  await reason.fill("Patient will review at a hospital near home");
  await form.getByRole("button", { name: "Cancel Follow-up" }).click();
  await toast(page, "Follow-up cancelled.");
  await expect(form).toHaveCount(0);
});
