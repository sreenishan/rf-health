import { expect, test, type Page } from "@playwright/test";
import {
  control,
  fillField,
  fillRemainingRequired,
  loginAs,
  pageShown,
  panel,
  profileButtons,
  rx,
  selectField,
  switchRole,
} from "./support/ui";
import { RUN, registerPatient } from "./support/journey";

/**
 * Clinical routing and attribution.
 *
 * 1. An imaging study ordered from a consultation becomes a radiology order: it
 *    is on the Radiology worklist, not the laboratory worklist, on the patient's
 *    investigations and the printed prescription, and on the bill exactly once.
 *    The signed note names the login that signed it, with that login's
 *    registration number, and the consultant of record separately.
 * 2. A doctor prescribes from the inpatient chart. The discharge summary's
 *    draft is not pre-filled with it: the drug is offered beside the draft and
 *    goes into Treatment Given only when the doctor adds it.
 *
 * WRITES DATA, like the demo journey: one OPD visit with an imaging order and a
 * signed note, and one prescription line on a seeded admission, per run. Reset
 * the demo afterwards for a clean demo.
 */

test.describe.configure({ mode: "serial" });

/** Registered fresh by the first test, so the same-day visit rules never meet
 *  an open visit left by another spec or an earlier run. */
let PATIENT_ID = "";

/** A consultant label's first line, the name: a note such as "On leave today" may follow (Step 5d). */
const firstLine = (text: string) => text.split(/\r?\n/)[0].trim();

/** The doctor login's own name, read off its sign-in card ("<name>, Doctor"). */
async function doctorLoginName(page: Page): Promise<string> {
  await page.goto("/login");
  const label = await (await profileButtons(page, /, Doctor$/)).first().getAttribute("aria-label");
  const name = label?.replace(/, Doctor$/, "").trim() ?? "";
  expect(name, "the doctor login's name on its sign-in card").not.toBe("");
  return name;
}

test("an imaging order goes to Radiology, not the lab, is billed once, and the note names its signer", async ({ page }) => {
  const doctorName = await doctorLoginName(page);
  let uhid = "";
  let consultantName = "";
  let encounterId = "";
  let study = "";
  let history = "";

  await test.step("front desk books an OPD visit, with a consultant other than the doctor login where there is one", async () => {
    await loginAs(page, /, Front Desk$/, /\/opd$/);
    PATIENT_ID = (
      await registerPatient(page, {
        name: `Routing Patient ${RUN}`,
        age: "52",
        sex: "Male",
        phone: `96${RUN}`,
        address: "Test Road",
      })
    ).id;
    await page.goto(`/patients/${PATIENT_ID}/book-opd`);
    await pageShown(page);
    uhid = (await page.locator("body").innerText()).match(/RFH\/\d{4}\/\d+/)?.[0] ?? "";
    expect(uhid, "the patient's UHID on the booking form").not.toBe("");

    const rows = page.getByRole("row").filter({ has: page.locator('input[name="consultantId"]:not([disabled])') });
    const n = await rows.count();
    expect(n, "consultants to book with").toBeGreaterThan(0);
    let chosen = rows.first();
    for (let i = 0; i < n; i++) {
      const name = firstLine(await rows.nth(i).locator("label").first().innerText());
      if (name !== doctorName) {
        chosen = rows.nth(i);
        break;
      }
    }
    consultantName = firstLine(await chosen.locator("label").first().innerText());
    await chosen.getByRole("radio").check();
    await page.getByRole("button", { name: "Book OPD Visit" }).click();
    await page.waitForURL(/\/opd$/);
  });

  await test.step("doctor orders an imaging study from the consultation", async () => {
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    // A doctor lands on the dashboard (15 Nov 2026); the queue is one link away.
    await page.goto("/doctor");
    const row = page
      .getByRole("row")
      .filter({ hasText: uhid })
      .filter({ hasText: consultantName })
      .filter({ has: page.getByText("Waiting", { exact: true }) })
      .last();
    await row.getByRole("button", { name: "Open Consultation" }).click();
    await page.waitForURL(/\/doctor\/consult\/\d+$/);
    encounterId = page.url().match(/\/doctor\/consult\/(\d+)/)![1];

    const investigations = panel(page, /^Investigations$/);
    const select = investigations.getByRole("combobox", { name: "Investigation" });
    // The first imaging study on the service master, whatever it is.
    const option = select.locator('optgroup[label^="Imaging"] option').first();
    await expect(option, "an imaging study on the service master").toHaveCount(1);
    const value = (await option.getAttribute("value")) ?? "";
    study = ((await option.textContent()) ?? "").replace(/\s*·\s*₹[\d,]+\s*$/, "").trim();
    expect(study).not.toBe("");
    history = `Fever with productive cough for five days, right basal crepitations. OP visit ${encounterId}.`;

    await select.selectOption(value);
    await fillField(investigations, /^Clinical history for imaging/, history);
    await investigations.getByRole("button", { name: "Add", exact: true }).click();

    await expect(page.getByText("Imaging study ordered. It is on the Radiology worklist.")).toBeVisible();
    await expect(investigations).toContainText("1 ordered");
    const raised = investigations.getByRole("listitem").filter({ hasText: study });
    await expect(raised).toHaveCount(1);
    await expect(raised).toContainText("Ordered");
  });

  await test.step("the signed note names the signer and the consultant separately", async () => {
    // The consultation note is the one form carrying its template key.
    const form = page.locator('form:has(input[name="templateKey"])');
    await fillRemainingRequired(form, "Fever with productive cough for five days.");
    await page.getByRole("button", { name: /Sign & Save Note/ }).click();

    const signed = page.getByText(/^Signed by /);
    await expect(signed).toBeVisible();
    // The doctor login is linked to a consultant, so its registration number follows.
    await expect(signed).toHaveText(new RegExp(`^Signed by ${rx(doctorName)} · Reg\\. No\\. \\S+`));
    if (consultantName !== doctorName) {
      await expect(signed).not.toContainText(consultantName);
    }
    await expect(page.getByText(`Consultant ${consultantName}`, { exact: false }).first()).toBeVisible();
  });

  await test.step("the printed prescription carries the study, the signer and the consultant", async () => {
    await page.goto(`/print/prescription/${encounterId}`);
    // Neutral heading: the list can include studies the Radiology desk registered.
    await expect(page.getByText("Investigations on this Visit")).toBeVisible();
    await expect(page.getByText(study, { exact: true }).first()).toBeVisible();
    await expect(page.locator('[data-signature="signer"]')).toContainText(
      `Consultation note signed by ${doctorName}`
    );
    await expect(page.locator('[data-signature="consultant"]')).toContainText(consultantName);
    await expect(page.locator('[data-signature="consultant"]')).toContainText("Consultant");
    await page.goto("/doctor");
  });

  await test.step("it is on the Radiology worklist", async () => {
    await switchRole(page, /Radiology/, /\/radiology$/);
    const row = page.getByRole("row").filter({ hasText: uhid }).filter({ hasText: history });
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(study);
  });

  await test.step("it is not on the laboratory worklist", async () => {
    await switchRole(page, /Laboratory/, /\/lab$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: uhid }).filter({ hasText: study })).toHaveCount(0);
  });

  await test.step("it is on the bill exactly once", async () => {
    await switchRole(page, /Billing/, /\/billing$/);
    await page.goto(`/billing/${encounterId}`);
    const unbilled = panel(page, "Unbilled Items");
    await expect(unbilled).toBeVisible();
    await expect(unbilled.getByRole("row").filter({ hasText: study })).toHaveCount(1);
  });

  await test.step("it is on the patient's investigations, under Imaging", async () => {
    // As the doctor: the billing desk is not shown the record's clinical tabs (need-to-know stage 2,
    // owner 13 Nov 2026), so ?tab=investigations opens its Overview.
    await switchRole(page, /Doctor/, /\/doctor\/dashboard$/);
    await page.goto(`/patients/${PATIENT_ID}?tab=investigations`);
    const imaging = panel(page, /^Imaging$/);
    // Newest first: the study just ordered heads the table.
    const newest = imaging.getByRole("row").nth(1);
    await expect(newest).toContainText(study);
    await expect(newest).toContainText("Ordered");
  });
});

test("a doctor prescribes from the inpatient chart, and its notes name their signer", async ({ page }) => {
  /** As the pad lists it from the drug master. */
  const DRUG = "Tab. Pantoprazole 40mg";
  const doctorName = await doctorLoginName(page);
  await loginAs(page, /, Doctor$/, /\/doctor\/dashboard$/);
  await page.goto("/doctor/inpatients");
  // The demo's doctor login signs its own consultant's seeded notes only, so
  // open a patient under that consultant.
  const own = page.getByRole("row").filter({ hasText: doctorName });
  await expect(own.getByRole("link", { name: "Open Chart" }).first(), "an admitted patient under the doctor login's consultant").toBeVisible();
  // One whose discharge summary is not started yet (the seed drafts or signs
  // a few, hospital feedback step 3), so the draft starts empty.
  const charts = await own
    .getByRole("link", { name: "Open Chart" })
    .evaluateAll((as) => as.map((a) => (a as HTMLAnchorElement).getAttribute("href") ?? ""));
  let found = false;
  for (const href of charts) {
    await page.goto(href);
    await pageShown(page);
    if ((await panel(page, /^Discharge Summary$/).getByRole("link", { name: "Write Discharge Summary" }).count()) > 0) {
      found = true;
      break;
    }
  }
  expect(found, "a stay under the doctor login's consultant with no discharge summary yet").toBe(true);
  await page.waitForURL(/\/doctor\/inpatients\/\d+$/);
  const chartUrl = page.url();

  const rxPanel = panel(page, /^Prescriptions$/);
  const before = Number((await rxPanel.locator("header").innerText()).match(/(\d+) drugs?/)?.[1] ?? "0");

  // Chosen from the drug master, so the line carries the stock item.
  await selectField(rxPanel, /^Drug/, DRUG);
  await selectField(rxPanel, /^Dose/, "1 tab");
  await selectField(rxPanel, /^Frequency/, "1-0-0 · once daily, morning");
  await selectField(rxPanel, /^Duration/, "7 days");
  await expect(rxPanel.locator("label").filter({ hasText: /^Quantity/ })).toContainText("Quantity (tablets)");
  await fillField(rxPanel, /^Quantity/, "7");
  // A seeded stay, or an earlier run, may already carry this drug: the pad asks first.
  const again = rxPanel.getByRole("checkbox", { name: "Add it again as a second line" });
  if ((await again.count()) > 0) await again.check();
  await rxPanel.getByRole("button", { name: "Add to pad" }).click();

  await expect(page.getByText("Added to the prescription.")).toBeVisible();
  expect(page.url(), "returns to the inpatient chart").toBe(chartUrl);
  await expect(rxPanel.locator("header")).toContainText(`${before + 1} drug${before + 1 === 1 ? "" : "s"}`);
  // The chart lists a stay's prescribing newest first (owner, 30 Nov 2026): the line just added heads the list.
  await expect(rxPanel.locator("ul").first().locator(":scope > li").first()).toContainText(DRUG);
  await expect(rxPanel.getByRole("listitem").filter({ hasText: DRUG }).first()).toContainText("1-0-0");

  // Seeded notes on the chart were signed by the doctor login.
  const notes = panel(page, /^Clinical Notes$/);
  await expect(notes.getByText(new RegExp(`^Signed by ${rx(doctorName)}`)).first()).toBeVisible();

  // Nothing is pre-filled into the discharge summary. The drug is offered beside
  // the draft and goes in only when the doctor adds it. (Not saved: the seeded
  // patient stays admitted.) The summary is drafted on its own page since step 3.
  await panel(page, /^Discharge Summary$/).getByRole("link", { name: "Write Discharge Summary" }).click();
  await page.waitForURL(/\/summaries\/\d+$/);
  await pageShown(page);
  const discharge = panel(page, /^Start the Discharge Summary$/);
  const treatment = control(discharge, /^Treatment Given/);
  await expect(treatment).toHaveValue("");
  await expect(discharge.locator('input[name="f_medDrug_0"]'), "no take-home medicine filled in").toHaveValue("");
  await expect(control(discharge, /^Final Diagnosis/)).toHaveValue("");
  const line = discharge.getByRole("listitem").filter({ hasText: DRUG }).last();
  await expect(line).toContainText("during the stay");
  await line.getByRole("button", { name: /^Add to Treatment Given/ }).click();
  await expect(treatment).toHaveValue(/Tab\. Pantoprazole 40mg · 1 tab · 1-0-0 · 7 days/);
});
