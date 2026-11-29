import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, test } from "@playwright/test";
import {
  GUARD_TAG,
  Project,
  defaultButton,
  enterActions,
  firstSubmit,
  oneLineFields,
  scanFiles,
  tsxFiles,
  type ScannedForm,
} from "./support/form-scan";

/**
 * Owner decision, 20 Oct 2026: Enter never submits a consequential form.
 *
 * Enter in a one-line field (an `<input>` of type text, number, date, time,
 * tel and the like, or with no type) submits its form by pressing the form's
 * first submit button. Where that button decides something, the form opens on
 * `<NoImplicitSubmit />` (src/components/no-implicit-submit.tsx), so Enter
 * sends nothing and only a click on a real button submits. Its disabled
 * default button stops Enter in the text-type fields (text, number, tel and
 * the like), from the server HTML on; the browser lets Enter in a date or time
 * field, or on a radio button or checkbox, past a disabled default to the
 * first real button, and the guard's Enter key handler stops those once the
 * page's script runs (without JavaScript only text-type fields are covered).
 * This spec checks the guard is there and first; tests/enter-guard.spec.ts
 * presses Enter in the browser.
 *
 * This is the rule over the source, read with the TypeScript compiler (no
 * server, no browser): every `<form>` in src/app and src/components that has a
 * one-line field and whose action, or whose first submit button's formAction,
 * is one of CONSEQUENTIAL opens on NoImplicitSubmit as its first submit
 * control. The forms that do are listed in GUARDED, and every other
 * server-action form with a one-line field is listed by its action in
 * ENTER_SUBMITS: a new form, or a new action, with a one-line field fails here
 * until someone decides which list it belongs in.
 *
 * A self-test at the end runs the same rule on small inline samples and
 * proves it reports a missing guard, a guard placed after a button, a
 * consequential formAction, a field inside a component, a field rendered by a
 * helper (`{slotFields()}`, `{fields}`, `{rows.map(row)}`), and an
 * unclassified action. The browser tests are tests/enter-guard.spec.ts and
 * tests/note-enter-key.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const SOURCES = [path.join(REPO, "src", "app"), path.join(REPO, "src", "components")];

/** The server actions whose button Enter must never press, and what that button does. */
const CONSEQUENTIAL: Record<string, string> = {
  saveConsultationNote: "signs the note; the first button is Sign & Advise Admission (UI Batch 1)",
  decidePreauth: "records the payer's decision; the first button is Approve in Full, whatever amount was typed",
  recordClaimOutcome: "records the claim's outcome; the first button is Record Settlement",
  correctLabResult: "corrects a lab value before release (Save Correction)",
  amendLabResult: "amends a released lab value and alerts the doctor (Amend Result)",
  reverseBillLine: "reverses a charge on a voided bill (Reverse Charge)",
  closeVisit: "closes a visit for good (Close Visit)",
  cancelFollowUp: "cancels a follow-up (Cancel Follow-up)",
  admitPatient: "admits; its first button is Reserve Selected Bed, sent without validation",
  transferBed: "moves the patient to another bed (Move Patient)",
  changeConsultant: "hands the stay to another consultant (Change Consultant)",
  recordSurgeryDecision: "records the surgery decision (Record Decision)",
  rescheduleSurgery: "reschedules the surgery (Reschedule Surgery)",
  dispenseLine: "issues stock to the patient (Issue)",
  issueIndent: "issues stock to the ward (Issue)",
  // Owner decision, 20 Oct 2026 (the second list): moved here from ENTER_SUBMITS.
  dischargePatient: "discharges the patient, releases the bed and closes the encounter (Complete Discharge & Print Summary)",
  saveRoundNote: "signs a ward round note, which cannot be edited once signed (Save Round Note)",
  scheduleSurgery: "books the theatre slot (Schedule Surgery); Start and Duration come from slotFields()",
  receiveBatch: "adds a batch to pharmacy stock (Receive Into Store)",
  addManualLine: "adds a charge to the bill (Add Charge)",
  // Consents (owner, 31 Oct 2026, Phase 2): recording the signed form and revoking it are decisions.
  recordGeneralConsentDecision: "records a general consent as accepted on the signed form (Record Acceptance)",
  revokeGeneralConsent: "revokes an accepted general consent (Revoke Consent)",
  // Consents (owner, 31 Oct 2026, Phase 3): the same two forms on a procedure consent.
  recordProcedureConsentDecision: "records a procedure consent as accepted on the signed form (Record Acceptance)",
  revokeProcedureConsent: "revokes an accepted procedure consent (Revoke Consent)",
  // Consents (owner, 31 Oct 2026, Phase 4): the valuables list and an item handed back are each recorded for good.
  // (Void Declaration has only its reason, a multi-line field: Enter there adds a line.)
  recordValuables: "records the valuables declaration and its signed receipt (Record Declaration)",
  returnValuablesItem: "records an item in the hospital's custody as handed back (Return Item)",
  // Allergy and medication history (owner, 31 Oct 2026, Phase 5): stopping a medicine is recorded for good.
  discontinueMedication: "records a medicine on the medication history as stopped (Discontinue Medicine)",
  // Report delivery consent (owner, 31 Oct 2026, Phase 7): the signed preference is recorded for good.
  // (Revoke Consent there has only its reason, a multi-line field: Enter there adds a line.)
  recordReportDeliveryConsent: "records the patient's report delivery preference from the signed form (Record Preference)",
  // Ward round notes (owner, 13 Nov 2026, hospital feedback round 1, 1.4): a nurse's round note on a doctor's behalf.
  enterRoundNote: "files a ward round note on a doctor's behalf, never edited once saved (Save Round Note)",
  // Specialty EMR Phase 3 (owner approved): a refraction is recorded for good, never edited (Save Refraction).
  recordRefraction: "records a refraction on an eye clinic visit, never edited once saved (Save Refraction)",
  // Hospital feedback round 1, Steps 2 to 5 (17 and 18 Nov 2026): each of these forms was released on NoImplicitSubmit.
  // Step 2, the Calendar: a doctor's event is added or corrected (audited).
  createCalendarEvent: "adds an event to a doctor's calendar, audited (Add Event)",
  updateCalendarEvent: "changes a calendar event, audited (Save Changes)",
  // Step 3, discharge summaries: a draft save is audited and refused on an older version.
  saveDischargeSummaryDraft: "saves the discharge summary draft, audited and version-checked (Save Draft)",
  // Step 4, medicine requests and ward stock: requests, charges and stock levels.
  raiseMedicineRequest: "sends a medicine request to Pharmacy (Send to Pharmacy)",
  markMedicineRequestNotAvailable: "closes a medicine request as not available (Close as Not Available)",
  giveFromWardStock: "gives a dose from ward stock and charges the patient (Record and Charge)",
  raiseTopUpIndent: "raises a ward stock top-up indent (Raise Top-up)",
  saveWardStockItem: "adds an item to a ward's stock list or changes its minimum (Add to Ward Stock, Save)",
  // Step 5a: departments, staff and their reporting lines (audited).
  saveDepartment: "adds or changes a department (audited)",
  saveStaff: "adds or changes a staff record and its reporting line (audited)",
  // 0033 (owner, 29 Nov 2026): the Head of Department form. Released on NoImplicitSubmit; it has only pickers today,
  // so it is not in GUARDED (the rule applies to forms with a one-line field), but a field added to it must keep the guard.
  saveDepartmentHeads: "names a department's head and deputy, audited (Save Head and Deputy)",
  // Step 5b: assets and their transfers.
  saveAsset: "adds or changes an asset (audited)",
  receiveAssetTransfer: "receives a transferred asset into its new department (Mark Received)",
  // Step 5d: leave.
  applyLeave: "applies for leave against the balance (Apply for Leave)",
  saveLeaveType: "adds or changes a leave type (audited)",
  setLeaveBalance: "sets or adjusts a leave balance, with a reason (Save Balance)",
  // Step 5e: approval requests and limits.
  raiseRequest: "raises an approval request up the reporting line",
  resubmitRequest: "resubmits a returned approval request to the first manager",
  setApprovalLimit: "sets a staff member's approval limit, audited (Save Limit)",
  // Step 5f: payroll.
  saveSalaryStructure: "saves a salary structure, every amount audited",
  generatePayrollMonth: "generates the month's salary register (Generate Month)",
  addPayrollAdjustment: "adds an insert-only payroll adjustment (Add Adjustment)",
  // Billing payments (owner approval, 24 Nov 2026): every money form was released on NoImplicitSubmit.
  takeReceipt: "records a deposit or payment with its receipt number, never edited (Take Deposit, Take Payment)",
  cancelReceipt: "cancels a receipt for good, with a reason (Cancel Receipt)",
  refundCredit: "pays money back and prints a voucher (Refund)",
  applyDiscount: "gives a discount on the patient share, or sends one for approval (Give Discount)",
  decideDiscountRequest: "rejects a discount above the approval limit, with a reason (Reject Discount)",
  // The medication administration record (MAR, owner decisions 28 Nov 2026, migration 0032): both forms were released on NoImplicitSubmit.
  recordDose: "records a dose as given, held, refused or missed, never changed once recorded (Record Dose)",
  stopMedication: "stops an inpatient medicine early with a reason, audited (Stop Medicine)",
  // Equipment maintenance (owner decisions 29 Nov 2026, migration 0033): both forms with a one-line field were released on NoImplicitSubmit.
  saveMaintenancePlan: "adds or changes a preventive maintenance or calibration plan, audited (Add Plan, Save Plan)",
  resolveMaintenanceTicket: "resolves a maintenance ticket for good with its cost, and moves the asset's condition (Resolve Ticket)",
  // Department requests (owner decisions, 29 Nov 2026, migration 0033): the raise and edit form was released on NoImplicitSubmit.
  raiseDepartmentRequest: "raises a Head of Department's replace or add request (Raise Request)",
  resubmitDepartmentRequest: "resubmits a returned department request, starting its route again (Resubmit Request)",
};

/**
 * Every form guarded today: `<file> › <its consequential actions>`. The 13
 * forms of the 20 Oct decision, the consultation note, and the five the owner
 * added later that day (discharge, round note, Schedule Surgery, Receive
 * Batch, Add Charge). (The lab's correction and amendment are one form, drawn
 * with one action or the other.) Since 31 Oct 2026 (consents, Phase 2), the
 * general consent's Record Acceptance and Revoke Consent forms, (Phase 3)
 * the procedure consent's, and (Phase 4) Record Valuables and Return Item.
 */
const GUARDED = [
  "src/app/(app)/admissions/[encounterId]/admit/page.tsx › admitPatient",
  "src/app/(app)/consents/general/[cid]/page.tsx › recordGeneralConsentDecision",
  "src/app/(app)/consents/general/[cid]/page.tsx › revokeGeneralConsent",
  "src/app/(app)/consents/procedure/[cid]/page.tsx › recordProcedureConsentDecision",
  "src/app/(app)/consents/procedure/[cid]/page.tsx › revokeProcedureConsent",
  "src/app/(app)/patients/[id]/valuables/new/page.tsx › recordValuables",
  "src/app/(app)/valuables/[vid]/page.tsx › returnValuablesItem",
  "src/app/(app)/medications/[mid]/page.tsx › discontinueMedication",
  "src/app/(app)/nurse/inpatients/[admissionId]/page.tsx › enterRoundNote",
  "src/app/(app)/patients/[id]/report-delivery/new/page.tsx › recordReportDeliveryConsent",
  "src/app/(app)/billing/[encounterId]/page.tsx › addManualLine",
  "src/app/(app)/billing/[encounterId]/page.tsx › reverseBillLine",
  "src/app/(app)/doctor/consult/[encounterId]/page.tsx › recordRefraction",
  "src/app/(app)/doctor/consult/[encounterId]/page.tsx › saveConsultationNote",
  "src/app/(app)/doctor/inpatients/[admissionId]/page.tsx › saveRoundNote",
  "src/app/(app)/follow-ups/_lib/follow-up-ui.tsx › cancelFollowUp",
  "src/app/(app)/insurance/[encounterId]/page.tsx › decidePreauth",
  "src/app/(app)/insurance/claims/[encounterId]/page.tsx › recordClaimOutcome",
  "src/app/(app)/lab/results/[labOrderId]/page.tsx › amendLabResult | correctLabResult",
  "src/app/(app)/pharmacy/[encounterId]/page.tsx › dispenseLine",
  "src/app/(app)/pharmacy/indents/page.tsx › issueIndent",
  "src/app/(app)/pharmacy/stock/page.tsx › receiveBatch",
  "src/app/(app)/refraction/[encounterId]/page.tsx › recordRefraction",
  "src/app/(app)/surgeries/[id]/page.tsx › recordSurgeryDecision",
  "src/app/(app)/surgeries/[id]/page.tsx › rescheduleSurgery",
  "src/app/(app)/surgeries/[id]/page.tsx › scheduleSurgery",
  "src/components/stay-transfers.tsx › changeConsultant",
  "src/components/stay-transfers.tsx › transferBed",
  "src/components/visit-closure.tsx › closeVisit",
  // Hospital feedback round 1, Steps 2 to 5 (17 and 18 Nov 2026).
  "src/app/(app)/calendar/[id]/page.tsx › updateCalendarEvent",
  "src/app/(app)/calendar/new/page.tsx › createCalendarEvent",
  "src/app/(app)/summaries/_lib/summary-ui.tsx › saveDischargeSummaryDraft",
  "src/app/(app)/medicine-requests/[encounterId]/page.tsx › raiseMedicineRequest",
  "src/app/(app)/pharmacy/requests/page.tsx › markMedicineRequestNotAvailable",
  "src/app/(app)/ward-stock/page.tsx › giveFromWardStock",
  "src/app/(app)/ward-stock/page.tsx › raiseTopUpIndent",
  "src/app/(app)/ward-stock/page.tsx › saveWardStockItem",
  "src/app/(app)/ward-stock/page.tsx › saveWardStockItem",
  "src/app/(app)/masters/departments/page.tsx › saveDepartment",
  "src/app/(app)/staff/_components/staff-form.tsx › saveStaff",
  "src/app/(app)/assets/[id]/page.tsx › receiveAssetTransfer",
  "src/app/(app)/assets/_components/asset-form.tsx › saveAsset",
  "src/app/(app)/leave/_components/leave-ui.tsx › applyLeave",
  "src/app/(app)/masters/leave-types/page.tsx › saveLeaveType",
  "src/app/(app)/staff-leave/balances/page.tsx › setLeaveBalance",
  "src/app/(app)/requests/_components/request-ui.tsx › raiseRequest | resubmitRequest",
  "src/app/(app)/staff/approval-limits/page.tsx › setApprovalLimit",
  "src/app/(app)/payroll/line/[id]/page.tsx › addPayrollAdjustment",
  "src/app/(app)/payroll/page.tsx › generatePayrollMonth",
  "src/app/(app)/payroll/structures/[id]/page.tsx › saveSalaryStructure",
  // Billing payments (24 Nov 2026): the Payments and Discounts panels and the administrator's rejection.
  "src/app/(app)/billing/_lib/payments-ui.tsx › applyDiscount",
  "src/app/(app)/billing/_lib/payments-ui.tsx › cancelReceipt",
  "src/app/(app)/billing/_lib/payments-ui.tsx › decideDiscountRequest",
  "src/app/(app)/billing/_lib/payments-ui.tsx › refundCredit",
  "src/app/(app)/billing/_lib/payments-ui.tsx › takeReceipt",
  // MAR (0032): the Medication Chart's two Record Dose forms (a scheduled dose, a dose given when required) and Stop Medicine.
  "src/components/mar-chart.tsx › recordDose",
  "src/components/mar-chart.tsx › recordDose",
  "src/components/mar-chart.tsx › stopMedication",
  // Maintenance (0033): a plan's form, and Resolve on a ticket.
  "src/app/(app)/maintenance/_components/plan-form.tsx › saveMaintenancePlan",
  "src/app/(app)/maintenance/tickets/[id]/page.tsx › resolveMaintenanceTicket",
  // Department requests (0033): the raise and edit form.
  "src/app/(app)/dept-requests/_components/dept-request-ui.tsx › raiseDepartmentRequest | resubmitDepartmentRequest",
];

/**
 * Every other server action posted from a form with a one-line field: Enter
 * submits these, as it always has (not part of the 20 Oct decisions). Moving
 * one to CONSEQUENTIAL means guarding its form. Discharge, the round note,
 * Schedule Surgery, Receive Batch and Add Charge were here until the owner
 * moved them on 20 Oct 2026.
 */
const ENTER_SUBMITS = [
  // Sign-in and the user's own password.
  "signIn",
  "changePassword",
  // Registration, appointments and arrivals.
  "registerPatient",
  "updatePatient",
  // (Book and Reschedule Appointment were retired with patient appointments, feedback Step 2, 17 Nov 2026.)
  "registerCasualtyArrival",
  // Clinical entries: vitals, orders, prescriptions, follow-ups, results.
  "recordOpdVitals",
  "addWardVitals",
  "addPrescription",
  "recommendFollowUp",
  "raiseRadiologyOrder",
  "enterResults",
  "planSurgery",
  // Allergy list and medication history (Phase 5, 31 Oct 2026): entries, as a prescription line is.
  "addAllergy",
  "updateAllergy",
  "addMedicationHistory",
  "updateMedicationHistory",
  // The consents dashboard's filters (sent by POST so a typed UHID stays out of the address; read-only): Enter applies them, as in any search.
  "applyConsentFilters",
  // Billing, insurance and pharmacy entries.
  "raisePreauth",
  "mapPrescriptionDrug",
  "raiseIndent",
  // Masters.
  "saveHospitalProfile",
  "saveBed",
  "saveConsultant",
  "saveDrug",
  "saveIcdCode",
  "savePayer",
  "saveService",
  "saveSpecialty",
  "saveSpecialtyField",
  "saveUser",
  "saveWard",
];

/* ── The rule ────────────────────────────────────────────────────────────── */

const consequential = (a: string) => Object.hasOwn(CONSEQUENTIAL, a);

/** A form as a line of a failure message. */
function describe(f: ScannedForm): string {
  const pressed = defaultButton(f);
  const fields = oneLineFields(f).map((o) => o.label);
  return `${f.file}:${f.line} (action ${enterActions(f).join(" | ") || "none"}; Enter presses "${
    pressed?.label || "(a button with no fixed label)"
  }"; one-line fields: ${fields.join(", ") || "none"})`;
}

/** A guarded form's entry in GUARDED. */
function key(f: ScannedForm): string {
  return `${f.file} › ${enterActions(f).filter(consequential).sort().join(" | ")}`;
}

type Verdict = {
  /** The forms the rule applies to: a one-line field, and Enter would send a consequential action. */
  needsGuard: ScannedForm[];
  /** Of those, the ones whose first submit control is not NoImplicitSubmit. */
  missing: string[];
  /** Forms with a NoImplicitSubmit that is not their first submit control (it guards nothing there). */
  misplaced: string[];
  /** Server-action forms with a one-line field whose action is in neither list. */
  unclassified: string[];
};

function check(forms: ScannedForm[], enterSubmits: readonly string[] = ENTER_SUBMITS): Verdict {
  const posting = forms.filter((f) => !f.get && oneLineFields(f).length > 0);
  const needsGuard = posting.filter((f) => enterActions(f).some(consequential));
  return {
    needsGuard,
    missing: needsGuard.filter((f) => firstSubmit(f)?.kind !== "guard").map(describe),
    misplaced: forms.filter((f) => f.controls.some((c) => c.kind === "guard") && firstSubmit(f)?.kind !== "guard").map(describe),
    unclassified: posting
      .filter((f) => !enterActions(f).some((a) => consequential(a) || enterSubmits.includes(a)))
      .map(describe),
  };
}

let scanned: ScannedForm[] | undefined;
/** Every form of the application, read once. */
function forms(): ScannedForm[] {
  scanned ??= scanFiles(new Project(REPO), SOURCES.flatMap(tsxFiles));
  return scanned;
}

/* ── The application ─────────────────────────────────────────────────────── */

test("the scan reads every form of the application", () => {
  const all = forms();
  // `<form` in the source text, comments aside.
  const inSource = SOURCES.flatMap(tsxFiles)
    .map(
      (f) =>
        fs
          .readFileSync(f, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/(^|[^:])\/\/.*$/gm, "$1")
          .match(/<form[\s>]/g)?.length ?? 0
    )
    .reduce((a, b) => a + b, 0);
  expect(all.length, "one scanned form for each <form> in the source").toBe(inSource);
  expect(all.length).toBeGreaterThanOrEqual(90);

  // It sees fields and buttons through components: the note's fields are
  // rendered by TemplateForm, its buttons inside NoteActionBar.
  const note = all.filter((f) => f.actions.includes("saveConsultationNote"));
  expect(note).toHaveLength(1);
  expect(oneLineFields(note[0]).length, "the note's one-line fields, through TemplateForm").toBeGreaterThan(0);
  expect(
    note[0].controls.filter((c) => c.kind === "submit").map((c) => (c.kind === "submit" ? c.label : "")),
    "the note's buttons, through NoteActionBar"
  ).toEqual(["Sign & Advise Admission", "Sign & Save Note"]);

  // And through a helper rendered in place: the surgery slot's fields come
  // from slotFields(), in the Schedule and Reschedule forms.
  for (const action of ["scheduleSurgery", "rescheduleSurgery"]) {
    const slot = all.filter((f) => f.actions.includes(action));
    expect(slot).toHaveLength(1);
    expect(
      oneLineFields(slot[0]).map((o) => o.label),
      `the ${action} form's slot fields, through slotFields()`
    ).toEqual(expect.arrayContaining(["Input scheduledAt", "Input durationMinutes"]));
  }
});

test("NoImplicitSubmit is a disabled, hidden default submit button, with an Enter key handler on its form", () => {
  const file = path.join(REPO, "src", "components", "no-implicit-submit.tsx");
  const text = fs.readFileSync(file, "utf8");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  // The button alone stops Enter in text-type fields only; date and time
  // fields, radio buttons and checkboxes need the handler, which runs in the
  // browser (tests/enter-guard.spec.ts presses Enter in each).
  expect(sf.statements[0] && ts.isExpressionStatement(sf.statements[0]) && sf.statements[0].expression.getText(sf), "a client component").toBe(
    '"use client"'
  );
  expect(text, "a keydown listener on the button's form").toMatch(/ref\.current\?\.form[\s\S]*addEventListener\("keydown"/);
  expect(text, "removed again on unmount").toMatch(/removeEventListener\("keydown"/);
  const elements: ts.JsxSelfClosingElement[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) elements.push(n as ts.JsxSelfClosingElement);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  expect(elements.map((e) => e.tagName.getText()), "it renders one element, a button").toEqual(["button"]);
  const attrs = Object.fromEntries(
    elements[0].attributes.properties.filter(ts.isJsxAttribute).map((a) => [a.name.getText(), a.initializer ? a.initializer.getText() : "true"])
  );
  expect(attrs).toEqual({ ref: "{ref}", type: '"submit"', disabled: "true", hidden: "true", "aria-hidden": '"true"', tabIndex: "{-1}" });
  const exported = sf.statements.find(
    (s): s is ts.FunctionDeclaration => ts.isFunctionDeclaration(s) && s.name?.text === GUARD_TAG
  );
  expect(exported, `exports ${GUARD_TAG}`).toBeTruthy();
});

test("every consequential form with a one-line field opens on NoImplicitSubmit", () => {
  const { missing } = check(forms());
  expect(missing, "forms where Enter in a one-line field would press a consequential button").toEqual([]);
});

test("the guarded forms are exactly the ones listed (a new one is a deliberate decision)", () => {
  const { needsGuard } = check(forms());
  expect(needsGuard.map(key).sort(), "GUARDED, in this spec").toEqual([...GUARDED].sort());
  // 19, then 21 with the general consent (Phase 2), 23 with the procedure consent (Phase 3), 25 with the valuables (Phase 4),
  // 26 with Discontinue Medicine (Phase 5), 27 with Record Preference (Phase 7), owner 31 Oct 2026.
  // 28 with the nurse's Enter a Ward Round Note (hospital feedback round 1, 1.4), owner 13 Nov 2026.
  // 30 with Save Refraction on the Refraction Queue's form and on the eye consultation (Specialty EMR Phase 3).
  // 29 once the discharge form lost its one-line field (Step 3: the type comes from the signed summary), then 50 with the
  // 21 forms of hospital feedback Steps 2 to 5 (ward stock's two Save forms share one action), then 55 with the five
  // money forms of billing payments (Take Deposit/Payment, Cancel Receipt, Refund, Give Discount, Reject Discount; 24 Nov 2026),
  // then 58 with the Medication Chart's three (two Record Dose forms and Stop Medicine; MAR, 0032, 28 Nov 2026),
  // then 61 with Maintenance's plan form and Resolve Ticket, and the department request's raise and edit form (0033, 29 Nov 2026).
  expect(GUARDED).toHaveLength(61);
  // Every consequential action is still posted by a form somewhere.
  const posted = new Set(forms().flatMap(enterActions));
  expect(Object.keys(CONSEQUENTIAL).filter((a) => !posted.has(a)), "CONSEQUENTIAL actions no form posts").toEqual([]);
});

test("a NoImplicitSubmit is always its form's first submit control", () => {
  expect(check(forms()).misplaced, "a guard after a submit button guards nothing").toEqual([]);
});

test("every other server-action form with a one-line field is classified", () => {
  const { unclassified } = check(forms());
  expect(
    unclassified,
    "add the action to CONSEQUENTIAL (and guard its form with NoImplicitSubmit) or to ENTER_SUBMITS"
  ).toEqual([]);
  // No stale entry: each action in ENTER_SUBMITS is still posted from a form with a one-line field.
  const posting = new Set(forms().filter((f) => !f.get && oneLineFields(f).length > 0).flatMap(enterActions));
  expect(ENTER_SUBMITS.filter((a) => !posting.has(a)), "ENTER_SUBMITS actions no such form posts").toEqual([]);
  expect(ENTER_SUBMITS.filter(consequential), "an action in both lists").toEqual([]);
});

/* ── Self-test ───────────────────────────────────────────────────────────── */

const SAMPLE_DIR = path.join(REPO, "src", "app", "__enter-guard-sample__");

/** Small forms, each in its own file, with the verdict the rule must reach. */
const SAMPLES: Record<string, { tsx: string; verdict: "guarded" | "missing" | "not applicable" | "unclassified" }> = {
  // The defect: a partial amount, and Enter approves the whole estimate. The field is in a local component.
  unguarded: {
    verdict: "missing",
    tsx: `
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      function Amount() {
        return <Input name="approvedAmount" type="number" />;
      }
      export function Decide() {
        return (
          <form action={decidePreauth}>
            <Amount />
            <SubmitButton name="decision" value="approved">Approve in Full</SubmitButton>
            <SubmitButton name="decision" value="partially_approved">Approve Partially</SubmitButton>
          </form>
        );
      }`,
  },
  guarded: {
    verdict: "guarded",
    tsx: `
      import { NoImplicitSubmit } from "@/components/no-implicit-submit";
      import { SubmissionToken } from "@/components/submission-token";
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Decide() {
        return (
          <form action={decidePreauth}>
            <SubmissionToken />
            <NoImplicitSubmit />
            <Input name="approvedAmount" type="number" />
            <SubmitButton name="decision" value="approved">Approve in Full</SubmitButton>
          </form>
        );
      }`,
  },
  // A guard after the button guards nothing; the note box is imported from another file and wrapped in Field.
  "guard-too-late": {
    verdict: "missing",
    tsx: `
      import { NoImplicitSubmit } from "@/components/no-implicit-submit";
      import { SubmitButton } from "@/components/ui/submit-button";
      import { NoteBox } from "./note-box";
      export function Close() {
        return (
          <form action={closeVisit}>
            <NoteBox />
            <SubmitButton>Close Visit</SubmitButton>
            <NoImplicitSubmit />
          </form>
        );
      }`,
  },
  // The guard passed as children to a component that renders its own button before them.
  "guard-after-component-button": {
    verdict: "missing",
    tsx: `
      import { NoImplicitSubmit } from "@/components/no-implicit-submit";
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      function Bar({ children }: { children: React.ReactNode }) {
        return <div><SubmitButton>Move Patient</SubmitButton>{children}</div>;
      }
      export function Move() {
        return (
          <form action={transferBed}>
            <Bar>
              <NoImplicitSubmit />
              <Input name="note" />
            </Bar>
          </form>
        );
      }`,
  },
  // Enter presses the first button, whose formAction is consequential, on a form whose own action is not.
  "by-form-action": {
    verdict: "missing",
    tsx: `
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Plan() {
        return (
          <form action={saveDrug}>
            <input name="attendantName" />
            <SubmitButton formAction={admitPatient} formNoValidate>Admit Now</SubmitButton>
            <SubmitButton>Save</SubmitButton>
          </form>
        );
      }`,
  },
  // No one-line field: Enter in a select, a box or a hidden field submits nothing.
  "no-one-line-field": {
    verdict: "not applicable",
    tsx: `
      import { Select, Textarea } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Reverse() {
        return (
          <form action={reverseBillLine}>
            <input type="hidden" name="lineId" value="1" />
            <Select name="reason" />
            <Textarea name="detail" />
            <SubmitButton>Reverse Charge</SubmitButton>
          </form>
        );
      }`,
  },
  "enter-submits": {
    verdict: "not applicable",
    tsx: `
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Drug() {
        return (
          <form action={saveDrug}>
            <Input name="name" />
            <SubmitButton>Save Drug</SubmitButton>
          </form>
        );
      }`,
  },
  unclassified: {
    verdict: "unclassified",
    tsx: `
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Launch() {
        return (
          <form action={writeOffBalance}>
            <Input name="amount" type={kind === "money" ? "number" : "text"} />
            <SubmitButton>Write Off</SubmitButton>
          </form>
        );
      }`,
  },
  // The field comes from a helper function called in the form (as the surgery slot's slotFields()).
  "field-in-helper": {
    verdict: "missing",
    tsx: `
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      const amount = () => <Input name="amount" type="number" />;
      export function Decide() {
        return (
          <form action={decidePreauth}>
            {amount()}
            <SubmitButton name="decision" value="approved">Approve in Full</SubmitButton>
          </form>
        );
      }`,
  },
  // A helper declared in the component renders a JSX value declared beside it, inside a Field;
  // a helper that calls itself is read once (the recursion guard).
  "field-in-nested-helpers": {
    verdict: "missing",
    tsx: `
      import { Field, Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      export function Reschedule({ at }: { at: string }) {
        const start = <Input type="datetime-local" name="scheduledAt" defaultValue={at} />;
        const slotFields = (d: { at: string }) => <Field label="Start">{d.at ? start : null}</Field>;
        const forever = (): React.ReactNode => forever();
        return (
          <form action={rescheduleSurgery}>
            {slotFields({ at })}
            {forever()}
            <SubmitButton>Reschedule Surgery</SubmitButton>
          </form>
        );
      }`,
  },
  // A row helper handed to .map.
  "rows-by-map": {
    verdict: "missing",
    tsx: `
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      function row(id: string) {
        return <Input key={id} name="qty" type="number" />;
      }
      export function Issue({ ids }: { ids: string[] }) {
        return (
          <form action={issueIndent}>
            {ids.map(row)}
            <SubmitButton>Issue</SubmitButton>
          </form>
        );
      }`,
  },
  // A button declared above the guard but rendered after it comes after it.
  "guard-before-declared-button": {
    verdict: "guarded",
    tsx: `
      import { NoImplicitSubmit } from "@/components/no-implicit-submit";
      import { Input } from "@/components/ui/field";
      import { SubmitButton } from "@/components/ui/submit-button";
      function Actions() {
        const approve = <SubmitButton name="decision" value="approved">Approve in Full</SubmitButton>;
        return (
          <>
            <NoImplicitSubmit />
            {approve}
          </>
        );
      }
      export function Decide() {
        return (
          <form action={decidePreauth}>
            <Input name="approvedAmount" type="number" />
            <Actions />
          </form>
        );
      }`,
  },
  search: {
    verdict: "not applicable",
    tsx: `
      import { Input } from "@/components/ui/field";
      export function Search() {
        return (
          <form method="get" action="/patients">
            <Input name="q" type="search" />
            <button>Search</button>
          </form>
        );
      }`,
  },
};

const NOTE_BOX = `
  import { Field, Input } from "@/components/ui/field";
  export function NoteBox() {
    return (
      <Field label="Note">
        <Input name="note" maxLength={200} />
      </Field>
    );
  }`;

test("self-test: the rule reports a missing guard in an inline sample, and passes a guarded one", () => {
  const virtual: Record<string, string> = { [path.resolve(SAMPLE_DIR, "note-box.tsx")]: NOTE_BOX };
  for (const [name, s] of Object.entries(SAMPLES)) virtual[path.resolve(SAMPLE_DIR, `${name}.tsx`)] = s.tsx;
  const files = Object.keys(SAMPLES).map((name) => path.resolve(SAMPLE_DIR, `${name}.tsx`));
  const sample = scanFiles(new Project(REPO, virtual), files);
  expect(sample).toHaveLength(files.length);

  const verdict = check(sample);
  const named = (lines: string[]) =>
    Object.keys(SAMPLES).filter((name) => lines.some((l) => l.startsWith(`src/app/__enter-guard-sample__/${name}.tsx:`)));
  const guardedNames = verdict.needsGuard
    .filter((f) => firstSubmit(f)?.kind === "guard")
    .map((f) => path.basename(f.file, ".tsx"));
  const expected = (v: string) => Object.keys(SAMPLES).filter((name) => SAMPLES[name].verdict === v);

  expect(named(verdict.missing), "missing a guard").toEqual(expected("missing"));
  expect(guardedNames, "guarded").toEqual(expected("guarded"));
  expect(named(verdict.unclassified), "unclassified").toEqual(expected("unclassified"));
  expect(named(verdict.misplaced), "a guard that is not the first submit control").toEqual([
    "guard-too-late",
    "guard-after-component-button",
  ]);

  // The message names what Enter would press, and the field.
  const unguarded = verdict.missing.find((l) => l.includes("/unguarded.tsx:"))!;
  expect(unguarded).toContain('Enter presses "Approve in Full"');
  expect(unguarded).toContain("one-line fields: Input approvedAmount");
  const byFormAction = verdict.missing.find((l) => l.includes("/by-form-action.tsx:"))!;
  expect(byFormAction).toContain("admitPatient");
  // The note box was found through the import and through Field.
  expect(verdict.missing.find((l) => l.includes("/guard-too-late.tsx:"))).toContain("one-line fields: Input note");
  // Fields rendered by helpers are found where they are rendered.
  expect(verdict.missing.find((l) => l.includes("/field-in-helper.tsx:"))).toContain("one-line fields: Input amount");
  expect(verdict.missing.find((l) => l.includes("/field-in-nested-helpers.tsx:"))).toContain("one-line fields: Input scheduledAt");
  expect(verdict.missing.find((l) => l.includes("/rows-by-map.tsx:"))).toContain("one-line fields: Input qty");

  // The same samples, with the guard added first, all pass.
  const fixed: Record<string, string> = { ...virtual };
  for (const name of [...expected("missing")]) {
    const file = path.resolve(SAMPLE_DIR, `${name}.tsx`);
    fixed[file] = `import { NoImplicitSubmit } from "@/components/no-implicit-submit";\n${SAMPLES[name].tsx
      .replace(/import \{ NoImplicitSubmit \} from "@\/components\/no-implicit-submit";/, "")
      .replace(/<NoImplicitSubmit \/>/g, "")
      .replace(/(<form [^>]*>)/, "$1<NoImplicitSubmit />")}`;
  }
  const again = check(scanFiles(new Project(REPO, fixed), files));
  expect(again.missing, "with the guard first").toEqual([]);
  expect(again.misplaced).toEqual([]);
});
