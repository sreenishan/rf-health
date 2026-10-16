import { expect, test, type Locator, type Page } from "@playwright/test";
import { pageShown, panel, rx } from "./support/ui";
import {
  RUN,
  bookWalkIn,
  loginName,
  openConsultation,
  orderInvestigation,
  registerPatient,
  signInAs,
  type Registered,
} from "./support/journey";

/**
 * GAP-008, owner decision of 15 Oct 2026: results are corrected, never
 * silently overwritten, and nothing is deleted.
 *
 *  1. Before release, the lab corrects an entered value with a reason: the
 *     value in force changes, the value first entered and the change (who,
 *     when, why) stay listed, and the released report prints the corrected
 *     value without calling it Amended.
 *  2. After release, the lab amends a value with a reason: the lab screen, the
 *     released reports list, the printed report, the patient record and the
 *     doctor's order pad say "Amended" with the value in force and the value
 *     first released; the ordering doctor gets an alert, and a value amended to
 *     a critical one raises the critical alert.
 *  3. Radiology adds a signed, dated addendum with a reason to a signed
 *     report: shown beneath the unchanged original on the radiology screen,
 *     the print, the patient record and the doctor's pad; the doctor is
 *     alerted.
 *  4. Refusals, sent as forms posted without JavaScript (React's
 *     `$ACTION_ID_<id>` field read off the served form) from a signed-in page,
 *     so the server, not the screen, refuses: other roles, an order with no
 *     results, a correction on a released report, an amendment before
 *     release, no real change, a value off its list or not a number, no
 *     reason or one off the list, a long note, an out-of-date form, an
 *     addendum on an unsigned report or with no text. Two identical
 *     submissions sent at the same moment write one row.
 *  5. Every change is in the audit trail.
 *
 * The rules themselves are in result-corrections-rules.spec.ts.
 *
 * WRITES DATA (one patient, one OPD visit, two lab orders entered and one
 * released and amended, two imaging studies of which one is reported with
 * addenda): run it against a disposable server, or reset the demo afterwards.
 */

test.describe.configure({ mode: "serial" });

const DEPARTMENT = "General Medicine";
const RBS = "Random Blood Sugar (RBS)";
const GLUCOSE = "Blood Glucose, Random";
const GROUPING = "Blood Grouping & Rh Typing";
const HISTORY_A = `Breathlessness on exertion for a month, rule out cardiomegaly (${RUN})`;
const HISTORY_B = `Second view requested at the ward round (${RUN})`;
const FINDINGS = `Cardiothoracic ratio within normal limits. Both lung fields clear. Costophrenic angles sharp (${RUN}).`;
const IMPRESSION = `No active cardiopulmonary disease (${RUN}).`;
const ADDENDUM = `Compared with the film of last week: a small left pleural effusion is now seen (${RUN}).`;
const ADDENDUM_REASON = "Comparison with a prior study";

let patient: Registered | undefined;
let encounterId = "";
let doctorName = "";
let labName = "";
/** Lab order ids. */
let rbsId = "";
let groupingId = "";
/** Radiology order ids: A is reported, B is performed and left unsigned. */
let studyA = "";
let studyB = "";
let studyName = "";

/* ── Screen pieces ───────────────────────────────────────────────────────── */

const resultRow = (scope: Page | Locator, analyte: string) => scope.locator(`[data-result-row="${analyte}"]`);
const revisions = (page: Page) => page.locator("[data-revision]");

async function openOrder(page: Page, id: string, title: string) {
  await page.goto(`/lab/results/${id}`);
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

async function toast(page: Page, text: string | RegExp) {
  await expect(page.getByText(text).first()).toBeVisible();
}

/* ── Crafted calls ───────────────────────────────────────────────────────── */

/** A served form's `$ACTION_ID_<id>` field: read off a page loaded afresh. */
async function actionFieldOf(form: Locator, what: string): Promise<string> {
  const name = await form.locator('input[type="hidden"][name^="$ACTION_ID_"]').first().getAttribute("name");
  expect(name, what).toMatch(/^\$ACTION_ID_[0-9a-f]+$/);
  return name!;
}

/** The flash message the last action left for the next page, or null. */
async function flashLeft(page: Page): Promise<string | null> {
  const cookie = (await page.context().cookies()).find((c) => c.name === "rf_flash");
  if (!cookie) return null;
  let value = cookie.value;
  while (value.startsWith("%")) value = decodeURIComponent(value);
  return (JSON.parse(value) as { message: string }).message;
}

/**
 * Post a server action as a form without JavaScript would, from the current
 * page with its cookies, every body at the same moment. Returns the flash
 * message left behind.
 */
async function crafted(page: Page, path: string, actionField: string, ...bodies: Record<string, string>[]) {
  await page.context().clearCookies({ name: "rf_flash" });
  await page.evaluate(
    async ({ path, actionField, bodies }) => {
      await Promise.all(
        bodies.map((fields) => {
          const body = new FormData();
          body.append(actionField, "");
          for (const [k, v] of Object.entries(fields)) body.append(k, v);
          return fetch(path, { method: "POST", body, cache: "no-store" });
        })
      );
    },
    { path, actionField, bodies }
  );
  return flashLeft(page);
}

/** The header bell's alerts for the signed-in user, as the page itself asks. */
async function alertTexts(page: Page): Promise<string[]> {
  const { alerts } = (await page.evaluate(() => fetch("/api/alerts", { cache: "no-store" }).then((r) => r.json()))) as {
    alerts: { text: string }[];
  };
  return alerts.map((a) => a.text);
}

/* ── 1. Setup ────────────────────────────────────────────────────────────── */

test("a visit with a blood sugar, a blood grouping and two imaging studies", async ({ page }) => {
  doctorName = await loginName(page, "doctor");
  labName = await loginName(page, "lab");

  await signInAs(page, "front_desk");
  patient = await registerPatient(page, {
    name: `Lakshmi Narayanan ${RUN}`,
    age: "58",
    sex: "Female",
    phone: `94${RUN}`,
    address: "No. 18, Bharathi Street, Mylapore, Chennai 600004",
  });
  // The doctor login's own consultant, so the alerts for this visit are theirs.
  await bookWalkIn(page, patient.id, DEPARTMENT, doctorName);

  await signInAs(page, "doctor");
  encounterId = await openConsultation(page, patient.uhid, DEPARTMENT);
  await orderInvestigation(page, "lab", new RegExp(`^${rx(RBS)}\\s*·`));
  await orderInvestigation(page, "lab", new RegExp(`^${rx(GROUPING)}\\s*·`));
  const imaging = await panel(page, /^Investigations$/)
    .getByRole("combobox", { name: "Investigation", exact: true })
    .locator('optgroup[label^="Imaging"] option')
    .allTextContents();
  expect(imaging.length, "an imaging study on the service master").toBeGreaterThan(0);
  const optionName = (t: string) => t.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim();
  studyName = await orderInvestigation(page, "imaging", new RegExp(`^${rx(optionName(imaging[0]))}\\s*·`), HISTORY_A);
  await orderInvestigation(page, "imaging", new RegExp(`^${rx(optionName(imaging[1] ?? imaging[0]))}\\s*·`), HISTORY_B);

  await signInAs(page, "lab");
  for (const name of [RBS, GROUPING]) {
    const row = panel(page, "Awaiting Collection").getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: name });
    await expect(row, `${name} awaits collection`).toHaveCount(1);
    await row.getByRole("button", { name: "Collect" }).click();
    await toast(page, "Sample collected.");
    await expect(row).toHaveCount(0);
  }
  await page.goto("/lab/results");
  for (const name of [RBS, GROUPING]) {
    const row = panel(page, /Samples on the Bench/).getByRole("row").filter({ hasText: patient.uhid }).filter({ hasText: name });
    const href = (await row.locator('a[href^="/lab/results/"]').getAttribute("href")) ?? "";
    const id = href.match(/\/lab\/results\/(\d+)$/)?.[1] ?? "";
    expect(id, `${name} on the bench`).not.toBe("");
    if (name === RBS) rbsId = id;
    else groupingId = id;
  }

  // The blood sugar is entered; the grouping stays on the bench for now.
  await openOrder(page, rbsId, RBS);
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  await entry.locator('input[name="v_0"]').fill("126");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await toast(page, "Results saved. The report now awaits pathologist release.");
  await expect(resultRow(page, GLUCOSE)).toContainText("126");

  // Radiology: study A performed and reported, study B performed and left unsigned.
  await signInAs(page, "radiology");
  for (const history of [HISTORY_A, HISTORY_B]) {
    const row = page.getByRole("row").filter({ hasText: history });
    await expect(row).toHaveCount(1);
    const id = (await row.locator('input[name="orderId"]').getAttribute("value")) ?? "";
    expect(id, "the study's order").not.toBe("");
    if (history === HISTORY_A) studyA = id;
    else studyB = id;
    await row.getByRole("button", { name: "Mark Performed" }).click();
    await toast(page, "Study marked as performed.");
  }
  await page.goto(`/radiology/report/${studyA}`);
  await page.locator("#findings").fill(FINDINGS);
  await page.locator("#impression").fill(IMPRESSION);
  const signer = page.locator('select[name="reportedBy"]');
  const first = await signer.locator("option:not([disabled])").first().getAttribute("value");
  await signer.selectOption(first!);
  await page.getByRole("button", { name: /Sign & Report/ }).click();
  await page.waitForURL(new RegExp(`/print/radiology-report/${studyA}$`));
  await expect(page.getByText(IMPRESSION)).toBeVisible();
});

/* ── 2. Correction before release ────────────────────────────────────────── */

let correctField = "";

test("before release, a value is corrected with a reason, its history is kept, and the release prints the corrected value", async ({
  page,
}) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId, RBS);
  const form = page.locator('form[data-revision-form="before_release"]');
  await expect(panel(page, "Correct a Value")).toBeVisible();
  // Nothing pre-filled: the new value is blank and no reason is chosen.
  await expect(form.locator('input[name="c_0"]')).toHaveValue("");
  await expect(form.locator('select[name="reason"]')).toHaveValue("");
  correctField = await actionFieldOf(form, "the correction form's action field");
  // Released only later: no amendment form yet.
  await expect(page.locator('form[data-revision-form="after_release"]')).toHaveCount(0);

  await form.getByLabel(`New value for ${GLUCOSE}`).fill("162");
  await form.locator('select[name="reason"]').selectOption("Transcription error");
  await form.locator('input[name="note"]').fill("Read off the analyser printout again");
  await form.getByRole("button", { name: "Save Correction" }).click();
  await toast(page, "Correction saved (1 value). The report still awaits release.");

  const row = resultRow(page, GLUCOSE);
  await expect(row).toContainText("162");
  await expect(row).toContainText("Corrected before release; first entered 126 mg/dL");
  await expect(row).not.toContainText("Amended");
  await expect(revisions(page)).toHaveCount(1);
  const change = revisions(page).first();
  await expect(change).toContainText("Corrected before release");
  await expect(change).toContainText("126");
  await expect(change).toContainText("162");
  await expect(change).toContainText("Transcription error");
  await expect(change).toContainText("Read off the analyser printout again");
  await expect(change).toContainText(labName);
});

test("a correction is refused for other roles, an order with no results, no reason, a bad value, no change and an old form", async ({
  page,
}) => {
  const path = `/lab/results/${rbsId}`;
  const valid = { labOrderId: rbsId, basis: "1", reason: "Transcription error", c_0: "170" };

  await test.step("other roles are refused by the server, and nothing is written", async () => {
    for (const role of ["nurse", "doctor", "radiology"] as const) {
      await signInAs(page, role);
      expect(await crafted(page, path, correctField, valid), role).toBe("Your role does not allow that action.");
    }
  });

  await signInAs(page, "lab");
  await test.step("an order with no results entered yet", async () => {
    expect(await crafted(page, `/lab/results/${groupingId}`, correctField, { ...valid, labOrderId: groupingId, basis: "0", c_0: "B" })).toBe(
      "Nothing was saved. No results have been entered on this order yet: enter them first."
    );
  });
  await test.step("no reason, a reason off the list, a note over 300 characters", async () => {
    expect(await crafted(page, path, correctField, { ...valid, reason: "" })).toBe(
      "Nothing was saved. Choose the reason for the change from the list."
    );
    expect(await crafted(page, path, correctField, { ...valid, reason: "Doctor asked for a lower value" })).toBe(
      "Nothing was saved. Choose the reason for the change from the list."
    );
    expect(await crafted(page, path, correctField, { ...valid, note: "x".repeat(301) })).toBe(
      "Nothing was saved. Keep the note to 300 characters."
    );
  });
  await test.step("no value, a non-number, the value already on record", async () => {
    expect(await crafted(page, path, correctField, { ...valid, c_0: "" })).toBe(
      "Nothing was saved. Enter the corrected value for at least one analyte."
    );
    expect(await crafted(page, path, correctField, { ...valid, c_0: "abc" })).toBe(
      'Nothing was saved. Blood Glucose, Random must be a number, and "abc" is not one.'
    );
    expect(await crafted(page, path, correctField, { ...valid, c_0: "162" })).toBe(
      "Nothing was saved. The value entered is the one already on record, so there is nothing to change."
    );
  });
  await test.step("a form drawn before the last change", async () => {
    expect(await crafted(page, path, correctField, { ...valid, basis: "0" })).toBe(
      "Nothing was saved. This result was changed while the form was open: look at it again."
    );
  });

  await openOrder(page, rbsId, RBS);
  await expect(resultRow(page, GLUCOSE)).toContainText("162");
  await expect(revisions(page), "no refused request wrote a change").toHaveCount(1);
});

test("two identical corrections sent at the same moment write one change", async ({ page }) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId, RBS);
  const body = { labOrderId: rbsId, basis: "1", reason: "Analyser re-run", c_0: "170" };
  await crafted(page, `/lab/results/${rbsId}`, correctField, body, body, body);
  await openOrder(page, rbsId, RBS);
  await expect(resultRow(page, GLUCOSE)).toContainText("170");
  await expect(revisions(page)).toHaveCount(2);
  await expect(revisions(page).filter({ hasText: "Analyser re-run" })).toHaveCount(1);
  // The same form pressed again afterwards: already recorded, nothing written.
  expect(await crafted(page, `/lab/results/${rbsId}`, correctField, body)).toBe(
    "Already recorded. This correction was saved earlier."
  );
  await openOrder(page, rbsId, RBS);
  await expect(revisions(page)).toHaveCount(2);

  // Released: the report prints the corrected value, and is not an amended report.
  await page.getByRole("button", { name: "Release Report" }).click();
  await page.waitForURL(new RegExp(`/print/lab-report/${rbsId}$`));
  const printed = resultRow(page, GLUCOSE);
  await expect(printed).toContainText("170");
  await expect(printed).not.toContainText("Amended");
  await expect(printed.locator("[data-original-value]")).toHaveCount(0);
  await expect(page.locator("[data-amended-report]")).toHaveCount(0);
  await expect(page.locator("[data-amendments]")).toHaveCount(0);
});

/* ── 3. Amendment after release ──────────────────────────────────────────── */

let amendField = "";

test("after release, a value is amended with a reason: Amended, with the value first released, on every screen", async ({
  page,
}) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId, RBS);
  // Released: no correction form, an amendment form instead.
  await expect(page.locator('form[data-revision-form="before_release"]')).toHaveCount(0);
  const form = page.locator('form[data-revision-form="after_release"]');
  await expect(panel(page, "Amend Released Result")).toBeVisible();
  await expect(form.locator('input[name="c_0"]')).toHaveValue("");
  await expect(form.locator('select[name="reason"]')).toHaveValue("");
  amendField = await actionFieldOf(form, "the amendment form's action field");

  await form.getByLabel(`New value for ${GLUCOSE}`).fill("300");
  await form.locator('select[name="reason"]').selectOption("Wrong sample tested");
  await form.locator('input[name="note"]').fill("Repeat on the correctly labelled tube");
  await form.getByRole("button", { name: "Amend Result" }).click();
  await toast(page, "Result amended (1 value). The report now reads Amended with the original value, and the ordering doctor is alerted.");

  const row = resultRow(page, GLUCOSE);
  await expect(row).toContainText("300");
  await expect(row).toContainText("Amended");
  await expect(row.locator("[data-original-value]")).toHaveText("Original: 170 mg/dL");
  await expect(revisions(page)).toHaveCount(3);
  await expect(revisions(page).last()).toContainText("Amended after release");
  await expect(revisions(page).last()).toContainText("Wrong sample tested");

  await page.goto("/lab/reports");
  await pageShown(page);
  const listed = page.getByRole("row").filter({ hasText: patient!.uhid }).filter({ hasText: RBS });
  await expect(listed).toContainText("Amended");

  await page.goto(`/print/lab-report/${rbsId}`);
  await expect(page.getByRole("heading", { name: /Laboratory Report · Amended/i })).toBeVisible();
  await expect(page.locator("[data-amended-report]")).toContainText("Amended report.");
  const printed = resultRow(page, GLUCOSE);
  await expect(printed).toContainText("300");
  await expect(printed).toContainText("Amended");
  await expect(printed.locator("[data-original-value]")).toHaveText("Original: 170 mg/dL");
  const amendments = page.locator("[data-amendments]");
  await expect(amendments).toContainText("170 mg/dL");
  await expect(amendments).toContainText("300 mg/dL");
  await expect(amendments).toContainText("Wrong sample tested · Repeat on the correctly labelled tube");
});

test("an amendment is refused for other roles, before release, without a change, and as a correction once released", async ({
  page,
}) => {
  const path = `/lab/results/${rbsId}`;
  const valid = { labOrderId: rbsId, basis: "3", reason: "Analyser re-run", c_0: "320" };

  await test.step("other roles", async () => {
    for (const role of ["nurse", "doctor"] as const) {
      await signInAs(page, role);
      expect(await crafted(page, path, amendField, valid), role).toBe("Your role does not allow that action.");
    }
  });

  await signInAs(page, "lab");
  await test.step("a released value is not corrected: it must be amended", async () => {
    expect(await crafted(page, path, correctField, valid)).toBe(
      "Nothing was saved. This report has already been released, so its values are no longer corrected: amend the released result instead, with a reason."
    );
  });
  await test.step("no actual change", async () => {
    expect(await crafted(page, path, amendField, { ...valid, c_0: "300" })).toBe(
      "Nothing was saved. The value entered is the one already on record, so there is nothing to change."
    );
  });
  await test.step("an order with no results, then one entered but not released", async () => {
    const other = { labOrderId: groupingId, basis: "0", reason: "Analyser re-run", c_0: "AB" };
    expect(await crafted(page, `/lab/results/${groupingId}`, amendField, other)).toBe(
      "Nothing was saved. No results have been entered on this order yet: enter them first."
    );
    await openOrder(page, groupingId, GROUPING);
    const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
    await entry.locator('select[name="v_0"]').selectOption("B");
    await entry.locator('select[name="v_1"]').selectOption("Negative");
    await entry.getByRole("button", { name: "Save Results" }).click();
    await toast(page, "Results saved. The report now awaits pathologist release.");
    expect(await crafted(page, `/lab/results/${groupingId}`, amendField, other)).toBe(
      "Nothing was saved. This report has not been released yet: correct the value before release instead."
    );
    // A choice the list does not offer is refused, as at entry.
    expect(await crafted(page, `/lab/results/${groupingId}`, correctField, { ...other, c_0: "Z" })).toBe(
      'Nothing was saved. "Z" is not a listed result for ABO Blood Group.'
    );
    await openOrder(page, groupingId, GROUPING);
    await expect(resultRow(page, "ABO Blood Group")).toContainText("B");
    await expect(revisions(page)).toHaveCount(0);
  });

  await openOrder(page, rbsId, RBS);
  await expect(resultRow(page, GLUCOSE)).toContainText("300");
  await expect(revisions(page), "no refused request wrote a change").toHaveCount(3);
});

test("two identical amendments sent at the same moment write one; a value amended to a critical one is a critical alert", async ({
  page,
}) => {
  await signInAs(page, "lab");
  await openOrder(page, rbsId, RBS);
  const body = { labOrderId: rbsId, basis: "3", reason: "Analyser re-run", c_0: "450" };
  await crafted(page, `/lab/results/${rbsId}`, amendField, body, body);
  await openOrder(page, rbsId, RBS);
  const row = resultRow(page, GLUCOSE);
  await expect(row).toContainText("450");
  await expect(row).toContainText("Critical");
  // The value first released stays the original, however often it is amended.
  await expect(row.locator("[data-original-value]")).toHaveText("Original: 170 mg/dL");
  await expect(revisions(page)).toHaveCount(4);
  await expect(revisions(page).filter({ hasText: "450" })).toHaveCount(1);
});

test("the doctor sees Amended with both values on the record and the pad, and is alerted", async ({ page }) => {
  await signInAs(page, "doctor");
  // The record's banner is not a page heading: wait on the row itself.
  await page.goto(`/patients/${patient!.id}?tab=investigations`);
  const lab = page.locator(`[data-lab-order="${rbsId}"]`);
  await expect(lab).toBeVisible();
  await expect(lab).toContainText("Amended");
  await expect(lab.locator("[data-amended-value]")).toContainText(`${GLUCOSE}: 450 mg/dL`);
  await expect(lab.locator("[data-original-value]")).toHaveText("Original: 170 mg/dL");

  await page.goto(`/doctor/consult/${encounterId}`);
  const pad = panel(page, /^Investigations$/).getByRole("listitem").filter({ hasText: RBS }).first();
  await expect(pad).toContainText("Amended");
  await expect(pad.locator("[data-amended-value]")).toContainText("450 mg/dL");
  await expect(pad.locator("[data-original-value]")).toHaveText("Original: 170 mg/dL");
  await expect(pad.getByRole("link", { name: "View report" })).toHaveAttribute("href", `/print/lab-report/${rbsId}`);

  const alerts = await alertTexts(page);
  expect(alerts).toContain(`Amended ${RBS} · ${patient!.uhid}`);
  expect(alerts).toContain(`Critical ${GLUCOSE} · ${patient!.uhid}`);
  // Names never reach the header bell.
  for (const a of alerts) expect(a).not.toContain(patient!.name);
});

/* ── 4. Radiology addendum ───────────────────────────────────────────────── */

let addendumField = "";
let signerId = "";

test("radiology adds a signed, dated addendum beneath the unchanged report, on screen and in print", async ({ page }) => {
  await signInAs(page, "radiology");
  await page.goto(`/radiology/report/${studyB}`);
  await pageShown(page);
  // An unsigned report offers no addendum.
  await expect(page.getByRole("heading", { name: "Add Addendum" })).toHaveCount(0);

  await page.goto(`/radiology/report/${studyA}`);
  await pageShown(page);
  const form = page.locator('form:has(textarea[name="text"])');
  await expect(form.locator('select[name="reason"]')).toHaveValue("");
  await expect(form.locator('textarea[name="text"]')).toHaveValue("");
  // A radiology login is not a consultant: it chooses who signs, nobody pre-selected.
  await expect(form.locator('select[name="signedBy"]')).toHaveValue("");
  addendumField = await actionFieldOf(form, "the addendum form's action field");
  signerId = (await form.locator('select[name="signedBy"] option:not([disabled])').first().getAttribute("value")) ?? "";
  const signerName = ((await form.locator('select[name="signedBy"] option:not([disabled])').first().textContent()) ?? "")
    .split(",")[0]
    .trim();

  await form.locator('select[name="reason"]').selectOption(ADDENDUM_REASON);
  await form.locator('textarea[name="text"]').fill(ADDENDUM);
  await form.locator('select[name="signedBy"]').selectOption(signerId);
  await form.getByRole("button", { name: "Sign Addendum" }).click();
  await toast(page, "Addendum signed. It is shown beneath the original report, and the referring doctor is alerted.");

  // The original, exactly as signed, and the addendum beneath it.
  await expect(page.getByText(FINDINGS)).toBeVisible();
  await expect(page.getByText(IMPRESSION)).toBeVisible();
  const added = page.locator("[data-addendum]");
  await expect(added).toHaveCount(1);
  await expect(added).toContainText("Addendum 1");
  await expect(added).toContainText(`Reason: ${ADDENDUM_REASON}`);
  await expect(added).toContainText(ADDENDUM);
  await expect(added).toContainText(`Signed by ${signerName}`);

  await page.goto("/radiology/reports");
  await pageShown(page);
  await expect(page.getByRole("row").filter({ hasText: patient!.uhid }).filter({ hasText: IMPRESSION })).toContainText("Addendum");

  await page.goto(`/print/radiology-report/${studyA}`);
  await expect(page.getByText(FINDINGS)).toBeVisible();
  await expect(page.getByText(IMPRESSION)).toBeVisible();
  const printed = page.locator("[data-addendum]");
  await expect(printed).toHaveCount(1);
  await expect(printed).toContainText("Addendum 1");
  await expect(printed).toContainText(`Reason: ${ADDENDUM_REASON}`);
  await expect(printed).toContainText(ADDENDUM);
  await expect(printed).toContainText(`Signed by ${signerName}`);
  // Beneath the original: after the impression in the document.
  const order = await page.evaluate(
    ([impression, addendum]) => {
      const text = document.body.innerText;
      return [text.indexOf(impression), text.indexOf(addendum)];
    },
    [IMPRESSION, ADDENDUM]
  );
  expect(order[0]).toBeGreaterThanOrEqual(0);
  expect(order[1]).toBeGreaterThan(order[0]);
});

test("an addendum is refused for other roles, an unsigned report, no text or reason, and a double submission writes one", async ({
  page,
}) => {
  const path = `/radiology/report/${studyA}`;
  const valid = { orderId: studyA, basis: "1", reason: "Additional finding", text: `Old healed rib fracture, left 7th rib (${RUN}).`, signedBy: signerId };

  await test.step("other roles", async () => {
    for (const role of ["lab", "doctor"] as const) {
      await signInAs(page, role);
      expect(await crafted(page, path, addendumField, valid), role).toBe("Your role does not allow that action.");
    }
  });

  await signInAs(page, "radiology");
  await test.step("a study with no signed report", async () => {
    expect(await crafted(page, `/radiology/report/${studyB}`, addendumField, { ...valid, orderId: studyB, basis: "0" })).toBe(
      "No addendum was added. This study has no signed report yet: an addendum is added only to a signed report."
    );
  });
  await test.step("no text, no reason, a reason off the list, no signer", async () => {
    expect(await crafted(page, path, addendumField, { ...valid, text: "   " })).toBe("No addendum was added. Write the addendum.");
    expect(await crafted(page, path, addendumField, { ...valid, reason: "" })).toBe(
      "No addendum was added. Choose why the addendum is being added."
    );
    expect(await crafted(page, path, addendumField, { ...valid, reason: "Because" })).toBe(
      "No addendum was added. Choose why the addendum is being added."
    );
    expect(await crafted(page, path, addendumField, { ...valid, signedBy: "" })).toBe(
      "No addendum was added. Choose the radiologist signing the addendum."
    );
  });
  await test.step("a form drawn before the last addendum", async () => {
    expect(await crafted(page, path, addendumField, { ...valid, basis: "0" })).toBe(
      "No addendum was added. Another addendum was added to this report while you were writing: read it, then add yours."
    );
  });

  await page.goto(path);
  await pageShown(page);
  await expect(page.locator("[data-addendum]"), "no refused request wrote an addendum").toHaveCount(1);

  await test.step("two identical addenda sent at the same moment: one is written", async () => {
    await crafted(page, path, addendumField, valid, valid, valid);
    await page.goto(path);
    await pageShown(page);
    await expect(page.locator("[data-addendum]")).toHaveCount(2);
    await expect(page.locator("[data-addendum]").filter({ hasText: valid.text })).toHaveCount(1);
    expect(await crafted(page, path, addendumField, valid)).toBe("Already recorded. This addendum was signed earlier.");
    await page.goto(path);
    await pageShown(page);
    await expect(page.locator("[data-addendum]")).toHaveCount(2);
    // The report itself never changed.
    await expect(page.getByText(FINDINGS)).toBeVisible();
    await expect(page.getByText(IMPRESSION)).toBeVisible();
  });
});

test("the doctor sees the addenda beneath the report on the record and the pad, and is alerted", async ({ page }) => {
  await signInAs(page, "doctor");
  await page.goto(`/patients/${patient!.id}?tab=investigations`);
  const study = page.locator(`[data-imaging-order="${studyA}"]`);
  await expect(study).toBeVisible();
  await expect(study).toContainText(IMPRESSION);
  await expect(study.locator("[data-addendum]")).toHaveCount(2);
  await expect(study.locator("[data-addendum]").first()).toContainText(ADDENDUM);
  await expect(study.locator("[data-addendum]").first()).toContainText("Signed by");

  await page.goto(`/doctor/consult/${encounterId}`);
  const pad = panel(page, /^Investigations$/).getByRole("listitem").filter({ hasText: IMPRESSION }).first();
  await expect(pad).toContainText(IMPRESSION);
  await expect(pad.locator("[data-addendum]").first()).toContainText(ADDENDUM);

  const alerts = await alertTexts(page);
  expect(alerts).toContain(`Addendum to ${studyName} · ${patient!.uhid}`);
});

/* ── 5. Audit ────────────────────────────────────────────────────────────── */

test("every correction, amendment and addendum is in the patient's history with its reason", async ({ page }) => {
  await signInAs(page, "admin");
  await page.goto(`/patients/${patient!.id}?tab=history`);
  const entries = panel(page, "History").locator("li");
  await expect(entries.filter({ hasText: "corrected before release" })).toHaveCount(2);
  await expect(entries.filter({ hasText: "released result amended" })).toHaveCount(2);
  await expect(entries.filter({ hasText: `Addendum 1 added to the signed ${studyName} report` })).toHaveCount(1);
  await expect(entries.filter({ hasText: `Addendum 2 added to the signed ${studyName} report` })).toHaveCount(1);
  const amended = entries.filter({ hasText: "released result amended" }).filter({ hasText: "Wrong sample tested" });
  await expect(amended).toHaveCount(1);
  await expect(amended).toContainText("Amended");
  await expect(amended).toContainText("Lab result");
  await expect(amended).toContainText("170 mg/dL");
  await expect(amended).toContainText("300 mg/dL");
});
