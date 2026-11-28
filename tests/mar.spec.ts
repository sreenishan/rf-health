import { expect, test, type Locator, type Page } from "@playwright/test";
import { ALREADY_SENT } from "../src/lib/submission-token";
import { istLocalValue } from "../src/lib/mar";
import { fieldsOf, send, withField, type Sent } from "./support/consent";
import { fillRemainingRequired, pageShown, rowFor, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  loginName,
  noteForm,
  openConsultation,
  prescribe,
  registerPatient,
  signInAs,
  type Drug,
  type NewPatient,
  type Registered,
} from "./support/journey";

/**
 * The Medication Administration Record in the browser (owner decisions, 28 Nov
 * 2026; migration 0032; the rules themselves are in mar-rules.spec.ts).
 *
 * One new stay, built here so nothing depends on the seed's timing: a walk-in
 * whose OPD consultation prescribes a take-home drug and advises admission,
 * admitted by the front desk. On the doctor's inpatient chart the doctor
 * prescribes a STAT dose (due at once), a twice-daily (1-0-1) course and an
 * SOS medicine. Then, in order:
 *  - the nurse's ward chart shows the Medication Chart with those three lines
 *    and not the OPD line;
 *  - a dose recorded as held without a reason is refused, and nothing is
 *    recorded; the STAT dose is then recorded as given;
 *  - an SOS dose is recorded as given; the same rendered SOS form sent twice
 *    (back to back, and at the same moment) records one dose each time;
 *  - the nurse is offered no Stop Medicine;
 *  - the doctor records an SOS dose too, is refused a stop without a reason,
 *    and stops the twice-daily course with one: it reads Stopped, its stop
 *    form is gone and no dose after the stop is left on the chart;
 *  - the administrator sees the chart, read-only.
 *
 * Only what does not depend on the time of day is asserted: the 1-0-1
 * course's doses may be upcoming or due when this runs, so they are only
 * checked to be at 08:00 or 20:00 IST, after the order, and not overdue.
 *
 * WRITES DATA (a patient, a visit, a stay, prescriptions, doses, a stop):
 * run it against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(10 * 60_000);

const DEPARTMENT = "General Medicine";
/** On the OPD consultation, before the admission: the take-home prescription, never on the chart. */
const OPD_DRUG: Drug = { name: "Tab. Cetirizine 10mg", dose: "1 tab", frequency: "0-0-1", duration: "5 days", quantity: "5" };
const STAT_DRUG: Drug = { name: "Tab. Paracetamol 650mg", dose: "1 tab", frequency: "STAT", duration: "3 days", quantity: "1" };
const BD_DRUG: Drug = { name: "Tab. Amoxicillin + Clavulanate 625mg", dose: "1 tab", frequency: "1-0-1", duration: "5 days", quantity: "10" };
const SOS_DRUG: Drug = { name: "Tab. Folic Acid 5mg", dose: "1 tab", frequency: "SOS", duration: "3 days", quantity: "6" };

const PATIENT: NewPatient = {
  name: "Meenakshi Sundaram",
  sex: "Female",
  age: "61",
  address: "No. 12, Big Street, Triplicane, Chennai 600005",
  phone: `91${RUN}`,
};

/** Shared by the serial steps below. */
const stay = { patient: null as Registered | null, admissionId: "", encounterId: "", bdOrderedAfter: 0 };
const ids = { stat: "", bd: "", sos: "" };

/* ── Helpers ─────────────────────────────────────────────────────────────── */

async function open(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await pageShown(page);
}

async function toast(page: Page, text: string | RegExp): Promise<void> {
  await expect(page.getByText(text).first()).toBeVisible();
}

const wardChart = () => `/nurse/inpatients/${stay.admissionId}`;
const doctorChart = () => `/doctor/inpatients/${stay.admissionId}`;

/** The Medication Chart on the page. */
const mar = (page: Page) => page.locator("#mar");
/** A medicine's row on the chart, by its prescription id. */
const marLine = (page: Page, id: string) => mar(page).locator(`li[data-mar-line="${id}"]`);
/** The scheduled doses of a line. */
const doses = (line: Locator) => line.locator("li[data-mar-dose]");
/** The doses given when required (SOS) recorded on a line, this day. */
const prnGiven = (line: Locator) => line.locator("li[data-mar-prn]");

/** The prescription id of the chart's line for `drug` (one line of it on the chart). */
async function lineIdOf(page: Page, drug: string): Promise<string> {
  const line = mar(page).locator("li[data-mar-line]").filter({ hasText: drug });
  await expect(line, `one line of ${drug} on the Medication Chart`).toHaveCount(1);
  const id = (await line.getAttribute("data-mar-line")) ?? "";
  expect(id).toMatch(/^\d+$/);
  return id;
}

/** Open a <details> disclosure by its summary, inside `scope`. */
async function disclose(scope: Locator, summary: string): Promise<void> {
  const s = scope.locator("summary").filter({ hasText: new RegExp(`^\\s*${summary}\\s*$`) }).first();
  await expect(s).toBeVisible();
  const details = s.locator("xpath=..");
  if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open))) await s.click();
  await expect.poll(() => details.evaluate((d) => (d as HTMLDetailsElement).open)).toBe(true);
}

/** The STAT line's one dose and its record form. */
async function statDose(page: Page): Promise<{ dose: Locator; form: Locator; dueAt: string }> {
  const line = marLine(page, ids.stat);
  await expect(doses(line), "the STAT line has its one dose on today's chart").toHaveCount(1);
  const dose = doses(line).first();
  const dueAt = (await dose.getAttribute("data-mar-dose")) ?? "";
  return { dose, form: dose.locator(`form[data-record-dose="${dueAt}"]`), dueAt };
}

/** Record an SOS dose given now, from the line's "Record a Dose Given" form. */
async function recordSosGiven(page: Page, note: string): Promise<void> {
  const line = marLine(page, ids.sos);
  await disclose(line, "Record a Dose Given");
  const form = line.locator('form[data-record-dose="prn"]');
  await form.locator('input[name="note"]').fill(note);
  await form.getByRole("button", { name: "Record Dose" }).click();
  await toast(page, `${SOS_DRUG.name}: recorded as given.`);
}

/** One answer is the action's own, the other "Already recorded" (the second, back to back). */
function wroteOnce(pair: [Sent, Sent], what: string, ordered: boolean): void {
  const described = pair.map((s) => `${s.status} ${s.location} [${s.flash ?? ""}]`).join(" | ");
  for (const s of pair) expect(s.status, `${what}: both answer with a redirect (${described})`).toBe(303);
  expect(pair.filter((s) => s.flash === ALREADY_SENT).length, `${what}: exactly one "${ALREADY_SENT}" (${described})`).toBe(1);
  if (ordered) expect(pair[1].flash, `${what}: the second, back to back (${described})`).toBe(ALREADY_SENT);
  const first = pair.find((s) => s.flash !== ALREADY_SENT)!;
  expect(first.flash ?? "", `${what}: the other is the dose recorded (${described})`).toBe(`${SOS_DRUG.name}: recorded as given.`);
}

/** At least `want` vacant beds, turning round beds left in Cleaning (as housekeeping does). As the front desk. */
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
  expect(await vacant(), `${want} vacant bed(s) on the board`).toBeGreaterThanOrEqual(want);
}

/* ── The stay ────────────────────────────────────────────────────────────── */

test("setup: a new patient's OPD visit (a take-home drug, admission advised), admitted to a ward bed", async ({ page }) => {
  await signInAs(page, "front_desk");
  stay.patient = await registerPatient(page, PATIENT);
  await bookWalkIn(page, stay.patient.id, DEPARTMENT);

  await signInAs(page, "doctor");
  stay.encounterId = await openConsultation(page, stay.patient.uhid, DEPARTMENT);
  // Prescribed on the consultation, before the admission: the take-home prescription.
  await prescribe(page, OPD_DRUG);
  await fillRemainingRequired(noteForm(page), "Community-acquired pneumonia; admit for intravenous antibiotics.");
  await page.getByRole("button", { name: "Sign & Advise Admission" }).click();
  await page.waitForURL(/\/doctor$/);

  await signInAs(page, "front_desk");
  await ensureVacantBeds(page, 1);
  await open(page, `/admissions/${stay.encounterId}/admit`);
  const form = page.locator('form:has(input[name="attendantName"])');
  await form.locator('label:has(input[name="bedId"])').first().click();
  await form.locator('input[name="attendantName"]').fill("Sundaram Iyer");
  await form.locator('input[name="attendantPhone"]').fill("9840023456");
  await form.locator('select[name="admissionType"]').selectOption("Planned");
  await form.getByRole("button", { name: "Confirm Admission" }).click();
  await page.waitForURL(/\/beds\?admitted=\d+$/);

  await signInAs(page, "nurse");
  await open(page, "/nurse/inpatients");
  const href = await rowFor(page, stay.patient.uhid).locator('a[href^="/nurse/inpatients/"]').first().getAttribute("href");
  stay.admissionId = href?.match(/\/nurse\/inpatients\/(\d+)$/)?.[1] ?? "";
  expect(stay.admissionId, "the stay on the ward list").not.toBe("");

  // A new stay's chart is empty: the OPD line is not on it.
  await open(page, wardChart());
  await expect(mar(page).getByRole("heading", { name: "Medication Chart" })).toBeVisible();
  await expect(mar(page)).toContainText("No medicines ordered during this stay");
  await expect(mar(page).locator("li[data-mar-line]")).toHaveCount(0);
});

test("the doctor prescribes a STAT dose, a 1-0-1 course and an SOS medicine on the inpatient chart; all three are on its Medication Chart", async ({ page }) => {
  expect(stay.admissionId, "the setup step ran").not.toBe("");
  await signInAs(page, "doctor");
  await open(page, doctorChart());
  await prescribe(page, STAT_DRUG, /^Prescriptions$/);
  stay.bdOrderedAfter = Date.now() - 60_000;
  await prescribe(page, BD_DRUG, /^Prescriptions$/);
  await prescribe(page, SOS_DRUG, /^Prescriptions$/);

  await open(page, doctorChart());
  await expect(mar(page).getByRole("heading", { name: "Medication Chart" })).toBeVisible();
  ids.stat = await lineIdOf(page, STAT_DRUG.name);
  ids.bd = await lineIdOf(page, BD_DRUG.name);
  ids.sos = await lineIdOf(page, SOS_DRUG.name);
  await expect(mar(page).locator("li[data-mar-line]"), "the three inpatient lines, and not the OPD line").toHaveCount(3);
  await expect(mar(page)).not.toContainText(OPD_DRUG.name);
  // The doctor may record and stop: the SOS and 1-0-1 lines offer Stop Medicine, the STAT line (a single dose) does not.
  await expect(marLine(page, ids.sos).locator(`form[data-stop-medication="${ids.sos}"]`)).toHaveCount(1);
  await expect(marLine(page, ids.bd).locator(`form[data-stop-medication="${ids.bd}"]`)).toHaveCount(1);
  await expect(marLine(page, ids.stat).locator("form[data-stop-medication]")).toHaveCount(0);
});

test("the nurse's ward chart: the three lines, the STAT dose due now, the 1-0-1 doses at 08:00 or 20:00 after the order, the SOS with no set times", async ({ page }) => {
  expect(ids.stat, "the prescribing step ran").not.toBe("");
  await signInAs(page, "nurse");
  await open(page, wardChart());
  await expect(mar(page).getByRole("heading", { name: "Medication Chart" })).toBeVisible();
  await expect(mar(page).locator("li[data-mar-line]")).toHaveCount(3);
  for (const id of [ids.stat, ids.bd, ids.sos]) await expect(marLine(page, id)).toHaveCount(1);
  await expect(mar(page)).not.toContainText(OPD_DRUG.name);
  // On today's chart there is no next day.
  await expect(mar(page).getByRole("link", { name: /Next Day/ })).toHaveCount(0);

  // STAT: one dose, due at the order, so recordable at once.
  const { dose, form } = await statDose(page);
  await expect(dose).toHaveAttribute("data-dose-state", "due");
  await expect(form).toHaveCount(1);
  await expect(marLine(page, ids.stat)).toContainText("Single dose");

  // 1-0-1: active; whatever doses today has are after the order, at 08:00 or 20:00 IST, upcoming or due (never overdue yet).
  const bd = marLine(page, ids.bd);
  await expect(bd).toHaveAttribute("data-line-status", "active");
  const bdDoses = await doses(bd).evaluateAll((els) => els.map((e) => [e.getAttribute("data-mar-dose") ?? "", e.getAttribute("data-dose-state") ?? ""]));
  for (const [iso, state] of bdDoses) {
    expect(["upcoming", "due"], `${iso}: ${state}`).toContain(state);
    expect(new Date(iso).getTime(), `${iso} is after the order`).toBeGreaterThanOrEqual(stay.bdOrderedAfter);
    expect(["08:00", "20:00"], iso).toContain(istLocalValue(new Date(iso)).slice(11));
  }
  if (bdDoses.length === 0) await expect(bd).toContainText("No doses due this day.");

  // SOS: no set times, recorded when given.
  const sos = marLine(page, ids.sos);
  await expect(sos).toHaveAttribute("data-line-status", "active");
  await expect(doses(sos)).toHaveCount(0);
  await expect(sos).toContainText("No set times: each dose is recorded when it is given.");
  await expect(sos.locator('form[data-record-dose="prn"]')).toHaveCount(1);

  // The nurse is offered no Stop Medicine, on any line.
  await expect(mar(page).locator("form[data-stop-medication]")).toHaveCount(0);
  await expect(mar(page).getByText("Stop Medicine")).toHaveCount(0);
  // Nothing overdue on a stay whose doses were all ordered moments ago.
  await expect(mar(page).locator("[data-mar-overdue]")).toHaveCount(0);
});

test("the nurse: held without a reason is refused and nothing is recorded; the STAT dose is then recorded as given", async ({ page }) => {
  expect(ids.stat, "the prescribing step ran").not.toBe("");
  // Read off the sign-in screen before signing in (as other specs do).
  const nurse = await loginName(page, "nurse");
  await signInAs(page, "nurse");
  await open(page, wardChart());
  await expect(mar(page)).toContainText("0 doses recorded this stay");

  let { dose, form } = await statDose(page);
  await disclose(dose, "Record");
  await form.locator('select[name="outcome"]').selectOption("held");
  await form.locator('input[name="reason"]').fill("");
  await form.getByRole("button", { name: "Record Dose" }).click();
  await toast(page, "Say why the dose was held (3 to 500 characters).");
  await open(page, wardChart());
  ({ dose, form } = await statDose(page));
  await expect(dose, "nothing recorded").toHaveAttribute("data-dose-state", "due");
  await expect(mar(page)).toContainText("0 doses recorded this stay");

  await disclose(dose, "Record");
  await form.locator('select[name="outcome"]').selectOption("given");
  await form.getByRole("button", { name: "Record Dose" }).click();
  await toast(page, new RegExp(`${rx(STAT_DRUG.name)} \\(due [^)]+\\): recorded as given\\.`));
  await open(page, wardChart());
  ({ dose, form } = await statDose(page));
  await expect(dose).toHaveAttribute("data-dose-state", "given");
  await expect(dose).toContainText(nurse);
  await expect(form, "a recorded dose offers no Record form").toHaveCount(0);
  await expect(mar(page)).toContainText("1 dose recorded this stay");
});

test("the nurse records an SOS dose given; the same rendered SOS form sent twice records one dose, back to back and at the same moment", async ({ page }) => {
  expect(ids.sos, "the prescribing step ran").not.toBe("");
  await signInAs(page, "nurse");
  await open(page, wardChart());
  await recordSosGiven(page, "For fever, 100.8 F");
  await open(page, wardChart());
  await expect(prnGiven(marLine(page, ids.sos))).toHaveCount(1);
  await expect(marLine(page, ids.sos)).toContainText("For fever, 100.8 F");

  // Back to back: the second is "Already recorded".
  const form = () => marLine(page, ids.sos).locator('form[data-record-dose="prn"]');
  let fields = withField(await fieldsOf(form()), "note", "Sent twice, back to back");
  wroteOnce([await send(page, wardChart(), fields), await send(page, wardChart(), fields)], "SOS dose, back to back", true);
  await open(page, wardChart());
  await expect(prnGiven(marLine(page, ids.sos))).toHaveCount(2);
  await expect(marLine(page, ids.sos).locator("li[data-mar-prn]").filter({ hasText: "Sent twice, back to back" })).toHaveCount(1);

  // At the same moment, from a fresh render (a new token).
  fields = withField(await fieldsOf(form()), "note", "Sent twice, together");
  wroteOnce(await Promise.all([send(page, wardChart(), fields), send(page, wardChart(), fields)]), "SOS dose, at the same moment", false);
  await open(page, wardChart());
  await expect(prnGiven(marLine(page, ids.sos))).toHaveCount(3);
  await expect(marLine(page, ids.sos).locator("li[data-mar-prn]").filter({ hasText: "Sent twice, together" })).toHaveCount(1);
  await expect(mar(page)).toContainText("4 doses recorded this stay");
});

test("the doctor records an SOS dose too, is refused a stop without a reason, and stops the 1-0-1 course with one", async ({ page }) => {
  expect(ids.bd, "the prescribing step ran").not.toBe("");
  const doctor = await loginName(page, "doctor");
  await signInAs(page, "doctor");
  await open(page, doctorChart());
  await recordSosGiven(page, "Recorded on the round");
  await open(page, doctorChart());
  await expect(prnGiven(marLine(page, ids.sos))).toHaveCount(4);
  await expect(marLine(page, ids.sos).locator("li[data-mar-prn]").filter({ hasText: "Recorded on the round" })).toContainText(doctor);

  // A reason under three characters, sent as a form without script would send it (the box itself asks for three).
  const stopForm = () => marLine(page, ids.bd).locator(`form[data-stop-medication="${ids.bd}"]`);
  const refused = await send(page, doctorChart(), withField(await fieldsOf(stopForm()), "reason", "no"));
  expect(refused.status).toBe(303);
  expect(refused.flash).toBe("Give the reason for stopping (3 to 500 characters).");
  await open(page, doctorChart());
  await expect(marLine(page, ids.bd)).toHaveAttribute("data-line-status", "active");
  await expect(stopForm()).toHaveCount(1);

  // Stopped with a reason, from the chart.
  const reason = "Rash over the trunk after the first dose";
  await disclose(marLine(page, ids.bd), "Stop Medicine");
  await stopForm().locator('input[name="reason"]').fill(reason);
  await stopForm().getByRole("button", { name: "Stop Medicine" }).click();
  await toast(page, `${BD_DRUG.name} stopped. Doses due after now are off the chart.`);
  const stoppedBy = Date.now() + 60_000;
  await open(page, doctorChart());
  const bd = marLine(page, ids.bd);
  await expect(bd).toHaveAttribute("data-line-status", "stopped");
  await expect(bd).toContainText("Stopped");
  await expect(bd).toContainText(`by ${doctor}: ${reason}`);
  await expect(stopForm(), "a stopped line offers no Stop Medicine").toHaveCount(0);
  // No dose after the stop is left on the chart.
  for (const iso of await doses(bd).evaluateAll((els) => els.map((e) => e.getAttribute("data-mar-dose") ?? "")))
    expect(new Date(iso).getTime(), `${iso} is before the stop`).toBeLessThan(stoppedBy);
  // The other lines are as they were.
  await expect(marLine(page, ids.sos)).toHaveAttribute("data-line-status", "active");
  await expect(marLine(page, ids.sos).locator(`form[data-stop-medication="${ids.sos}"]`)).toHaveCount(1);

  // The nurse sees the stop, and still has no Stop Medicine.
  await signInAs(page, "nurse");
  await open(page, wardChart());
  await expect(marLine(page, ids.bd)).toHaveAttribute("data-line-status", "stopped");
  await expect(marLine(page, ids.bd)).toContainText(reason);
  await expect(mar(page).locator("form[data-stop-medication]")).toHaveCount(0);
});

test("the administrator sees the Medication Chart read-only: every line and record, no Record or Stop form", async ({ page }) => {
  expect(ids.bd, "the prescribing step ran").not.toBe("");
  await signInAs(page, "admin");
  for (const chart of [wardChart(), doctorChart()]) {
    await open(page, chart);
    await expect(mar(page).getByRole("heading", { name: "Medication Chart" }), chart).toBeVisible();
    await expect(mar(page).locator("li[data-mar-line]"), chart).toHaveCount(3);
    await expect(marLine(page, ids.stat).locator("li[data-mar-dose]").first()).toHaveAttribute("data-dose-state", "given");
    await expect(marLine(page, ids.bd)).toHaveAttribute("data-line-status", "stopped");
    await expect(prnGiven(marLine(page, ids.sos))).toHaveCount(4);
    await expect(mar(page).locator("form"), `${chart}: no form at all on the chart`).toHaveCount(0);
    await expect(mar(page).locator("form[data-record-dose]")).toHaveCount(0);
    await expect(mar(page).locator("form[data-stop-medication]")).toHaveCount(0);
    await expect(mar(page).getByText("Record a Dose Given")).toHaveCount(0);
    await expect(mar(page).getByText("Stop Medicine")).toHaveCount(0);
    await expect(mar(page)).toContainText("5 doses recorded this stay");
  }
});
