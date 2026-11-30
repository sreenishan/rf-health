import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { Client } from "pg";
import {
  BILL_HISTORY_ROLES,
  CLINICAL_FLAG_ROLES,
  CLINICAL_PRINT_ROLES,
  CONSENTS_DASHBOARD_ROLES,
  NAV_BY_ROLE,
  RECORD_CLINICAL_TAB_ROLES,
  canAccess,
  canSeeClinicalFlags,
  canSeeRecordClinical,
  type Role,
} from "../src/lib/access";
import { canAct } from "../src/lib/action-roles";
import { IMAGING_LAB_ORDER_STAGE, LAB_STAGE_WORDING, RADIOLOGY_STAGE_WORDING, orderedByText } from "../src/lib/investigation-stage";
import { ROUND_NOTE_STAY_ENDED, awaitingConfirmation, enteredOnBehalfText, roundNoteState, wardNotesFilter } from "../src/lib/ward-notes";
import { GENERIC_TEMPLATE_KEY } from "../src/lib/templates";
import { IMAGING_TESTS, matchImagingLabOrders } from "../src/app/(app)/lab/_lib/analytes";
import { fmtDate } from "../src/lib/utils";
import { RUN, loginName, signInAs } from "./support/journey";
import { fillRemainingRequired, pageShown, panel } from "./support/ui";
import { releaseReport } from "./support/lab-release";

/**
 * Hospital feedback round 1, Step 1 (owner approval of 13 Nov 2026).
 *
 *  1.1  A doctor has no Consents menu entry and is refused /consents, but keeps
 *       the record's Consents & History tab and the surgery case's consent.
 *  1.2  The lab and radiology worklists say who ordered (the ordering doctor,
 *       else the consultant as of the order), where the patient is and the
 *       order's date; the record and the order pad say each investigation's
 *       precise stage; an imaging study raised as a lab order is shown,
 *       labelled, on the record.
 *  1.3  Billing sees billing only: refused the four clinical prints, shown no
 *       clinical tab, allergy or blood group (header, quick view, the summary
 *       API), and has each patient's Bills & Payments and a patient filter on
 *       Bill History.
 *  1.4  A nurse enters a ward round note on a doctor's behalf; any doctor
 *       confirms it; the labels; one combined, filterable list of round and
 *       nursing notes on both charts; an empty nursing note saves nothing.
 *
 * WRITES DATA: two investigations and one sample collection on the first
 * inpatient's stay, one nursing note and one ward round note (confirmed).
 * Run on a disposable copy (HMS_URL). The imaging-as-lab check reads the
 * disposable schema (MIG_SCHEMA and PROCEDURE_CONSENT_DB_SCHEMA, as the
 * consent specs) and is skipped without it.
 */

test.describe.configure({ mode: "serial" });
test.setTimeout(6 * 60_000);

const ROLES = Object.keys(NAV_BY_ROLE) as Role[];
const NO_ACCESS = "No access to this screen";
const CLINICAL_PRINTS = ["/print/prescription/1", "/print/discharge-summary/1", "/print/lab-report/1", "/print/radiology-report/1"];

/* ── Rules (no server) ──────────────────────────────────────────────────── */

test.describe("rules", () => {
  test("1.1: the consents dashboard is the front desk's, nurses', records' and administrator's; a doctor keeps every other consent screen", () => {
    expect([...CONSENTS_DASHBOARD_ROLES].sort()).toEqual(["admin", "front_desk", "mrd", "nurse"]);
    expect(NAV_BY_ROLE.doctor.some((i) => i.href === "/consents")).toBe(false);
    expect(canAccess("doctor", "/consents")).toBe(false);
    expect(canAct("doctor", "applyConsentFilters")).toBe(false);
    for (const path of ["/consents/general/2", "/consents/procedure/2", "/patients/3/consents/procedure/new", "/print/consent-procedure/2"])
      expect(canAccess("doctor", path), path).toBe(true);
    for (const a of ["createProcedureConsent", "signProcedureConsent", "revokeProcedureConsent"] as const) expect(canAct("doctor", a), a).toBe(true);
  });

  test("1.3: every role but billing prints a clinical document, is shown the clinical tabs and the allergies and blood group", () => {
    // Staff (owner decision, 30 Nov 2026) never sees a patient at all, so it is left out with billing.
    const clinical = (r: string) => r !== "billing" && r !== "staff";
    for (const list of [CLINICAL_PRINT_ROLES, RECORD_CLINICAL_TAB_ROLES, CLINICAL_FLAG_ROLES])
      expect([...list].sort()).toEqual(ROLES.filter(clinical).sort());
    for (const role of ROLES) {
      for (const doc of CLINICAL_PRINTS) expect(canAccess(role, doc), `${role} ${doc}`).toBe(clinical(role));
      expect(canSeeRecordClinical(role), role).toBe(clinical(role));
      expect(canSeeClinicalFlags(role), role).toBe(clinical(role));
      // Bills & Payments: billing and the administrator (read-only), from their Billing menu.
      expect(canAccess(role, "/billing/patient/7"), `${role} Bills & Payments`).toBe((BILL_HISTORY_ROLES as readonly string[]).includes(role));
    }
    expect(canAccess("billing", "/print/bill/7")).toBe(true);
    expect(canAccess("insurance", "/print/discharge-summary/7")).toBe(true);
  });

  test("1.2 and 1.4: the stage words, the ordering doctor's line and the round note's labels", () => {
    expect(LAB_STAGE_WORDING).toEqual({
      ordered: "Sample not collected yet",
      collected: "Sample collected",
      resulted: "Result entered, awaiting release",
      validated: "Released",
    });
    expect(RADIOLOGY_STAGE_WORDING).toEqual({ ordered: "Not performed yet", performed: "Performed, awaiting report", reported: "Reported" });
    expect(orderedByText("Dr. Ramesh Varma", "Dr. Anitha Reddy")).toBe("Ordered by Dr. Ramesh Varma");
    expect(orderedByText(null, "Dr. Anitha Reddy")).toBe("Consultant Dr. Anitha Reddy");
    expect(roundNoteState({ signed: true, enteredBy: null, confirmedAt: null })).toBe("signed");
    // A doctor's own note not yet signed is a draft, never called signed (L3).
    expect(roundNoteState({ signed: false, enteredBy: null, confirmedAt: null })).toBe("draft");
    expect(roundNoteState({ signed: false, enteredBy: 4, confirmedAt: null })).toBe("awaiting");
    expect(roundNoteState({ signed: true, enteredBy: 4, confirmedAt: new Date() })).toBe("confirmed");
    expect(enteredOnBehalfText({ nurse: "Revathi", consultant: "Dr. Ramesh Varma", confirmedBy: null, confirmedAt: null })).toBe(
      "Entered by Revathi, on behalf of Dr. Ramesh Varma · Awaiting confirmation"
    );
    expect(
      enteredOnBehalfText({ nurse: "Revathi", consultant: "Dr. Ramesh Varma", confirmedBy: "Dr. Anitha Reddy", confirmedAt: new Date(2026, 10, 13, 10, 42) })
    ).toMatch(/^Entered by Revathi, on behalf of Dr\. Ramesh Varma · Confirmed by Dr\. Anitha Reddy, 13 Nov 2026/);
    expect([wardNotesFilter(undefined), wardNotesFilter("round"), wardNotesFilter("nursing"), wardNotesFilter("x")]).toEqual(["all", "round", "nursing", "all"]);
    // A nurse enters, a doctor confirms; the administrator does neither (clinical records, D-09).
    expect(canAct("nurse", "enterRoundNote")).toBe(true);
    expect(canAct("doctor", "enterRoundNote")).toBe(false);
    expect(canAct("doctor", "confirmRoundNote")).toBe(true);
    expect(canAct("nurse", "confirmRoundNote")).toBe(false);
    expect(canAct("admin", "enterRoundNote")).toBe(false);
    expect(canAct("admin", "confirmRoundNote")).toBe(false);
  });

  test("1.4: a round note a nurse entered is not quoted as the doctor's (prescription, pre-auth diagnosis) until confirmed", () => {
    expect(awaitingConfirmation({ enteredBy: 4, confirmedAt: null })).toBe(true);
    expect(awaitingConfirmation({ enteredBy: 4, confirmedAt: new Date() })).toBe(false);
    expect(awaitingConfirmation({ enteredBy: null, confirmedAt: null })).toBe(false);
    const source = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");
    expect(source("src/app/(print)/print/prescription/[encounterId]/page.tsx")).toContain(".filter((n) => !awaitingConfirmation(n))");
    expect(source("src/app/(app)/insurance/_lib/data.ts")).toContain("or(isNull(clinicalNote.enteredBy), isNotNull(clinicalNote.confirmedAt))");
  });

  test("1.2c: per visit and study, the oldest imaging lab order pairs with the oldest radiology order; the rest stay on no worklist", () => {
    const labs = [
      { id: 1, testName: "CT Brain (Plain)" },
      { id: 2, testName: "2D Echocardiography" },
      { id: 3, testName: "CT Brain (Plain)" },
    ];
    const studies = [{ id: 10, studyName: "CT Brain (Plain)" }, { id: 11, studyName: "X-Ray Chest PA View" }];
    const { pairOf, unmatched } = matchImagingLabOrders(labs, studies);
    expect(pairOf.get(studies[0])?.id).toBe(1);
    expect(pairOf.has(studies[1])).toBe(false);
    expect(unmatched.map((l) => l.id)).toEqual([2, 3]);
    expect(IMAGING_LAB_ORDER_STAGE).toBe("Not yet registered at Radiology");
  });
});

/* ── In the browser ─────────────────────────────────────────────────────── */

async function open(page: Page, href: string): Promise<void> {
  await page.goto(href);
  await pageShown(page);
}

async function toast(page: Page, text: string): Promise<void> {
  await expect(page.getByText(text, { exact: true }).first()).toBeVisible();
}

/** A patient with a recorded allergy and a blood group, found through the summary API as a doctor sees it. */
async function patientWithFlags(page: Page): Promise<{ id: number; uhid: string; name: string }> {
  for (let id = 1; id <= 60; id++) {
    const res = await page.request.get(`/api/patients/${id}/summary`);
    if (res.status() !== 200) continue;
    const body = (await res.json()) as {
      patient: { uhid: string; name: string; bloodGroup?: string | null };
      allergyList?: { state: string };
    };
    if (body.allergyList?.state === "recorded" && body.patient.bloodGroup) return { id, uhid: body.patient.uhid, name: body.patient.name };
  }
  throw new Error("no patient with an allergy and a blood group in the demo data");
}

let flagged = { id: 0, uhid: "", name: "" };

test("1.3: billing is refused the four clinical prints, and sees no allergy or blood group on the record, the quick view or the API", async ({ page }) => {
  await signInAs(page, "doctor");
  flagged = await patientWithFlags(page);
  const doctorView = await (await page.request.get(`/api/patients/${flagged.id}/summary`)).json();
  expect(doctorView.patient.bloodGroup).toBeTruthy();
  expect(doctorView.clinicalFlags).toBe(true);
  await open(page, `/patients/${flagged.id}`);
  await expect(page.locator("[data-allergy-banner]").first()).toBeVisible();
  // The register shows the doctor the Blood column and the patient's blood group.
  await open(page, `/patients?q=${encodeURIComponent(flagged.uhid)}`);
  await expect(page.getByRole("columnheader", { name: "Blood", exact: true })).toHaveCount(1);
  await expect(page.locator('td[data-label="Blood"]').first()).toContainText(String(doctorView.patient.bloodGroup));

  await signInAs(page, "billing");
  for (const path of CLINICAL_PRINTS) {
    await page.goto(path);
    await expect(page.getByText(NO_ACCESS).first(), path).toBeVisible();
  }
  // The API leaves both out for billing, on the server.
  const res = await page.request.get(`/api/patients/${flagged.id}/summary`);
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.clinicalFlags).toBe(false);
  expect("bloodGroup" in body.patient || "allergies" in body.patient || "allergyList" in body).toBe(false);
  expect(JSON.stringify(body)).not.toContain(String(doctorView.patient.bloodGroup));

  // The record: no banner, no Clinical Flags, no blood group, no clinical tab, no clinical document.
  await open(page, `/patients/${flagged.id}`);
  await expect(page.locator("[data-allergy-banner]")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Clinical Flags" })).toHaveCount(0);
  await expect(page.locator("[data-patient-banner]")).not.toContainText("Blood");
  await expect(page.locator("[data-patient-banner]")).not.toContainText("Allergies");
  const tabs = page.getByRole("navigation", { name: "Patient record" });
  await expect(tabs.getByRole("link", { name: /^(Prescriptions|Investigations|Follow-ups|Surgeries)/ })).toHaveCount(0);
  await open(page, `/patients/${flagged.id}?tab=investigations`);
  await expect(page.getByRole("heading", { name: "Laboratory", exact: true })).toHaveCount(0);
  await open(page, `/patients/${flagged.id}?tab=documents`);
  await expect(page.locator('a[href^="/print/prescription/"], a[href^="/print/discharge-summary/"], a[href^="/print/lab-report/"], a[href^="/print/radiology-report/"]')).toHaveCount(0);

  // The register: no Blood column on the desk table and no Blood caption on a phone's stacked card.
  await open(page, `/patients?q=${encodeURIComponent(flagged.uhid)}`);
  await expect(page.getByRole("columnheader", { name: "Blood", exact: true })).toHaveCount(0);
  await expect(page.locator('td[data-label="Blood"]')).toHaveCount(0);
  const desk = page.viewportSize();
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, `/patients?q=${encodeURIComponent(flagged.uhid)}`);
  await expect(page.getByRole("link", { name: flagged.name }).first()).toBeVisible();
  await expect(page.locator('td[data-label="Blood"]')).toHaveCount(0);
  await expect(page.locator("main")).not.toContainText(/\bBlood\b/);
  if (desk) await page.setViewportSize(desk);

  // The quick view.
  await open(page, `/patients?q=${encodeURIComponent(flagged.uhid)}`);
  await page.getByRole("button", { name: `Quick view: ${flagged.name}` }).first().click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByText(flagged.uhid).first()).toBeVisible();
  await expect(drawer.locator("[data-allergy-banner]")).toHaveCount(0);
  await expect(drawer).not.toContainText("Blood");
  await expect(drawer).not.toContainText(/Allergies/i);
});

test("1.3: Bills & Payments for billing and the administrator, the Bill History patient filter, no prescriptions on the bill", async ({ page }) => {
  await signInAs(page, "billing");
  await open(page, "/billing/history");
  const first = page.locator('table[aria-label="Bills raised"] tbody tr').first();
  test.skip((await first.count()) === 0, "no bill raised in the current demo data");
  const patientHref = (await first.locator('a[href^="/patients/"]').first().getAttribute("href")) ?? "";
  const pid = patientHref.split("/")[2];
  const encounterHref = (await first.locator('a[href^="/billing/"]').first().getAttribute("href")) ?? "";
  const uhid = (await first.locator("[data-patient-cell] .font-mono").first().innerText()).trim();

  // The patient filter: only that patient's bills, and a link to their Bills & Payments.
  await open(page, `/billing/history?q=${encodeURIComponent(uhid)}`);
  const rows = page.locator('table[aria-label="Bills raised"] tbody tr');
  expect(await rows.count()).toBeGreaterThan(0);
  for (const t of await rows.allInnerTexts()) expect(t).toContain(uhid);
  await page.locator(`[data-patient-bills="${pid}"]`).click();
  await page.waitForURL(new RegExp(`/billing/patient/${pid}$`));
  await pageShown(page);
  await expect(page.getByRole("heading", { name: "Bills & Payments", level: 1 })).toBeVisible();
  const bill = page.locator(`tr[data-bill-row="${encounterHref.split("/")[2]}"]`);
  await expect(bill).toBeVisible();
  await expect(bill.locator("[data-bill-kind]")).toHaveAttribute("data-bill-kind", "final");
  await expect(bill.locator("[data-settlement]")).toHaveText(/^(Settled|Balance due|Credit)$/);
  await expect(bill.getByRole("link", { name: /^Print bill / })).toHaveAttribute("href", /^\/print\/bill\/\d+$/);
  // Billing payments (24 Nov 2026): payments are recorded, and the panel says what the balance nets.
  await expect(page.getByText(/^The balance is the patient share less discounts and what was paid/)).toBeVisible();
  // Reached from the record too.
  await open(page, `/patients/${pid}`);
  await expect(page.getByRole("link", { name: "Bills & Payments" })).toHaveAttribute("href", `/billing/patient/${pid}`);
  // The bill's own screen: no Prescriptions panel for billing.
  await open(page, encounterHref);
  await expect(page.getByRole("heading", { name: "Prescriptions", exact: true })).toHaveCount(0);
  await expect(page.locator('table[aria-label="Prescriptions on this encounter"]')).toHaveCount(0);

  // The administrator reads it (no form on the page) and keeps the bill's Prescriptions panel.
  await signInAs(page, "admin");
  await open(page, `/billing/patient/${pid}`);
  await expect(page.locator(`tr[data-bill-row]`).first()).toBeVisible();
  await expect(page.locator("#main-content form")).toHaveCount(0);
  await open(page, encounterHref);
  await expect(page.getByRole("heading", { name: "Prescriptions", exact: true })).toBeVisible();

  // Anyone else is refused, and is offered no link to it.
  await signInAs(page, "doctor");
  await page.goto(`/billing/patient/${pid}`);
  await expect(page.getByText(NO_ACCESS).first()).toBeVisible();
  await open(page, `/patients/${pid}`);
  await expect(page.getByRole("link", { name: "Bills & Payments" })).toHaveCount(0);
});

test("1.1: a doctor has no Consents menu and is refused /consents; the record's tab and the surgery's consent stay", async ({ page }) => {
  await signInAs(page, "doctor");
  await expect(page.locator('nav a[href="/consents"]')).toHaveCount(0);
  await page.goto("/consents");
  await expect(page.getByText(NO_ACCESS).first()).toBeVisible();
  await open(page, `/patients/${flagged.id || 3}?tab=consents`);
  await expect(page.getByRole("navigation", { name: "Patient record" }).locator('[aria-current="page"]')).toHaveText(/^Consents & History/);
  // The first surgery case on any of the list's tabs.
  let href = "";
  for (const tab of ["", "?tab=scheduled", "?tab=ready", "?tab=awaiting", "?tab=pending", "?tab=completed", "?tab=closed"]) {
    await open(page, `/surgeries${tab}`);
    const hrefs = await page.locator('#main-content a[href^="/surgeries/"]').evaluateAll((as) => as.map((a) => a.getAttribute("href") ?? ""));
    href = hrefs.find((h) => /^\/surgeries\/\d+$/.test(h)) ?? "";
    if (href) break;
  }
  test.skip(!href, "no surgery case in the current demo data");
  await open(page, href);
  await expect(page.locator("[data-surgery-consent]")).toBeVisible();
});

/* ── 1.2 and 1.4 on one inpatient stay ──────────────────────────────────── */

const stay = { admissionId: "", patientId: "", uhid: "", lab: "", study: "", labOrder: "", studyOrder: "" };

test("1.2: the worklists name the ordering doctor, where the patient is and the order's date; the record says each stage", async ({ page }) => {
  const doctor = await loginName(page, "doctor");
  await signInAs(page, "doctor");
  await open(page, "/doctor/inpatients");
  const chart = page.getByRole("link", { name: "Open Chart" }).first();
  test.skip((await chart.count()) === 0, "no inpatient in the current demo data");
  await chart.click();
  await page.waitForURL(/\/doctor\/inpatients\/\d+$/);
  await pageShown(page);
  stay.admissionId = page.url().match(/\/doctor\/inpatients\/(\d+)$/)![1];
  stay.patientId = ((await page.locator('[data-patient-banner] a[href^="/patients/"]').first().getAttribute("href")) ?? "").split("/")[2];
  stay.uhid = (await page.locator("[data-patient-banner] .font-mono").first().innerText()).trim();

  // One lab test and one imaging study from the chart's order pad.
  const pad = panel(page, /^Investigations$/);
  const select = pad.getByRole("combobox", { name: "Investigation", exact: true });
  for (const kind of ["lab", "imaging"] as const) {
    const group = kind === "lab" ? 'optgroup[label="Laboratory"] option' : 'optgroup[label^="Imaging"] option';
    const option = (await select.locator(group).evaluateAll((els) => els.map((o) => ({ v: (o as HTMLOptionElement).value, t: o.textContent ?? "" }))))[0];
    expect(option, `a ${kind} on the service master`).toBeTruthy();
    const name = option.t.replace(/\s*·\s*₹[\d,]+\s*$/, "").trim();
    if (kind === "lab") stay.lab = name;
    else stay.study = name;
    await select.selectOption(option.v);
    if (kind === "imaging") await pad.getByRole("textbox", { name: "Clinical history for imaging" }).fill(`Feedback step 1 ${RUN}`);
    await pad.getByRole("button", { name: "Add", exact: true }).click();
    await toast(page, kind === "imaging" ? "Imaging study ordered. It is on the Radiology worklist." : "Investigation ordered.");
  }
  // The pad: the precise stage, and who ordered. Investigations read newest first (owner, 30 Nov 2026),
  // so this run's order is the first line of its name (an earlier run's may sit below it).
  const labLine = panel(page, /^Investigations$/).getByRole("listitem").filter({ hasText: stay.lab }).first();
  await expect(labLine).toContainText(LAB_STAGE_WORDING.ordered);
  await expect(labLine.locator("[data-ordered-by]")).toHaveText(` by ${doctor}`);
  const studyLine = panel(page, /^Investigations$/).getByRole("listitem").filter({ hasText: stay.study }).first();
  await expect(studyLine).toContainText(RADIOLOGY_STAGE_WORDING.ordered);

  const today = fmtDate(new Date());
  await signInAs(page, "lab");
  await open(page, "/lab");
  const labRow = page.locator('table[aria-label="Samples awaiting collection"] tbody tr').filter({ hasText: stay.uhid }).filter({ hasText: stay.lab }).last();
  await expect(labRow.locator("[data-ordered-by]")).toHaveText(`Ordered by ${doctor}`);
  await expect(labRow.locator("[data-order-location]")).toHaveText(/\S · \S/);
  await expect(labRow.locator("[data-ordered-at]")).toContainText(today);
  stay.labOrder = await labRow.locator('input[name="labOrderId"]').inputValue();

  await signInAs(page, "radiology");
  await open(page, "/radiology");
  const studyRow = page.locator('table[aria-label="Studies to perform"] tbody tr').filter({ hasText: stay.uhid }).filter({ hasText: stay.study }).last();
  await expect(studyRow.locator("[data-ordered-by]")).toHaveText(`Ordered by ${doctor}`);
  await expect(studyRow.locator("[data-order-location]")).toHaveText(/\S · \S/);
  await expect(studyRow.locator("[data-ordered-at]")).toContainText(today);
  stay.studyOrder = await studyRow.locator('input[name="orderId"]').inputValue();

  // The record: the stage in words, no value before release.
  await signInAs(page, "doctor");
  await open(page, `/patients/${stay.patientId}?tab=investigations`);
  await expect(page.locator(`tr[data-lab-order="${stay.labOrder}"]`)).toContainText(LAB_STAGE_WORDING.ordered);
  // Who ordered, under the order's date; the Consultant column stays the consultant of the order's time.
  await expect(page.locator(`tr[data-lab-order="${stay.labOrder}"] [data-ordered-by]`)).toHaveText(`Ordered by ${doctor}`);
  await expect(page.locator(`tr[data-imaging-order="${stay.studyOrder}"] [data-ordered-by]`)).toHaveText(`Ordered by ${doctor}`);
  await expect(page.locator(`tr[data-imaging-order="${stay.studyOrder}"]`)).toContainText(RADIOLOGY_STAGE_WORDING.ordered);
  await expect(page.getByText(/^Not (released|reported)$/)).toHaveCount(0);

  // Collected: the record says so.
  await signInAs(page, "lab");
  await open(page, "/lab");
  await page.locator('table[aria-label="Samples awaiting collection"] tbody tr').filter({ has: page.locator(`input[name="labOrderId"][value="${stay.labOrder}"]`) }).getByRole("button", { name: /^Collect / }).click();
  await expect(page.locator(`input[name="labOrderId"][value="${stay.labOrder}"]`)).toHaveCount(0);
  await signInAs(page, "doctor");
  await open(page, `/patients/${stay.patientId}?tab=investigations`);
  await expect(page.locator(`tr[data-lab-order="${stay.labOrder}"] [data-investigation-stage]`)).toHaveText(LAB_STAGE_WORDING.collected);

  // Result Entry and Released Reports say the same as Pending Samples (owner: every lab list).
  await signInAs(page, "lab");
  await open(page, "/lab/results");
  const bench = page.locator('table[aria-label="Samples on the bench"] tbody tr').filter({ has: page.locator(`a[href="/lab/results/${stay.labOrder}"]`) });
  await expect(bench).toHaveCount(1);
  await expect(bench.locator("[data-ordered-by]")).toHaveText(`Ordered by ${doctor}`);
  await expect(bench.locator("[data-order-location]")).toHaveText(/\S · \S/);
  await expect(bench.locator("[data-ordered-at]")).toContainText(today);
  await open(page, `/lab/results/${stay.labOrder}`);
  const entry = page.locator('form:has(input[name="labOrderId"]):has([name^="v_"])');
  const numbers = entry.locator('input[type="number"][name^="v_"]');
  for (let i = 0; i < (await numbers.count()); i++) await numbers.nth(i).fill("5");
  // A choice takes its normal answer where it has one ("No growth", "Negative"), so the free-text lines that are
  // required only after an abnormal one (an organism, its sensitivity) stay blank; a required text line is filled.
  const choices = entry.locator('select[name^="v_"]');
  for (let i = 0; i < (await choices.count()); i++) {
    const options = await choices.nth(i).locator("option:not([disabled])").evaluateAll((os) =>
      os.map((o) => ({ value: (o as HTMLOptionElement).value, text: o.textContent ?? "" }))
    );
    const normal = options.find((o) => /no growth|negative|non[- ]?reactive|normal|absent|nil/i.test(o.text)) ?? options[0];
    await choices.nth(i).selectOption(normal.value);
  }
  const texts = entry.locator('input[type="text"][name^="v_"][required], textarea[name^="v_"][required]');
  for (let i = 0; i < (await texts.count()); i++) await texts.nth(i).fill("Within normal limits");
  await entry.getByRole("button", { name: "Save Results" }).click();
  await toast(page, "Results saved. The report now awaits release by the laboratory.");
  await open(page, "/lab/results");
  const awaitingRelease = page.locator('table[aria-label="Results awaiting release"] tbody tr').filter({ has: page.locator(`a[href="/lab/results/${stay.labOrder}"]`) });
  await expect(awaitingRelease.locator("[data-ordered-by]")).toHaveText(`Ordered by ${doctor}`);
  await expect(awaitingRelease.locator("[data-order-location]")).toHaveText(/\S · \S/);
  await expect(awaitingRelease.locator("[data-ordered-at]")).toContainText(today);
  await open(page, `/lab/results/${stay.labOrder}`);
  await releaseReport(page);
  await page.waitForURL(new RegExp(`/print/lab-report/${stay.labOrder}$`));
  await open(page, `/lab/reports?q=${encodeURIComponent(stay.uhid)}`);
  const released = page.locator('table[aria-label="Released laboratory reports"] tbody tr').filter({ has: page.locator(`a[href="/print/lab-report/${stay.labOrder}"]`) });
  await expect(released).toHaveCount(1);
  await expect(released.locator("[data-ordered-by]")).toHaveText(`Ordered by ${doctor}`);
  await expect(released.locator("[data-order-location]")).toHaveText(/\S · \S/);
  await expect(released.locator("[data-ordered-at]")).toContainText(today);

  // No page-level sideways scroll on either list, from a phone to a laptop.
  const desk = page.viewportSize();
  for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const path of ["/lab/results", "/lab/reports"]) {
      await open(page, path);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(over, `${path} at ${width}px scrolls sideways by ${over}px`).toBeLessThanOrEqual(0);
    }
  }
  if (desk) await page.setViewportSize(desk);
});

/** The disposable schema's database, as the consent specs reach it; null outside a disposable run. */
async function disposableDb(): Promise<{ c: Client; schema: string } | null> {
  const schema = process.env.MIG_SCHEMA ?? "";
  const ok = /^mig_[a-z0-9_]+$/.test(schema) && process.env.PROCEDURE_CONSENT_DB_SCHEMA === schema && !!process.env.DATABASE_URL;
  if (!ok) return null;
  const c = new Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  return { c, schema };
}
const NEEDS_DB = "needs the disposable schema's database (MIG_SCHEMA, PROCEDURE_CONSENT_DB_SCHEMA, DATABASE_URL)";

test("1.2c: a lab order whose test is an imaging study is on the record, labelled, unless Radiology registered the same study", async ({ page }) => {
  const db = await disposableDb();
  test.skip(!db, NEEDS_DB);
  const { c, schema: SCHEMA } = db!;
  // Each imaging lab order, and whether a radiology order of its visit pairs with it: per visit and study,
  // the n-th oldest lab order pairs with the n-th oldest radiology order (matchImagingLabOrders).
  let rows: { order: number; patient: number; matched: boolean }[] = [];
  try {
    const r = await c.query<{ order: number; patient: number; matched: boolean }>(
      `with l as (
         select o.id, o.encounter_id, o.test_name,
                row_number() over (partition by o.encounter_id, o.test_name order by o.ordered_at, o.id) as n
           from "${SCHEMA}"."lab_order" o where o.test_name = any($1::text[])),
       r as (select encounter_id, study_name, count(*) as c from "${SCHEMA}"."radiology_order" group by 1, 2)
       select l.id as "order", e.patient_id as patient, l.n <= coalesce(r.c, 0) as matched
         from l join "${SCHEMA}"."encounter" e on e.id = l.encounter_id
         left join r on r.encounter_id = l.encounter_id and r.study_name = l.test_name
        order by l.id`,
      [Object.keys(IMAGING_TESTS)]
    );
    rows = r.rows;
  } finally {
    await c.end();
  }
  const alone = rows.find((x) => !x.matched);
  const paired = rows.find((x) => x.matched);
  test.skip(!alone && !paired, "no imaging lab order in the current demo data");
  await signInAs(page, "doctor");
  // One with no radiology order: listed with the lab orders, labelled, waiting for Radiology (not a lab stage).
  if (alone) {
    await open(page, `/patients/${alone.patient}?tab=investigations`);
    const row = page.locator(`tr[data-lab-order="${alone.order}"]`);
    await expect(row.locator("[data-imaging-as-lab]")).toHaveText("Imaging study ordered as a lab test (on no worklist)");
    await expect(row.locator("[data-investigation-stage]")).toHaveText(IMAGING_LAB_ORDER_STAGE);
    await expect(row).not.toContainText(LAB_STAGE_WORDING.ordered);
  }
  // One paired with the desk's radiology order: the same study, shown once, under Imaging only.
  if (paired) {
    await open(page, `/patients/${paired.patient}?tab=investigations`);
    await expect(page.locator(`tr[data-lab-order="${paired.order}"]`)).toHaveCount(0);
  }
});

test("1.4: a nurse enters a round note on the doctor's behalf, a doctor confirms it; one list with a filter on both charts", async ({ page }) => {
  test.skip(!stay.admissionId, "no inpatient stay from the step before");
  const nurse = await loginName(page, "nurse");
  const doctor = await loginName(page, "doctor");
  const nurseChart = `/nurse/inpatients/${stay.admissionId}`;
  const doctorChart = `/doctor/inpatients/${stay.admissionId}`;
  const roundText = `Seen on the round by the consultant, plan dictated to the nurse. Ref ${RUN}.`;
  const nursingText = `Comfortable through the shift, charted for step 1. Ref ${RUN}.`;

  await signInAs(page, "nurse");
  await open(page, nurseChart);
  // An empty nursing note is refused by the server (the form's required set aside).
  const noteForm = page.locator("#note-form form");
  await noteForm.locator('textarea[name="note"]').evaluate((el) => el.removeAttribute("required"));
  await noteForm.getByRole("button", { name: "Save Note" }).click();
  await toast(page, "Nothing was saved. Write the observation first.");
  await page.locator("#note-form textarea[name=\"note\"]").fill(nursingText);
  await page.locator("#note-form").getByRole("button", { name: "Save Note" }).click();
  await toast(page, "Nursing note added to the chart.");

  // A doctor the form does not offer is refused, though the consultant exists (L2): one in a department
  // with no active specialty, added for this check and removed after it.
  const db = await disposableDb();
  if (db) {
    let ghost = 0;
    try {
      ghost = (
        await db.c.query<{ id: number }>(
          `insert into "${db.schema}"."consultant" (name, qualification, reg_no, department) values ($1, 'MBBS', $2, $3) returning id`,
          [`Dr. Not Offered ${RUN}`, `TEST/${RUN}`, `Not Offered ${RUN}`]
        )
      ).rows[0].id;
      await open(page, nurseChart);
      const crafted = page.locator("#round-form form");
      await crafted.locator('select[name="onBehalfOf"]').evaluate((el, id) => {
        const s = el as HTMLSelectElement;
        s.add(new Option("Not offered", String(id)));
        s.value = String(id);
      }, ghost);
      await crafted.locator('textarea[name^="f_"]').first().fill(`Not on the form's list. Ref ${RUN}.`);
      await fillRemainingRequired(crafted, `Not on the form's list. Ref ${RUN}.`);
      await crafted.getByRole("button", { name: "Save Round Note" }).click();
      await toast(page, "Nothing was saved. Choose the doctor who dictated the note.");
      const saved = (await db.c.query<{ n: number }>(`select count(*)::int as n from "${db.schema}"."clinical_note" where on_behalf_of = $1`, [ghost])).rows[0].n;
      expect(saved, "no note on behalf of a doctor the form does not offer").toBe(0);
    } finally {
      if (ghost) await db.c.query(`delete from "${db.schema}"."consultant" where id = $1`, [ghost]);
      await db.c.end();
    }
    await open(page, nurseChart);
  }

  // The round note: the dictating doctor defaults to the consultant of record.
  const round = page.locator("#round-form form");
  await expect(round.locator('select[name="onBehalfOf"]')).not.toHaveValue("");
  const onBehalf = (await round.locator('select[name="onBehalfOf"] option:checked').innerText()).split(" · ")[0].trim();
  await round.locator('textarea[name^="f_"]').first().fill(roundText);
  await fillRemainingRequired(round, roundText);
  await round.getByRole("button", { name: "Save Round Note" }).click();
  await toast(page, "Round note saved. It awaits a doctor's confirmation.");
  const list = panel(page, /^Ward Round and Nursing Notes$/);
  const entry = list.locator('li[data-note-kind="round"]').filter({ hasText: roundText });
  await expect(entry).toHaveCount(1);
  await expect(entry.locator("[data-round-state]")).toHaveAttribute("data-round-state", "awaiting");
  await expect(entry.locator("[data-round-state]")).toHaveText(`Entered by ${nurse}, on behalf of ${onBehalf} · Awaiting confirmation`);
  await expect(entry.getByRole("button", { name: "Confirm Note" })).toHaveCount(0);
  await expect(list.locator('li[data-note-kind="nursing"]').filter({ hasText: nursingText })).toHaveCount(1);

  // The filter, by plain links: Ward round only, Nursing only.
  await open(page, `${nurseChart}?notes=round`);
  await expect(panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]')).toHaveCount(0);
  await expect(panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]').filter({ hasText: roundText })).toHaveCount(1);
  await expect(page.getByRole("navigation", { name: "Filter notes" }).locator('[aria-current="page"]')).toHaveText(/^Ward round/);

  // The doctor: the same list, and Confirm Note.
  await signInAs(page, "doctor");
  await open(page, doctorChart);
  const docEntry = panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]').filter({ hasText: roundText });
  await expect(docEntry.locator("[data-round-state]")).toHaveAttribute("data-round-state", "awaiting");
  await docEntry.getByRole("button", { name: "Confirm Note" }).click();
  await toast(page, "Round note confirmed and signed.");
  const confirmed = panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]').filter({ hasText: roundText });
  await expect(confirmed.locator("[data-round-state]")).toHaveAttribute("data-round-state", "confirmed");
  await expect(confirmed.locator("[data-round-state]")).toContainText(`Entered by ${nurse}, on behalf of ${onBehalf} · Confirmed by ${doctor}, `);
  await expect(confirmed.getByRole("button", { name: "Confirm Note" })).toHaveCount(0);
  await open(page, `${doctorChart}?notes=nursing`);
  await expect(panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]')).toHaveCount(0);
  await expect(panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="nursing"]').filter({ hasText: nursingText })).toHaveCount(1);

  // The nurse's chart shows it confirmed too.
  await signInAs(page, "nurse");
  await open(page, nurseChart);
  await expect(
    panel(page, /^Ward Round and Nursing Notes$/).locator('li[data-note-kind="round"]').filter({ hasText: roundText }).locator("[data-round-state]")
  ).toHaveAttribute("data-round-state", "confirmed");

  // The administrator reads both charts with no form to enter or confirm a round note.
  await signInAs(page, "admin");
  await open(page, nurseChart);
  await expect(page.locator("#round-form")).toHaveCount(0);
  await open(page, doctorChart);
  await expect(page.getByRole("button", { name: "Confirm Note" })).toHaveCount(0);
});

test("1.4: a round note is confirmed only while the patient is admitted; Confirm Note keeps the notes filter", async ({ page }) => {
  test.skip(!stay.admissionId, "no inpatient stay from the step before");
  const db = await disposableDb();
  test.skip(!db, NEEDS_DB);
  const { c, schema } = db!;
  const ids: number[] = [];
  try {
    const one = async <T,>(sql: string, params: unknown[] = []): Promise<T | undefined> => (await c.query(sql, params)).rows[0] as T | undefined;
    const nurse = await one<{ id: number }>(`select id from "${schema}"."app_user" where role = 'nurse' order by id limit 1`);
    const ended = await one<{ admission: number; encounter: number; consultant: number }>(
      `select a.id as admission, e.id as encounter, e.consultant_id as consultant from "${schema}"."admission" a
         join "${schema}"."encounter" e on e.id = a.encounter_id where a.discharged_at is not null order by a.id limit 1`
    );
    const current = await one<{ encounter: number; consultant: number }>(
      `select e.id as encounter, e.consultant_id as consultant from "${schema}"."admission" a
         join "${schema}"."encounter" e on e.id = a.encounter_id where a.id = $1 and a.discharged_at is null`,
      [Number(stay.admissionId)]
    );
    test.skip(!nurse || !ended || !current, "needs a nurse login, a discharged stay and the open stay");
    // Two notes a nurse entered, awaiting a doctor: one on the discharged stay, one on the open stay.
    const enter = `insert into "${schema}"."clinical_note" (encounter_id, template_key, payload, authored_by, created_at, signed, entered_by, on_behalf_of)
                   values ($1, $2, $3::jsonb, null, now(), false, $4, $5) returning id`;
    const payload = JSON.stringify({ _mode: "round" });
    const onEnded = (await c.query<{ id: number }>(enter, [ended!.encounter, GENERIC_TEMPLATE_KEY, payload, nurse!.id, ended!.consultant])).rows[0].id;
    ids.push(onEnded);
    const onOpen = (await c.query<{ id: number }>(enter, [current!.encounter, GENERIC_TEMPLATE_KEY, payload, nurse!.id, current!.consultant])).rows[0].id;
    ids.push(onOpen);

    // The discharged stay's chart lists the note awaiting confirmation and offers no Confirm Note.
    await signInAs(page, "doctor");
    await open(page, `/doctor/inpatients/${ended!.admission}?notes=round`);
    const endedEntry = page.locator(`li[data-note-kind="round"][data-note-id="${onEnded}"]`);
    await expect(endedEntry.locator("[data-round-state]")).toHaveAttribute("data-round-state", "awaiting");
    await expect(page.getByRole("button", { name: "Confirm Note" })).toHaveCount(0);

    // A Confirm Note sent for it anyway (the open stay's form, pointed at it) is refused, and nothing changes.
    const chart = `/doctor/inpatients/${stay.admissionId}?notes=round`;
    const back = new RegExp(`/doctor/inpatients/${stay.admissionId}\\?notes=round$`);
    await open(page, chart);
    const form = page.locator(`li[data-note-id="${onOpen}"] form:has(input[name="noteId"])`);
    await expect(form.locator('input[name="returnTo"]')).toHaveValue(chart);
    await form.locator('input[name="noteId"]').evaluate((el, id) => ((el as HTMLInputElement).value = String(id)), onEnded);
    await form.getByRole("button", { name: "Confirm Note" }).click();
    await toast(page, ROUND_NOTE_STAY_ENDED);
    await expect(page).toHaveURL(back);
    const after = await one<{ signed: boolean; confirmed_at: Date | null }>(`select signed, confirmed_at from "${schema}"."clinical_note" where id = $1`, [onEnded]);
    expect(after).toEqual({ signed: false, confirmed_at: null });

    // On the open stay it confirms, and comes back to the list as it was filtered.
    await open(page, chart);
    await page.locator(`li[data-note-id="${onOpen}"]`).getByRole("button", { name: "Confirm Note" }).click();
    await toast(page, "Round note confirmed and signed.");
    await expect(page).toHaveURL(back);
    await expect(page.locator(`li[data-note-id="${onOpen}"] [data-round-state]`)).toHaveAttribute("data-round-state", "confirmed");
  } finally {
    // What is left unconfirmed (the refused note on the discharged stay) is removed; a confirmed one keeps its audit row.
    if (ids.length) await c.query(`delete from "${schema}"."clinical_note" where id = any($1::int[]) and confirmed_at is null`, [ids]);
    await c.end();
  }
});
