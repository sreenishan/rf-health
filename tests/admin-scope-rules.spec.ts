import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, AI_ASSIST_ACTIONS, BILL_CORRECTIONS, CLINICAL_ACTIONS, MONEY_ACTIONS, canAct, type ActionName } from "../src/lib/action-roles";

/**
 * The administrator's scope as pure rules (no page, no server, no database).
 *
 * D-09, option B (owner decision of 19 and 21 Oct 2026, P0-15): clinical
 * records are authored by clinical roles only. The administrator is refused
 * the 34 clinical actions of the decision's table (decisions-p0.md, D-15),
 * the surgery fitness decision and visit closures (already refused by their
 * own rules), and the bill void and line reversal (the owner's answer to the
 * financial sub-question). It keeps every screen it opened before but the two
 * that only run an action it is refused, and every other action.
 *
 * Billing payments (owner decisions, 24 Nov 2026): the administrator is
 * refused every money action too (taking a deposit or payment, cancelling a
 * receipt, giving, applying or withdrawing a discount, refunding), as with
 * void and reversal, and decides a discount above the approval limit
 * (decideDiscountRequest, the administrator's own; it never applies one).
 */

const ROLES = Object.keys(NAV_BY_ROLE) as Role[];
const APP = path.resolve(__dirname, "..", "src", "app");

/** The decision's table of clinical actions an administrator could perform (34). */
const DECISION_TABLE: ActionName[] = [
  "openConsultation",
  "saveConsultationNote",
  "adviseAdmission",
  "addLabOrder",
  "addPrescription",
  "saveRoundNote",
  "dischargePatient",
  "addNoteAddendum",
  "recommendFollowUp",
  "cancelFollowUp",
  "changeConsultant",
  "planSurgery",
  "sendSurgeryForReview",
  "resumeSurgeryReview",
  "scheduleSurgery",
  "rescheduleSurgery",
  "completeSurgery",
  "cancelSurgery",
  "collectSample",
  "enterResults",
  "releaseLabReport",
  "correctLabResult",
  "amendLabResult",
  "raiseRadiologyOrder",
  "markStudyPerformed",
  "saveRadiologyReport",
  "addRadiologyAddendum",
  "dispenseLine",
  "mapPrescriptionDrug",
  "recordOpdVitals",
  "addWardVitals",
  "addNursingNote",
  "registerCasualtyArrival",
  "codeEncounter",
];

/** The operational and financial actions the administrator keeps (owner: B, not C). */
const KEPT: ActionName[] = [
  "admitPatient",
  "reserveBed",
  "releaseBed",
  "markBedClean",
  "sendBedToMaintenance",
  "returnBedToService",
  "transferBed",
  "postCharge",
  "postAllCharges",
  "addManualLine",
  "generateFinalBill",
  "raisePreauth",
  "decidePreauth",
  "submitClaim",
  "recordClaimOutcome",
  "registerPatient",
  "bookOpdVisit",
  "updatePatient",
  // The appointment actions were retired with patient appointments (feedback Step 2, 17 Nov 2026).
  "receiveBatch",
  "raiseIndent",
  "issueIndent",
  // Ward stock (feedback Step 4, 18 Nov 2026): Pharmacy and the administrator set each ward's stock list and minimums; a top-up is an ordinary indent.
  "saveWardStockItem",
  "raiseTopUpIndent",
  // The Calendar (feedback Step 2, 17 Nov 2026): a doctor manages their own events, the administrator everyone's (not clinical).
  "createCalendarEvent",
  "updateCalendarEvent",
  "cancelCalendarEvent",
  // Consents (OD-13, OD-14, owner 31 Oct 2026): the administrator prints a consent form, so its print is logged.
  "recordConsentPrinted",
  // The consents dashboard's filters (B6, sent by POST so a typed UHID stays out of the address): read-only; the administrator filters too.
  "applyConsentFilters",
];

/**
 * Consents (owner decisions OD-2 and OD-2b, 31 Oct 2026, "approve all
 * recommendations"): a general consent is created, recorded, revoked and
 * renewed by the front desk, doctors and nurses only; a procedure consent
 * (Phase 3, B5) is written, signed and revoked by a doctor and recorded by a
 * doctor or a nurse. The administrator reads and prints both. Added to the
 * clinical actions it is refused. Since Phase 4 (B5), the valuables
 * declaration too: recorded and returned by the front desk and nurses, voided
 * by a nurse; the administrator reads and prints it.
 */
const CONSENT_ACTIONS: ActionName[] = [
  "createGeneralConsent",
  "recordGeneralConsentDecision",
  "revokeGeneralConsent",
  "reconsentGeneral",
  "createProcedureConsent",
  "signProcedureConsent",
  "recordProcedureConsentDecision",
  "revokeProcedureConsent",
  "recordValuables",
  "returnValuablesItem",
  "voidValuables",
  // Phase 5 (B5): the allergy list and the medication history, recorded by the front desk, doctors and nurses, verified by a doctor.
  "addAllergy",
  "updateAllergy",
  "verifyAllergy",
  "refuteAllergy",
  "markAllergyEnteredInError",
  "addMedicationHistory",
  "updateMedicationHistory",
  "discontinueMedication",
  "verifyMedication",
  "markMedicationEnteredInError",
  // Phase 7 (B5, OD-6): the report delivery consent, recorded and revoked by the front desk and doctors.
  "recordReportDeliveryConsent",
  "revokeReportDeliveryConsent",
];

/**
 * Ward round notes (hospital feedback round 1, 1.4, owner 13 Nov 2026): a
 * nurse enters one on a doctor's behalf, and any doctor confirms it. Clinical
 * records, so the administrator is refused both.
 */
const WARD_ROUND_ACTIONS: ActionName[] = ["enterRoundNote", "confirmRoundNote"];
/** Specialty EMR (owner approved): a visit's specialty changed before its first note. */
const SPECIALTY_EMR_ACTIONS: ActionName[] = ["changeVisitSpecialty", "recordRefraction"];
/** Discharge summaries (feedback Step 3, 17 Nov 2026): drafted, signed and corrected by a doctor; the administrator is refused all three. */
const DISCHARGE_SUMMARY_ACTIONS: ActionName[] = ["saveDischargeSummaryDraft", "signDischargeSummary", "addDischargeSummaryAddendum"];
/** Medicine requests and ward stock given to a patient (feedback Step 4, 18 Nov 2026): clinical, so refused to the administrator. */
const MEDICINE_REQUEST_ACTIONS: ActionName[] = [
  "raiseMedicineRequest",
  "markMedicineRequestReady",
  "issueMedicineRequest",
  "markMedicineRequestNotAvailable",
  "giveFromWardStock",
];
/**
 * The medication administration record (MAR, owner decisions 28 Nov 2026, migration 0032): nurses and
 * doctors record doses, only a doctor stops a medicine early. Clinical, so refused to the administrator.
 */
const MAR_ACTIONS: ActionName[] = ["recordDose", "stopMedication"];
/**
 * The administration modules (feedback Step 5, 18 Nov 2026): a module is not a role, so these actions let
 * every login (or, for Payroll, every non-clinical role) through the role check, the administrator included,
 * and then ask hasModule. Payroll never lists a clinical role.
 */
const MODULE_ACTIONS: ActionName[] = [
  "saveAsset",
  "changeAssetCondition",
  "disposeAsset",
  "requestAssetTransfer",
  "decideAssetTransfer",
  "receiveAssetTransfer",
  "applyLeave",
  "decideLeave",
  "cancelLeave",
  "setLeaveBalance",
  "raiseRequest",
  "resubmitRequest",
  "withdrawRequest",
  "decideRequest",
  // 0033 (owner, 29 Nov 2026): fault reports, the maintenance team's actions and department requests. Each then asks
  // its own rule on the server (a staff record of the department, hasModule("maintenance"), the department's head or
  // deputy, the login the request waits on).
  "reportFault",
  "saveMaintenancePlan",
  "raisePlannedJob",
  "updateMaintenanceTicket",
  "resolveMaintenanceTicket",
  "raiseDepartmentRequest",
  "resubmitDepartmentRequest",
  "withdrawDepartmentRequest",
  "checkDepartmentRequest",
  "decideDepartmentRequest",
];
/** Billing payments (24 Nov 2026): who takes and corrects money; the administrator is refused all six. */
const MONEY: [ActionName, string[]][] = [
  ["takeReceipt", ["billing", "front_desk"]],
  ["cancelReceipt", ["billing"]],
  ["applyDiscount", ["billing"]],
  ["applyApprovedDiscount", ["billing"]],
  ["withdrawDiscountRequest", ["billing"]],
  ["refundCredit", ["billing"]],
];
const PAYROLL_ACTIONS: ActionName[] = [
  "saveSalaryStructure",
  "generatePayrollMonth",
  "regeneratePayrollMonth",
  "addPayrollAdjustment",
  "finalisePayrollMonth",
  "recordPayslipPrinted",
];

test("D-09: the administrator is refused exactly the clinical actions, the two bill corrections and the money actions", () => {
  expect(DECISION_TABLE).toHaveLength(34);
  expect(
    [...CLINICAL_ACTIONS].sort(),
    "the decision's 34, the fitness decision and visit closure, the consent actions (OD-2b), the ward round actions (1.4), the Specialty EMR's, the discharge summary's (Step 3), the medicine requests' (Step 4) and the medication chart's (MAR, 0032)"
  ).toEqual(
    [
      ...DECISION_TABLE,
      "recordSurgeryDecision",
      "closeVisit",
      ...CONSENT_ACTIONS,
      ...WARD_ROUND_ACTIONS,
      ...SPECIALTY_EMR_ACTIONS,
      ...DISCHARGE_SUMMARY_ACTIONS,
      ...MEDICINE_REQUEST_ACTIONS,
      ...MAR_ACTIONS,
    ].sort()
  );
  expect([...BILL_CORRECTIONS].sort()).toEqual(["reverseBillLine", "voidBill"]);
  expect([...MONEY_ACTIONS].sort()).toEqual(MONEY.map(([a]) => a).sort());
  for (const [a, roles] of MONEY) expect([...ACTION_ROLES[a]].sort(), a).toEqual([...roles].sort());
  expect(ACTION_ROLES.decideDiscountRequest, "the administrator decides an over-limit discount, alone").toEqual(["admin"]);
  // AI assistants lane: every assistant that reads patient data, and the outcome log, are refused too.
  expect([...AI_ASSIST_ACTIONS].sort()).toEqual(
    ["aiDraftDischargeSummary", "aiExplainInteractions", "aiExplainLabReport", "aiReviewClaimPack", "aiSuggestIcdCodes", "aiSuggestTriage", "aiTidyNote", "recordAiOutcome"]
  );
  expect([...ADMIN_REFUSED].sort()).toEqual([...CLINICAL_ACTIONS, ...BILL_CORRECTIONS, ...MONEY_ACTIONS, ...AI_ASSIST_ACTIONS].sort());
  expect(ADMIN_REFUSED.size).toBe(
    38 +
      AI_ASSIST_ACTIONS.length +
      MONEY.length +
      CONSENT_ACTIONS.length +
      WARD_ROUND_ACTIONS.length +
      SPECIALTY_EMR_ACTIONS.length +
      DISCHARGE_SUMMARY_ACTIONS.length +
      MEDICINE_REQUEST_ACTIONS.length +
      MAR_ACTIONS.length
  );
  for (const a of DISCHARGE_SUMMARY_ACTIONS) expect(ACTION_ROLES[a], a).toEqual(["doctor"]);
  expect(ACTION_ROLES.changeVisitSpecialty).toEqual(["doctor"]);
  expect(ACTION_ROLES.recordRefraction).toEqual(["refractionist", "doctor"]);
  expect(ACTION_ROLES.enterRoundNote).toEqual(["nurse"]);
  expect(ACTION_ROLES.confirmRoundNote).toEqual(["doctor"]);
  // MAR (0032): nurses and doctors record a dose; only a doctor stops a medicine.
  expect([...ACTION_ROLES.recordDose].sort()).toEqual(["doctor", "nurse"]);
  expect(ACTION_ROLES.stopMedication).toEqual(["doctor"]);

  const all = Object.keys(ACTION_ROLES) as ActionName[];
  const adminOnly = all.filter((a) => (ACTION_ROLES[a] as readonly string[]).includes("admin"));
  // The administrator's own: the masters, users, security and Reset Demo (15), and since Step 5 the departments,
  // staff, module access, leave types and approval limits (6), and since billing payments the decision on an
  // over-limit discount (1), and since Aadhaar the reveal of a patient's full Aadhaar number (1), and since 0033 naming
  // a department's head and deputy (1), and since the AI assistants lane the online-AI consent (1); plus the module
  // actions, which name every login.
  const ownOnly = adminOnly.filter((a) => ACTION_ROLES[a].length === 1);
  expect(ownOnly, "the masters, users, security, Reset Demo, the Step 5 administration, the discount decision, the Aadhaar reveal, the department heads and the AI settings").toHaveLength(25);
  for (const a of ["saveDepartment", "saveDepartmentHeads", "saveStaff", "grantModuleAccess", "revokeModuleAccess", "saveLeaveType", "setApprovalLimit", "decideDiscountRequest", "revealAadhaar", "saveAiSettings"] as ActionName[])
    expect(ownOnly, a).toContain(a);
  expect(adminOnly.filter((a) => ACTION_ROLES[a].length > 1).sort()).toEqual([...MODULE_ACTIONS, ...PAYROLL_ACTIONS].sort());
  for (const a of MODULE_ACTIONS) expect([...ACTION_ROLES[a]].sort(), a).toEqual([...ROLES].sort());
  // Staff (owner decision, 30 Nov 2026) is not a clinical role, so it may be granted Payroll (an accounts head, say):
  // its payroll actions pass the role check and hasModule decides, as for the other non-clinical roles.
  for (const a of PAYROLL_ACTIONS) expect([...ACTION_ROLES[a]].sort(), a).toEqual(["admin", "billing", "front_desk", "insurance", "mrd", "staff"]);
  // Every action is refused, kept, or the administrator's own (or a module's).
  expect([...ADMIN_REFUSED, ...KEPT, ...adminOnly].sort()).toEqual([...all].sort());
  for (const a of all) expect(canAct("admin", a), a).toBe(!ADMIN_REFUSED.has(a));
  for (const a of KEPT) expect(canAct("admin", a), a).toBe(true);
  for (const a of adminOnly) expect(canAct("admin", a), a).toBe(true);
});

test("D-09: the roles that run a refused action still may; no other role gains or loses one", () => {
  for (const a of ADMIN_REFUSED) {
    for (const role of ROLES.filter((r) => r !== "admin")) {
      expect(canAct(role, a), `${role} ${a}`).toBe((ACTION_ROLES[a] as readonly string[]).includes(role));
    }
  }
  expect(canAct(null, "addPrescription")).toBe(false);
  expect(canAct(undefined, "voidBill")).toBe(false);
});

/** Every screen of the application: each page.tsx under src/app, outside the printed documents. */
function screens(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name === "page.tsx") {
        const route = "/" + path.relative(APP, dir).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s)).join("/");
        if (!route.startsWith("/print/")) out.push(route.replace(/\[[^\]]+\]/g, "1"));
      }
    }
  };
  walk(APP);
  return out.sort();
}

test("D-09: the administrator opens every screen but Plan Surgery and the casualty intake, which only run actions it is refused", () => {
  // And, since the consents (OD-2b, 31 Oct 2026), New General Consent and New Procedure Consent; since Phase 4 (B5), Record Valuables;
  // since Phase 5 (B5), Add Allergy and Add Medication; since Phase 7 (B5, OD-6), Record Report Delivery Preference.
  const closed = [
    "/emergency/new",
    "/patients/1/consents/general/new",
    "/patients/1/consents/procedure/new",
    "/patients/1/allergies/new",
    "/patients/1/medications/new",
    "/patients/1/report-delivery/new",
    "/patients/1/valuables/new",
    "/surgeries/new",
  ];
  const all = screens();
  expect(all.length).toBeGreaterThan(50);
  for (const s of closed) expect(all, s).toContain(s);
  for (const s of all) expect(canAccess("admin", s), s).toBe(!closed.includes(s));
  // The roles that work there still open them.
  expect(canAccess("doctor", "/surgeries/new")).toBe(true);
  expect(canAccess("front_desk", "/emergency/new")).toBe(true);
  expect(canAccess("nurse", "/emergency/new")).toBe(true);
  // The administrator's own menu is unchanged and opens.
  for (const item of NAV_BY_ROLE.admin) expect(canAccess("admin", item.href), item.href).toBe(true);
});
