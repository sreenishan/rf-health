import { expect, test, type Locator, type Page, type Request } from "@playwright/test";
import { confirmVoidBill, generateFinalBill } from "./support/final-bill";
import { CLAIM_STATUS, PREAUTH_STATUS } from "../src/lib/constants";
import { inr } from "../src/lib/money";
import { openRevisionForm, releaseReport } from "./support/lab-release";
import {
  RUN,
  bookWalkIn,
  isoDay,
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
import {
  control,
  fillField,
  fillRemainingRequired,
  pageShown,
  panel,
  rowFor,
  rx,
  selectField,
  startDischarge,
} from "./support/ui";
import { submitClaim } from "./support/submit-claim";
import { draftAndSignSummary } from "./support/a-discharge";

/**
 * Owner decision, 20 Oct 2026: Enter never submits a consequential form.
 *
 * The browser submits a form when Enter is pressed in a one-line field, by
 * pressing the form's first submit button. On these forms that button decides
 * something: Approve in Full (after a partial amount was typed), Record
 * Settlement, Reserve Selected Bed (instead of Confirm Admission, and without
 * validation), Save Correction, Amend Result, Close Visit, Reverse Charge,
 * Issue, Cancel Follow-up, Move Patient, Change Consultant, Record Decision,
 * Reschedule Surgery; and, added by the owner later the same day, Complete
 * Discharge, Save Round Note (a signed note cannot be edited), Schedule
 * Surgery, Receive Into Store and Add Charge. Each now opens on
 * `<NoImplicitSubmit />`, so Enter sends nothing, and each explicit button
 * still works exactly as before. Each test types into the form, presses Enter
 * in its fields (nothing is posted, nothing changes on the server), then
 * clicks the button and sees the work done.
 *
 * Enter in a date or time field, or on a radio button (a bed tile, a surgery
 * decision), is a case of its own: the browser passes over a disabled default
 * button there and presses the first real one, so only the guard's Enter key
 * handler stops it. The admission, bed tile, Record Decision, Schedule
 * Surgery, Reschedule Surgery, Receive Batch and discharge tests press Enter
 * there.
 *
 * Since step 3 the discharge summary is drafted on its own page (its one-line
 * fields are pressed there) and the chart's discharge form is Complete
 * Discharge alone, so its test adds a text field and a date field to that
 * form, as a field would be drawn, and presses Enter in those.
 *
 * The rule over every form in the source is tests/no-implicit-submit.spec.ts.
 * The consultation note's own test is tests/note-enter-key.spec.ts.
 *
 * Each test sets up its own patient, so one failing never skips the others.
 * WRITES DATA (nineteen patients: sixteen with OPD visits, seven of them
 * advised admission, and three with surgery cases; a pre-authorisation, a
 * final bill and a settled claim; six admissions, one of them with a signed
 * round note and one discharged, and a reserved bed; a bed move and a change
 * of consultant; two lab orders corrected or amended; a closed visit; a voided
 * bill with a reversal, and a manual charge on another bill; a dispensed line;
 * a ward indent raised and issued; a stock batch received; a cancelled
 * follow-up; a surgery case deferred, one scheduled, moved and cancelled, and
 * one scheduled and cancelled; beds in Cleaning marked clean when the board
 * has too few vacant ones): run it against a disposable server, or reset the
 * demo afterwards.
 */

const DEPARTMENT = "General Medicine";
const TPA = "Arogya TPA Services";
const STATIN = "Tab. Atorvastatin 10mg";
const RBS = "Random Blood Sugar (RBS)";
const GLUCOSE = "Blood Glucose, Random";

/* ── People ──────────────────────────────────────────────────────────────── */

let seq = 0;
/** A new patient for this run: realistic details, a mobile number unique to the run (prefixes 70 to 89). */
function person(name: string, sex: "Male" | "Female", age: string, address: string): NewPatient {
  seq += 1;
  return { name, sex, age, address, phone: `${69 + seq}${RUN}` };
}

/* ── What Enter does ─────────────────────────────────────────────────────── */

/**
 * Wait until the page's script has taken the form over. Before then only the
 * guard's disabled default button is there, which stops Enter in a text-type
 * field but not in a date or time field or on a radio button; after it, the
 * guard's Enter key handler stops those too. The probe is an Enter keydown
 * the page sends itself, on which the browser takes no action: the handler
 * cancels it. Where there is no handler (code from before it), this gives up
 * after five seconds and the real Enter shows what it does.
 */
async function scriptReady(field: Locator): Promise<void> {
  await field.page().waitForLoadState("networkidle");
  const cancelled = () =>
    field.evaluate((el) => {
      const probe = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
      el.dispatchEvent(probe);
      return probe.defaultPrevented;
    });
  for (let i = 0; i < 25 && !(await cancelled()); i++) await field.page().waitForTimeout(200);
}

/**
 * Press Enter in `field` and wait a moment: nothing is posted to the screen
 * (no server action, and no form sent without script), the screen stays where
 * it was, and what was typed (or, on a radio button or checkbox, chosen) is
 * still there.
 */
async function enterSendsNothing(page: Page, field: Locator, what: string): Promise<void> {
  await scriptReady(field);
  const here = page.url();
  const path = new URL(here).pathname;
  const checkable = await field.evaluate((el) => el instanceof HTMLInputElement && (el.type === "radio" || el.type === "checkbox"));
  const checked = checkable && (await field.isChecked());
  const value = checkable ? "" : await field.inputValue();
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
  if (checkable) await expect(field, `${what} is still chosen as it was`).toBeChecked({ checked });
  else await expect(field, `what was typed in ${what} is kept`).toHaveValue(value);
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

/**
 * Add a one-line field of `type` to `form`, as a field of the form would be
 * drawn, and return it. It has no name, so nothing of it is posted. Added once
 * the page's script has taken the form over, so React leaves it in place.
 */
async function addOneLineField(form: Locator, type: "text" | "date"): Promise<Locator> {
  await form.page().waitForLoadState("networkidle");
  await form.evaluate((f, t) => {
    const input = document.createElement("input");
    input.type = t;
    input.setAttribute("data-enter-probe", t);
    input.setAttribute("aria-label", `Added ${t} field`);
    f.appendChild(input);
  }, type);
  const field = form.locator(`input[data-enter-probe="${type}"]`);
  await expect(field).toHaveCount(1);
  return field;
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

/** A new patient's General Medicine walk-in, signed off by the doctor with admission advised. Ends on the doctor's queue. */
async function advisedAdmission(page: Page, p: NewPatient): Promise<{ patient: Registered; encounterId: string }> {
  const patient = await walkIn(page, p);
  await signInAs(page, "doctor");
  const encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await fillRemainingRequired(noteForm(page), "Admit for observation and intravenous fluids.");
  await page.getByRole("button", { name: "Sign & Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);
  return { patient, encounterId };
}

/** The admission form of a visit advised admission. */
const admissionForm = (page: Page) => page.locator('form:has(input[name="attendantName"])');

/**
 * A new patient admitted by the front desk into the first vacant bed, with a
 * second bed left vacant to move to. Returns the stay's id on the ward list.
 */
async function admittedStay(page: Page, p: NewPatient): Promise<{ patient: Registered; admissionId: string }> {
  const { patient, encounterId } = await advisedAdmission(page, p);
  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 2);
  await open(page, `/admissions/${encounterId}/admit`);
  const form = admissionForm(page);
  await form.locator('label:has(input[name="bedId"])').first().click();
  await form.locator('input[name="attendantName"]').fill("Murali Krishnan");
  await form.locator('input[name="attendantPhone"]').fill("9840012345");
  // The admission type starts empty and is required (UI-B2-PREFILL): chosen as the old default was.
  await form.locator('select[name="admissionType"]').selectOption("Planned");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+$/);

  await signInAs(page, "nurse");
  await open(page, "/nurse/inpatients");
  const href = await rowFor(page, patient.uhid).locator('a[href^="/nurse/inpatients/"]').first().getAttribute("href");
  const admissionId = href?.match(/\/nurse\/inpatients\/(\d+)$/)?.[1] ?? "";
  expect(admissionId, "the stay on the ward list").not.toBe("");
  return { patient, admissionId };
}

/** The stay's bed moves and consultant changes, on the ward and inpatient charts. */
const movesPanel = (page: Page) => panel(page, "Bed Moves and Consultant Changes");
const NO_MOVES = "No bed moves or consultant changes during this stay.";

const OBG_SURGEON = "Dr. Padmaja Nair · Obstetrics & Gynaecology";
/** A calendar day `days` from today, as date fields take it. */
function dayAhead(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return isoDay(d);
}
/** This run's theatre day, months ahead, and an hour on it, so runs do not book over each other. */
const SURGERY_DAY = dayAhead(60 + Math.floor(Math.random() * 240));
const SURGERY_HOUR = 8 + Math.floor(Math.random() * 6);
/** A Start value on this run's theatre day. */
const slot = (hour: number) => `${SURGERY_DAY}T${String(hour).padStart(2, "0")}:00`;

/**
 * A new patient's surgery case, planned by the doctor for the gynaecologist
 * and sent for review. Returns its path; ends on it, as the doctor.
 */
async function caseUnderReview(page: Page, p: NewPatient, procedure: string): Promise<string> {
  await signInAs(page, "front_desk");
  const patient = await registerPatient(page, p);
  await signInAs(page, "doctor");
  await open(page, `/surgeries/new?patientId=${patient.id}`);
  await page.getByLabel("Procedure").fill(procedure);
  await page.getByLabel("Surgeon").selectOption({ label: OBG_SURGEON });
  await page.getByRole("button", { name: "Plan Surgery" }).click();
  await page.waitForURL(/\/surgeries\/\d+$/);
  const here = new URL(page.url()).pathname;
  await page.getByRole("button", { name: "Send for Review" }).click();
  await toast(page, /^Sent for review\./);
  await expect(page.getByRole("button", { name: "Record Decision" })).toBeVisible();
  return here;
}

const decisionForm = (page: Page) => page.locator('form:has(input[name="reviewOn"])');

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
  await toast(page, "Results saved. The report now awaits release by the laboratory.");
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
  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));

  await signInAs(page, "insurance");
  const here = `/insurance/claims/${encounterId}`;
  await open(page, here);
  await submitClaim(page);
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

test("admission: Enter in the attendant fields reserves no bed and admits no one; Confirm Admission admits", async ({
  page,
}) => {
  const { patient: p, encounterId } = await advisedAdmission(
    page,
    person("Saravanan Pillai", "Male", "61", "No. 33, Gandhi Road, Tambaram, Chennai 600045")
  );

  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 1);
  const here = `/admissions/${encounterId}/admit`;
  await open(page, here);
  const form = admissionForm(page);
  await expectGuarded(form, "the admission");
  const bed = form.locator('label:has(input[name="bedId"])').first();
  await bed.click();
  await expect(bed.locator('input[name="bedId"]')).toBeChecked();
  const attendant = form.locator('input[name="attendantName"]');
  const phone = form.locator('input[name="attendantPhone"]');
  // The advance is no longer typed on the admission form (billing payments, 24 Nov 2026): it is a deposit
  // receipt taken after admission, so the form has no advance field to press Enter in.
  await expect(form.locator('input[name="advanceAmount"]')).toHaveCount(0);
  await attendant.fill("Murali Krishnan");
  await enterSendsNothing(page, attendant, "Attendant Name");
  await phone.fill("9840012345");
  await enterSendsNothing(page, phone, "Attendant Phone");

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
  // The admission type starts empty and is required (UI-B2-PREFILL): chosen as the old default was.
  await form.locator('select[name="admissionType"]').selectOption("Planned");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+$/);
  await pageShown(page);
  await expect(inBed, "in an occupied bed on the board").toHaveCount(1);
  await expect(inBed).toHaveAttribute("title", / · Occupied · /);
});

test("admission: Enter in Admitted On (a date and time field) reserves no bed and admits no one; Confirm Admission admits", async ({
  page,
}) => {
  const { patient: p, encounterId } = await advisedAdmission(
    page,
    person("Thenmozhi Arumugam", "Female", "57", "No. 14, Kambar Street, Saidapet, Chennai 600015")
  );

  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 1);
  const here = `/admissions/${encounterId}/admit`;
  await open(page, here);
  const form = admissionForm(page);
  await expectGuarded(form, "the admission");
  const bed = form.locator('label:has(input[name="bedId"])').first();
  await bed.click();
  await expect(bed.locator('input[name="bedId"]')).toBeChecked();
  const attendant = form.locator('input[name="attendantName"]');
  const phone = form.locator('input[name="attendantPhone"]');
  await attendant.fill("Arumugam Velu");
  await phone.fill("9840054321");
  // Without the guard's key handler, Enter here presses Reserve Selected Bed, unvalidated.
  await enterSendsNothing(page, form.locator('input[name="admittedAt"]'), "Admitted On");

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
  await attendant.fill("Arumugam Velu");
  await phone.fill("9840054321");
  // The admission type starts empty and is required (UI-B2-PREFILL): chosen as the old default was.
  await form.locator('select[name="admissionType"]').selectOption("Planned");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+$/);
  await pageShown(page);
  await expect(inBed, "in an occupied bed on the board").toHaveCount(1);
});

test("admission: Enter on a bed tile (a radio button) reserves nothing; Reserve Selected Bed reserves it", async ({ page }) => {
  const { encounterId } = await advisedAdmission(
    page,
    person("Ilango Sivakumar", "Male", "66", "No. 2, Pillaiyar Koil Street, Villivakkam, Chennai 600049")
  );

  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 1);
  const here = `/admissions/${encounterId}/admit`;
  await open(page, here);
  const form = admissionForm(page);
  await expectGuarded(form, "the admission");
  const bed = form.locator('label:has(input[name="bedId"])').first();
  await bed.click();
  const tile = bed.locator('input[name="bedId"]');
  await expect(tile).toBeChecked();
  // Without the guard's key handler, Enter here presses Reserve Selected Bed.
  await enterSendsNothing(page, tile, "the chosen bed tile");

  // From the server: no bed reserved for the patient.
  await open(page, here);
  await expect(page.getByText(/is reserved for this patient/), "no bed reserved").toHaveCount(0);
  await expect(form.getByRole("button", { name: "Confirm Admission" }), "still awaiting admission").toBeVisible();

  // Reserve Selected Bed, clicked, reserves it as before.
  await bed.click();
  await form.getByRole("button", { name: "Reserve Selected Bed" }).click();
  await toast(page, "Bed reserved for this admission.");
  await expect(page.getByText(/is reserved for this patient/)).toBeVisible();
});

/* ── Transfers during a stay ─────────────────────────────────────────────── */

test("move a patient: Enter in the note moves no one; Move Patient moves them", async ({ page }) => {
  const { admissionId } = await admittedStay(
    page,
    person("Kannagi Ramalingam", "Female", "70", "No. 8, Kalaignar Street, Ashok Nagar, Chennai 600083")
  );
  const here = `/nurse/inpatients/${admissionId}`;
  await open(page, here);
  const form = page.locator("form[data-transfer-form]");
  await expectGuarded(form, "Move Patient");
  const toBed = form.locator('select[name="toBedId"]');
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  await toBed.selectOption({ index: 1 });
  const target = await toBed.inputValue();
  const targetText = (await toBed.locator(`option[value="${target}"]`).innerText()).trim();
  await reason.selectOption("Step-up of care");
  await note.fill("Needs closer monitoring overnight.");
  await enterSendsNothing(page, note, "the note");

  // From the server: still in the bed admitted into, no move recorded.
  await open(page, here);
  await expect(movesPanel(page)).toContainText(NO_MOVES);
  await expect(panel(page, "Move to Another Bed")).not.toContainText(`Now in ${targetText}`);

  // Move Patient, clicked, moves them as before.
  await toBed.selectOption(target);
  await reason.selectOption("Step-up of care");
  await note.fill("Needs closer monitoring overnight.");
  await form.getByRole("button", { name: "Move Patient" }).click();
  await toast(page, `moved to ${targetText}.`);
  await expect(movesPanel(page).locator('[data-movement="bed"]')).toHaveCount(1);
  await expect(panel(page, "Move to Another Bed")).toContainText(`Now in ${targetText}`);
});

test("change consultant: Enter in the note hands nothing over; Change Consultant hands the stay over", async ({ page }) => {
  const { admissionId } = await admittedStay(
    page,
    person("Rajendran Muthusamy", "Male", "59", "No. 27, Sannathi Street, Thiruvanmiyur, Chennai 600041")
  );
  await signInAs(page, "doctor");
  const here = `/doctor/inpatients/${admissionId}`;
  await open(page, here);
  const form = page.locator("form[data-consultant-form]");
  await expectGuarded(form, "Change Consultant");
  const to = form.locator('select[name="toConsultantId"]');
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  await to.selectOption({ index: 1 });
  const next = await to.inputValue();
  const nextName = (await to.locator(`option[value="${next}"]`).innerText()).split(" · ")[0].trim();
  await reason.selectOption("Consultant unavailable or on leave");
  await note.fill("On leave until Monday.");
  await enterSendsNothing(page, note, "the note");

  // From the server: the same treating consultant, no change recorded.
  await open(page, here);
  await expect(movesPanel(page)).toContainText(NO_MOVES);
  await expect(panel(page, "Treating Consultant").locator("header")).not.toContainText(nextName);

  // Change Consultant, clicked, hands the stay over as before.
  await to.selectOption(next);
  await reason.selectOption("Consultant unavailable or on leave");
  await note.fill("On leave until Monday.");
  await form.getByRole("button", { name: "Change Consultant" }).click();
  await toast(page, `${nextName} is now the treating consultant.`);
  await expect(movesPanel(page).locator('[data-movement="consultant"]')).toHaveCount(1);
  await expect(panel(page, "Treating Consultant").locator("header")).toContainText(nextName);
});

/* ── Inpatient chart ─────────────────────────────────────────────────────── */

/** The ward round note on the doctor's inpatient chart. */
const roundForm = (page: Page) => page.locator("form").filter({ has: page.getByRole("button", { name: "Save Round Note" }) });
/** The signed round notes on the chart. */
const roundNotes = (page: Page) => page.getByRole("heading", { level: 3, name: "Ward Round Note", exact: true });
/** The discharge form on the doctor's inpatient chart: Complete Discharge alone since step 3. */
const dischargeForm = (page: Page) => page.locator("form").filter({ has: page.locator("button", { hasText: "Complete Discharge" }) });
/** The chart's panel once the stay is discharged. */
const discharged = (page: Page) => page.getByRole("heading", { name: "Discharged", exact: true });

test("ward round note: Enter in an examination field signs nothing; Save Round Note signs it", async ({ page }) => {
  const { admissionId } = await admittedStay(
    page,
    person("Selvaraj Annamalai", "Male", "64", "No. 15, Market Road, Pallavaram, Chennai 600043")
  );
  await signInAs(page, "doctor");
  const here = `/doctor/inpatients/${admissionId}`;
  await open(page, here);
  const form = roundForm(page);
  await expectGuarded(form, "Save Round Note");
  await expect(roundNotes(page), "no round note yet").toHaveCount(0);
  const today = "Fever settled since last evening; taking orals well.";
  const subjective = form.getByRole("textbox", { name: "Subjective / Complaints Today", exact: true });
  const cvs = form.getByRole("textbox", { name: "Cardiovascular (CVS)", exact: true });
  const cns = form.getByRole("textbox", { name: "Central Nervous System (CNS)", exact: true });
  const fill = async () => {
    await subjective.fill(today);
    await cvs.fill("S1 S2 heard, no murmur");
    await cns.fill("Conscious, oriented");
    // Every required field filled, so nothing but the guard stands between Enter and a signed note.
    await fillRemainingRequired(form, today);
  };
  await fill();
  await enterSendsNothing(page, cvs, "CVS");
  await enterSendsNothing(page, cns, "CNS");

  // From the server: no round note signed.
  await open(page, here);
  await expect(roundNotes(page), "no round note signed").toHaveCount(0);

  // Save Round Note, clicked, signs it as before.
  await fill();
  await form.getByRole("button", { name: "Save Round Note" }).click();
  await toast(page, "Round note signed and saved.");
  await expect(roundNotes(page)).toHaveCount(1);
});

test("discharge: Enter in a one-line field of the summary saves nothing; Enter on the discharge form discharges no one; Complete Discharge discharges", async ({ page }) => {
  const { admissionId } = await admittedStay(
    page,
    person("Pushpavalli Natarajan", "Female", "68", "No. 4, Kovil Street, Kodambakkam, Chennai 600024")
  );
  await signInAs(page, "doctor");
  const here = `/doctor/inpatients/${admissionId}`;

  // Step 3: the summary is drafted on its own page. Enter in one of its
  // one-line fields saves no draft.
  const summaryPath = `/summaries/${admissionId}`;
  await open(page, summaryPath);
  const draft = page.locator("form").filter({ has: page.getByRole("button", { name: "Save Draft" }) });
  await expectGuarded(draft, "Save Draft");
  await draft.locator('select[name="f_dischargeType"]').selectOption("normal");
  await draft.locator('textarea[name="f_finalDiagnosis"]').fill("Urinary tract infection, resolved.");
  const cause = draft.locator('input[name="f_deathUnderlyingCause"]');
  await cause.fill("Not applicable");
  await enterSendsNothing(page, cause, "a one-line field of the summary draft");
  const followUp = draft.locator('input[name="f_followUpDate"]');
  await followUp.fill(dayAhead(7));
  await enterSendsNothing(page, followUp, "the follow-up date of the summary draft");
  // From the server: no draft saved.
  await page.evaluate(() => sessionStorage.clear());
  await open(page, summaryPath);
  await expect(panel(page, /^Start the Discharge Summary$/), "no draft saved").toHaveCount(1);

  // Drafted and signed by its buttons, so the chart offers the discharge.
  await draftAndSignSummary(page, Number(admissionId), {
    finalDiagnosis: "Urinary tract infection, resolved.",
    courseInHospital: "Intravenous antibiotics for three days, then oral; afebrile from day 2.",
    conditionAtDischarge: "Recovered, afebrile and ambulant.",
  });

  await open(page, here);
  const form = dischargeForm(page);
  await expectGuarded(form, "Complete Discharge");
  // The form sits behind "Start discharge" (D-43).
  await startDischarge(page);
  // The discharge form is the button alone: without the guard, Enter in a
  // one-line field of the form presses Complete Discharge (in a date field
  // even past the disabled default button).
  const text = await addOneLineField(form, "text");
  await text.fill("Review in the medical OPD after one week");
  await enterSendsNothing(page, text, "a one-line field of the discharge form");
  const date = await addOneLineField(form, "date");
  await date.fill(dayAhead(7));
  await enterSendsNothing(page, date, "a date field of the discharge form");

  // From the server: still admitted.
  await open(page, here);
  await expect(form, "the discharge is still to be completed").toHaveCount(1);
  await expect(discharged(page), "not discharged").toHaveCount(0);

  // Complete Discharge, clicked, discharges as before.
  await startDischarge(page);
  await form.getByRole("button", { name: /Complete Discharge/ }).click();
  await page.waitForURL(/\/print\/discharge-summary\/\d+$/);
  await open(page, here);
  await expect(discharged(page)).toHaveCount(1);
  await expect(form, "nothing left to discharge").toHaveCount(0);
});

/* ── Laboratory ──────────────────────────────────────────────────────────── */

test("lab correction before release: Enter in the new value or the note saves nothing; Save Correction saves it", async ({ page }) => {
  const id = await enteredBloodSugar(page, person("Lakshmi Narayanan", "Female", "58", "No. 18, Bharathi Street, Mylapore, Chennai 600004"));

  const form = page.locator('form[data-revision-form="before_release"]');
  await expectGuarded(form, "the correction");
  const box = form.getByLabel(`New value for ${GLUCOSE}`);
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  // The form sits behind "Correct a value before release…" (UI-30).
  await openRevisionForm(form);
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
  await openRevisionForm(form);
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
  // Release Report asks once, inline (D-43); Confirm releases.
  await releaseReport(page);
  await page.waitForURL(new RegExp(`/print/lab-report/${id}$`));
  await openOrder(page, id);

  const form = page.locator('form[data-revision-form="after_release"]');
  await expectGuarded(form, "the amendment");
  const box = form.getByLabel(`New value for ${GLUCOSE}`);
  const reason = form.locator('select[name="reason"]');
  const note = form.locator('input[name="note"]');
  // The form sits behind "Amend a released result…" (UI-30).
  await openRevisionForm(form);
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
  await openRevisionForm(form);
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
  await generateFinalBill(page);
  await page.waitForURL(new RegExp(`/print/bill/${encounterId}$`));
  await open(page, here);
  await page.locator('select[name="reason"]').selectOption("Incorrect charges posted");
  await confirmVoidBill(page);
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

test("add a charge: Enter in the description, Qty or Rate adds nothing; Add Charge adds it to the bill", async ({ page }) => {
  const { encounterId } = await consultedVisit(page, person("Arulmozhi Varadarajan", "Female", "52", "No. 10, Car Street, Triplicane, Chennai 600005"));
  const description = `Dressing of abrasion, left forearm (${RUN})`;
  const here = `/billing/${encounterId}`;
  const lines = panel(page, /^Posted Charges/).locator("tr[data-line-id]").filter({ hasText: description });

  await signInAs(page, "billing");
  await open(page, here);
  const addCharge = panel(page, /^Add Charge$/);
  const form = page.locator("form[data-add-charge]");
  await expectGuarded(form, "Add Charge");
  const what = control(addCharge, /^Description/);
  const qty = control(addCharge, /^Qty/);
  const rate = control(addCharge, /^Rate/);
  const fill = async () => {
    await what.fill(description);
    await selectField(addCharge, /^Category/, "Procedure");
    await qty.fill("1");
    await rate.fill("150");
  };
  await fill();
  await enterSendsNothing(page, what, "Description");
  await enterSendsNothing(page, qty, "Qty");
  await enterSendsNothing(page, rate, "Rate");

  // From the server: nothing added to the bill.
  await open(page, here);
  await expect(lines, "no such charge on the bill").toHaveCount(0);

  // Add Charge, clicked, adds it as before.
  await fill();
  await form.getByRole("button", { name: "Add Charge" }).click();
  await toast(page, "Charge added to the bill.");
  await expect(lines).toHaveCount(1);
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

test("ward indent: Enter in the quantity issues nothing; Issue issues it to the ward", async ({ page }) => {
  await signInAs(page, "pharmacy");
  const here = "/pharmacy/indents";
  await open(page, here);
  /** The open indents the store can issue now, by id. */
  const issuable = () =>
    page.locator('form input[name="indentId"]').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value));
  const before = new Set(await issuable());
  const raise = page.locator('form:has(input[name="qtyRequested"])');
  await raise.locator('select[name="wardId"]').selectOption({ index: 1 });
  const drug = raise.locator('select[name="drugId"] option').filter({ hasText: new RegExp(`^${rx(STATIN)}`) }).first();
  await raise.locator('select[name="drugId"]').selectOption((await drug.getAttribute("value"))!);
  await raise.locator('input[name="qtyRequested"]').fill("6");
  await raise.getByRole("button", { name: "Raise Indent" }).click();
  await toast(page, "Ward indent raised.");
  await open(page, here);
  const mine = (await issuable()).filter((id) => !before.has(id));
  expect(mine, "the new indent, issuable from a batch on the shelf").toHaveLength(1);

  const form = page.locator(`form:has(input[name="indentId"][value="${mine[0]}"])`);
  await expectGuarded(form, "Issue (ward indent)");
  const qty = form.locator('input[name="qty"]');
  await qty.fill("4");
  await enterSendsNothing(page, qty, "the quantity to issue");

  // From the server: the indent is still open.
  await open(page, here);
  await expect(form, "still waiting on the store").toHaveCount(1);

  // Issue, clicked, issues it as before.
  await qty.fill("4");
  // The row action names its drug and ward ("Issue <drug>, <ward>"), as the other row actions name their row.
  await form.getByRole("button", { name: /^Issue .+, / }).click();
  await toast(page, "Indent issued to the ward.");
  await expect(form).toHaveCount(0);
});

/** A seeded drug-master item, as the Receive Batch drug list names it (as in tests/goods-inward.spec.ts). */
const CETIRIZINE = "Tab. Cetirizine 10mg · Tablet";

test("goods inward: Enter in Batch No., Quantity or Expiry receives nothing; Receive Into Store receives the batch", async ({ page }) => {
  await signInAs(page, "pharmacy");
  const here = "/pharmacy/stock";
  /** Open the screen and wait for its script: a value typed before it can be lost (tests/goods-inward.spec.ts). */
  const openStock = async () => {
    await open(page, here);
    await page.waitForLoadState("networkidle");
  };
  await openStock();
  const form = panel(page, /^Receive Batch$/).locator("form");
  await expectGuarded(form, "Receive Into Store");
  const batchNo = `EG${RUN}B`;
  const batch = form.locator('input[name="batchNo"]');
  const qty = form.locator('input[name="qty"]');
  const expiry = form.locator('input[name="expiryAt"]');
  const ledger = panel(page, /Drug Master & Batches/).getByRole("row").filter({ hasText: new RegExp(`\\b${rx(batchNo)}\\b`) });
  const fill = async () => {
    await form.locator('select[name="drugId"]').selectOption({ label: CETIRIZINE });
    await batch.fill(batchNo);
    await qty.fill("120");
    await expiry.fill(dayAhead(400));
  };
  await fill();
  await enterSendsNothing(page, batch, "Batch No.");
  await enterSendsNothing(page, qty, "Quantity");
  // Without the guard's key handler, Enter in Expiry (a date field) presses Receive Into Store.
  await enterSendsNothing(page, expiry, "Expiry");

  // From the server: no such batch in the store.
  await openStock();
  await expect(ledger, "the batch was not received").toHaveCount(0);

  // Receive Into Store, clicked, receives it as before.
  await fill();
  await form.getByRole("button", { name: "Receive Into Store" }).click();
  await toast(page, "Stock batch received.");
  await expect(ledger).toHaveCount(1);
  await expect(ledger).toContainText("120 tablets on the shelf");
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

/* ── Surgery ─────────────────────────────────────────────────────────────── */

test("surgery decision: Enter in Review on, or on the decision chosen, records nothing; Record Decision records it", async ({ page }) => {
  const here = await caseUnderReview(
    page,
    person("Vasanthi Gopalakrishnan", "Female", "42", "No. 11, Thyagaraja Street, Alwarpet, Chennai 600018"),
    "Laparoscopic ovarian cystectomy, right ovary"
  );
  const notes = "Haemoglobin 9.2 g/dL; correct the anaemia first and review again.";
  const review = dayAhead(14);

  const form = decisionForm(page);
  await expectGuarded(form, "Record Decision");
  const deferred = form.getByRole("radio", { name: /^Deferred/ });
  const notesBox = form.getByLabel("Decision notes");
  const reviewOn = form.locator('input[name="reviewOn"]');
  await deferred.check();
  await notesBox.fill(notes);
  await reviewOn.fill(review);
  // Without the guard's key handler, Enter in either presses Record Decision.
  await enterSendsNothing(page, reviewOn, "Review on");
  await enterSendsNothing(page, deferred, "the decision chosen");

  // From the server: still under review, nothing decided.
  await open(page, here);
  await expect(form.getByRole("button", { name: "Record Decision" }), "the decision is still to be recorded").toBeVisible();
  await expect(panel(page, "Status History")).not.toContainText("Deferred");

  // Record Decision, clicked, records it as before.
  await deferred.check();
  await notesBox.fill(notes);
  await reviewOn.fill(review);
  await form.getByRole("button", { name: "Record Decision" }).click();
  await toast(page, /^Recorded: deferred\. Review on /);
  await expect(page.getByRole("button", { name: "Record Decision" })).toHaveCount(0);
  await expect(panel(page, "Status History")).toContainText("Deferred");
});

test("surgery schedule: Enter in Start or Duration books nothing; Schedule Surgery books the slot", async ({ page }) => {
  const here = await caseUnderReview(
    page,
    person("Kalaiselvi Murugan", "Female", "36", "No. 19, Pillaiyar Koil Street, Ayanavaram, Chennai 600023"),
    "Hysteroscopic polypectomy"
  );
  // Found fit, by clicking, as before.
  const decision = decisionForm(page);
  await decision.getByRole("radio", { name: /^Fit for surgery/ }).check();
  await decision.getByLabel("Decision notes").fill("Fit for surgery under general anaesthesia; haemoglobin 12.4 g/dL.");
  await decision.getByRole("button", { name: "Record Decision" }).click();
  await toast(page, /^Recorded: fit for surgery\./);

  const book = page.getByRole("button", { name: "Schedule Surgery", exact: true });
  const form = page.locator("form").filter({ has: book });
  await expectGuarded(form, "Schedule Surgery");
  const start = form.locator('input[name="scheduledAt"]');
  const duration = form.locator('input[name="durationMinutes"]');
  // Clear of the reschedule test's two slots for the same surgeon, on this run's theatre day.
  const at = slot(SURGERY_HOUR + 4);
  const fill = async () => {
    await start.fill(at);
    await form.locator('select[name="theatre"]').selectOption("Minor OT");
    await duration.fill("45");
  };
  await fill();
  // Without the guard's key handler, Enter in Start presses Schedule Surgery.
  await enterSendsNothing(page, start, "Start");
  await enterSendsNothing(page, duration, "Duration");

  // From the server: found fit, not booked into a slot.
  await open(page, here);
  await expect(book, "still to be scheduled").toBeVisible();
  await expect(page.getByRole("button", { name: "Mark Completed" }), "no surgery day").toHaveCount(0);

  // Schedule Surgery, clicked, books the slot as before.
  await fill();
  await book.click();
  await toast(page, /^Surgery scheduled in Minor OT/);
  await expect(book).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Mark Completed" })).toBeVisible();
  await expect(page.locator('form:has(input[name="scheduledAt"]):has(input[name="reason"]) input[name="scheduledAt"]')).toHaveValue(at);

  // Cancelled, so the slot is free again for later runs.
  await page.getByLabel("Reason for cancelling").fill("Patient chose to have the procedure nearer home");
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await toast(page, /^Surgery cancelled\./);
});

test("surgery reschedule: Enter in Start or in the reason moves nothing; Reschedule Surgery moves it", async ({ page }) => {
  const here = await caseUnderReview(
    page,
    person("Sumathi Balakrishnan", "Female", "47", "No. 5, Ellaiamman Koil Street, West Mambalam, Chennai 600033"),
    "Diagnostic hysterolaparoscopy"
  );
  // Found fit and booked into a slot, by clicking, as before.
  const decision = decisionForm(page);
  await decision.getByRole("radio", { name: /^Fit for surgery/ }).check();
  await decision.getByLabel("Decision notes").fill("Fit for surgery under general anaesthesia; haemoglobin 12.1 g/dL.");
  await decision.getByRole("button", { name: "Record Decision" }).click();
  await toast(page, /^Recorded: fit for surgery\./);
  const schedule = page.locator('form:has(input[name="scheduledAt"])');
  await schedule.locator('input[name="scheduledAt"]').fill(slot(SURGERY_HOUR));
  await schedule.locator('select[name="theatre"]').selectOption("Minor OT");
  await schedule.locator('input[name="durationMinutes"]').fill("60");
  await schedule.getByRole("button", { name: "Schedule Surgery" }).click();
  await toast(page, /^Surgery scheduled in Minor OT/);

  const form = page.locator('form:has(input[name="scheduledAt"]):has(input[name="reason"])');
  await expectGuarded(form, "Reschedule Surgery");
  const start = form.locator('input[name="scheduledAt"]');
  const reason = form.locator('input[name="reason"]');
  const why = "Theatre list reshuffled for an emergency case";
  await expect(start).toHaveValue(slot(SURGERY_HOUR));
  await start.fill(slot(SURGERY_HOUR + 2));
  await reason.fill(why);
  // Without the guard's key handler, Enter in Start presses Reschedule Surgery.
  await enterSendsNothing(page, start, "Start");
  await enterSendsNothing(page, reason, "the reason for rescheduling");

  // From the server: still in its first slot.
  await open(page, here);
  await expect(start, "still booked at the first time").toHaveValue(slot(SURGERY_HOUR));
  await expect(panel(page, "Status History")).not.toContainText("Rescheduled");

  // Reschedule Surgery, clicked, moves it as before.
  await start.fill(slot(SURGERY_HOUR + 2));
  await reason.fill(why);
  await form.getByRole("button", { name: "Reschedule Surgery" }).click();
  await toast(page, /^Surgery moved to .* in Minor OT\./);
  await expect(start).toHaveValue(slot(SURGERY_HOUR + 2));
  await expect(panel(page, "Status History")).toContainText("Rescheduled");

  // Cancelled, so the slot is free again for later runs.
  await page.getByLabel("Reason for cancelling").fill("Patient chose to have the procedure nearer home");
  await page.getByRole("button", { name: "Cancel Surgery" }).click();
  await toast(page, /^Surgery cancelled\./);
});
