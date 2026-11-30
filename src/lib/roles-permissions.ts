import { MODULE_NAV, NAV_BY_ROLE, SELF_SERVICE_NAV } from "@/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, type ActionName } from "@/lib/action-roles";

/**
 * Roles & Permissions (0033, owner 29 Nov 2026): every role's screens and
 * actions in one read-only matrix, built from the same configuration the
 * server enforces (NAV_BY_ROLE, MODULE_NAV and SELF_SERVICE_NAV in
 * @/lib/access; ACTION_ROLES and ADMIN_REFUSED in @/lib/action-roles). The
 * owner decided it is read-only: the clinical safety rules stay fixed in
 * code, and nothing on the screen changes who may do what. Module grants are
 * changed on Module Access.
 *
 * Pure, with no server imports, so the matrix is unit-tested without a
 * database (tests/roles-permissions-rules.spec.ts). The module refusal
 * (payroll is never a clinical role's) is passed in by the page from
 * @/lib/modules, which reads the database for its other helpers.
 */

/** Every role, in the menus' order: the matrix's columns. */
export const MATRIX_ROLES: readonly string[] = Object.keys(NAV_BY_ROLE);

/* ── Screens ─────────────────────────────────────────────────────────────── */

/**
 * A screen's cell for a role:
 *  yes    the screen is in the role's menu (or every login's, self-service);
 *  grant  a login of this role has it only while granted the screen's module;
 *  no     never.
 */
export type ScreenCell = "yes" | "grant" | "no";

/**
 * Where a screen comes from: a role's own menu, an administration module
 * (the administrator and logins granted it), or self-service (every login).
 */
export type ScreenKind = "role" | "module" | "self";

export type ScreenRow = {
  href: string;
  label: string;
  kind: ScreenKind;
  /** The module whose grant opens the screen (kind "module"). */
  module: string | null;
  cells: Record<string, ScreenCell>;
};

/** The module whose screens hold this menu entry, or null. */
function moduleOfHref(href: string): string | null {
  for (const [m, items] of Object.entries(MODULE_NAV)) if (items.some((i) => i.href === href)) return m;
  return null;
}

/**
 * Every screen in any menu, once: first the role screens (every NAV_BY_ROLE
 * entry, in the order the menus first list them), then the module screens,
 * then the self-service screens. `grantRefusal` says why a module may not be
 * granted to a role (grantRefusal in @/lib/modules); without it every
 * non-administrator role may be granted every module.
 */
export function screenMatrix(grantRefusal: (role: string, module: string) => string | null = () => null): ScreenRow[] {
  const roleRows = new Map<string, ScreenRow>();
  const moduleRows = new Map<string, ScreenRow>();
  const empty = () => Object.fromEntries(MATRIX_ROLES.map((r) => [r, "no" as ScreenCell]));

  for (const role of MATRIX_ROLES) {
    for (const item of NAV_BY_ROLE[role] ?? []) {
      const module = moduleOfHref(item.href);
      const rows = module ? moduleRows : roleRows;
      let row = rows.get(item.href);
      if (!row) {
        row = { href: item.href, label: item.label, kind: module ? "module" : "role", module, cells: empty() };
        rows.set(item.href, row);
      }
      row.cells[role] = "yes";
    }
  }
  // A module's screens (whether or not a menu lists them): the administrator
  // has every module; any other role while granted it, unless never grantable.
  for (const [module, items] of Object.entries(MODULE_NAV)) {
    for (const item of items) {
      let row = moduleRows.get(item.href);
      if (!row) {
        row = { href: item.href, label: item.label, kind: "module", module, cells: empty() };
        moduleRows.set(item.href, row);
      }
      for (const role of MATRIX_ROLES) {
        if (role === "admin") row.cells[role] = "yes";
        else if (row.cells[role] !== "yes") row.cells[role] = grantRefusal(role, module) ? "no" : "grant";
      }
    }
  }
  const selfRows: ScreenRow[] = SELF_SERVICE_NAV.map((item) => ({
    href: item.href,
    label: item.label,
    kind: "self",
    module: null,
    cells: Object.fromEntries(MATRIX_ROLES.map((r) => [r, "yes" as ScreenCell])),
  }));
  return [...roleRows.values(), ...moduleRows.values(), ...selfRows];
}

/* ── Actions ─────────────────────────────────────────────────────────────── */

/**
 * An action's cell for a role:
 *  yes      the role check lets the role through;
 *  rule     the role check lets every login through, and the action's own
 *           rule decides (a module grant, the login's staff record, its
 *           reporting line, the department it heads);
 *  refused  the administrator is refused it for clinical or billing safety
 *           (ADMIN_REFUSED), though the role check would otherwise pass it;
 *  no       never.
 */
export type ActionCell = "yes" | "rule" | "refused" | "no";

/**
 * The actions the role check opens to only some roles but which also ask
 * hasModule: payroll, never a clinical role's (PAYROLL_LOGINS in
 * @/lib/action-roles). A role it lists has them only while granted Payroll.
 */
export const MODULE_GATED_ACTIONS: ReadonlySet<ActionName> = new Set<ActionName>([
  "saveSalaryStructure",
  "generatePayrollMonth",
  "regeneratePayrollMonth",
  "addPayrollAdjustment",
  "finalisePayrollMonth",
  "recordPayslipPrinted",
]);

/**
 * The actions, grouped as the screens use them. Every ACTION_ROLES action is
 * in exactly one group (the spec checks it, so a new action fails there until
 * it is placed); one left out still shows, under "Other".
 */
export const ACTION_GROUPS: readonly { title: string; actions: readonly ActionName[] }[] = [
  {
    title: "Registration and visits",
    actions: ["registerPatient", "updatePatient", "revealAadhaar", "bookOpdVisit", "registerCasualtyArrival", "closeVisit", "recommendFollowUp", "cancelFollowUp"],
  },
  {
    title: "Admissions and beds",
    actions: ["admitPatient", "reserveBed", "releaseBed", "markBedClean", "sendBedToMaintenance", "returnBedToService", "transferBed", "changeConsultant"],
  },
  {
    title: "Consultation, ward rounds and discharge",
    actions: [
      "openConsultation",
      "saveConsultationNote",
      "adviseAdmission",
      "addLabOrder",
      "addPrescription",
      "addNoteAddendum",
      "changeVisitSpecialty",
      "recordRefraction",
      "saveRoundNote",
      "enterRoundNote",
      "confirmRoundNote",
      "dischargePatient",
      "saveDischargeSummaryDraft",
      "signDischargeSummary",
      "addDischargeSummaryAddendum",
    ],
  },
  {
    title: "Nursing and the medication chart",
    actions: ["recordOpdVitals", "addWardVitals", "addNursingNote", "recordDose", "stopMedication"],
  },
  {
    title: "Surgery",
    actions: ["planSurgery", "sendSurgeryForReview", "recordSurgeryDecision", "resumeSurgeryReview", "scheduleSurgery", "rescheduleSurgery", "completeSurgery", "cancelSurgery"],
  },
  {
    title: "Laboratory and radiology",
    actions: [
      "collectSample",
      "enterResults",
      "releaseLabReport",
      "correctLabResult",
      "amendLabResult",
      "raiseRadiologyOrder",
      "markStudyPerformed",
      "saveRadiologyReport",
      "addRadiologyAddendum",
    ],
  },
  {
    title: "Pharmacy, medicine requests and ward stock",
    actions: [
      "dispenseLine",
      "mapPrescriptionDrug",
      "receiveBatch",
      "raiseIndent",
      "issueIndent",
      "raiseMedicineRequest",
      "markMedicineRequestReady",
      "issueMedicineRequest",
      "markMedicineRequestNotAvailable",
      "giveFromWardStock",
      "saveWardStockItem",
      "raiseTopUpIndent",
    ],
  },
  {
    title: "Consents and valuables",
    actions: [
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
      "recordReportDeliveryConsent",
      "revokeReportDeliveryConsent",
      "recordConsentPrinted",
      "applyConsentFilters",
    ],
  },
  {
    title: "Allergies and medication history",
    actions: [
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
    ],
  },
  {
    title: "Billing and payments",
    actions: [
      "postCharge",
      "postAllCharges",
      "addManualLine",
      "generateFinalBill",
      "voidBill",
      "reverseBillLine",
      "takeReceipt",
      "cancelReceipt",
      "applyDiscount",
      "applyApprovedDiscount",
      "withdrawDiscountRequest",
      "refundCredit",
      "decideDiscountRequest",
    ],
  },
  { title: "Insurance", actions: ["raisePreauth", "decidePreauth", "submitClaim", "recordClaimOutcome"] },
  { title: "Medical records", actions: ["codeEncounter"] },
  { title: "Calendar", actions: ["createCalendarEvent", "updateCalendarEvent", "cancelCalendarEvent"] },
  {
    title: "Masters and system",
    actions: [
      "saveHospitalProfile",
      "saveService",
      "saveWard",
      "saveBed",
      "saveConsultant",
      "saveSpecialty",
      "saveSpecialtyField",
      "moveSpecialtyField",
      "saveDrug",
      "savePayer",
      "saveIcdCode",
      "saveLeaveType",
      "saveUser",
      "clearSignInLock",
      "saveSecurity",
      "resetDemo",
    ],
  },
  {
    title: "Staff, departments and module access",
    actions: ["saveDepartment", "saveDepartmentHeads", "saveStaff", "setApprovalLimit", "grantModuleAccess", "revokeModuleAccess"],
  },
  {
    title: "Assets",
    actions: ["saveAsset", "changeAssetCondition", "disposeAsset", "requestAssetTransfer", "decideAssetTransfer", "receiveAssetTransfer"],
  },
  {
    title: "Leave and staff requests",
    actions: ["applyLeave", "decideLeave", "cancelLeave", "setLeaveBalance", "raiseRequest", "resubmitRequest", "withdrawRequest", "decideRequest"],
  },
  {
    title: "Maintenance and department requests",
    actions: [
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
    ],
  },
  { title: "Payroll", actions: [...MODULE_GATED_ACTIONS] },
  {
    title: "AI assistants (drafts only)",
    actions: [
      "aiDraftDischargeSummary",
      "aiSuggestIcdCodes",
      "aiTidyNote",
      "aiSuggestTriage",
      "aiExplainInteractions",
      "aiExplainLabReport",
      "aiReviewClaimPack",
      "recordAiOutcome",
      "saveAiSettings",
    ],
  },
];

/** Words written in capitals in an action's name on screen. */
const ACRONYMS: Record<string, string> = { opd: "OPD", icd: "ICD", hod: "HOD" };

/** Names that read better written out than derived from the code name. */
const ACTION_LABEL_OVERRIDES: Partial<Record<ActionName, string>> = {
  revealAadhaar: "Reveal a patient's full Aadhaar number",
  reconsentGeneral: "Renew a general consent",
  codeEncounter: "Code an encounter (ICD)",
  raisePreauth: "Raise a pre-authorisation",
  decidePreauth: "Record a pre-authorisation decision",
  resetDemo: "Reset the demo data",
  saveDepartmentHeads: "Name a department's head and deputy",
  postAllCharges: "Post all charges",
  aiDraftDischargeSummary: "Ask AI for a discharge summary draft",
  aiSuggestIcdCodes: "Ask AI for ICD-10 code suggestions",
  aiTidyNote: "Ask AI to tidy a clinical note",
  aiSuggestTriage: "Ask AI for a triage suggestion",
  aiExplainInteractions: "Ask AI to explain allergy warnings",
  aiExplainLabReport: "Ask AI to explain a lab report for the patient",
  aiReviewClaimPack: "Ask AI to review a claim pack",
  recordAiOutcome: "Accept or reject an AI suggestion",
  saveAiSettings: "Allow or stop online AI with patient data",
};

/**
 * An action's name on screen: the override where there is one, else the code
 * name in words ("saveDepartment" is "Save department", "bookOpdVisit" is
 * "Book OPD visit").
 */
export function actionLabel(action: ActionName): string {
  const own = ACTION_LABEL_OVERRIDES[action];
  if (own) return own;
  const words = action
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(" ")
    .map((w) => ACRONYMS[w.toLowerCase()] ?? w.toLowerCase());
  const [head, ...rest] = words;
  return [head.charAt(0).toUpperCase() + head.slice(1), ...rest].join(" ");
}

/** Does the role check let every role through (the action's own rule decides)? */
export function isAnyLogin(action: ActionName): boolean {
  const roles = ACTION_ROLES[action] as readonly string[];
  return MATRIX_ROLES.every((r) => roles.includes(r));
}

export type ActionRow = {
  action: ActionName;
  label: string;
  /** Every login passes the role check; a module grant or the action's own rule decides. */
  anyLogin: boolean;
  /** The administrator is refused it (clinical or billing safety, ADMIN_REFUSED). */
  adminRefused: boolean;
  /** Only while the login holds the module (payroll). */
  moduleGated: boolean;
  cells: Record<string, ActionCell>;
};

/** One action's row: each role's cell, from ACTION_ROLES and ADMIN_REFUSED. */
export function actionRow(action: ActionName): ActionRow {
  const roles = ACTION_ROLES[action] as readonly string[];
  const anyLogin = isAnyLogin(action);
  const adminRefused = ADMIN_REFUSED.has(action);
  const moduleGated = MODULE_GATED_ACTIONS.has(action);
  const cells: Record<string, ActionCell> = {};
  for (const role of MATRIX_ROLES) {
    if (role === "admin") cells[role] = adminRefused ? "refused" : anyLogin ? "rule" : "yes";
    else if (!roles.includes(role)) cells[role] = "no";
    else cells[role] = anyLogin || moduleGated ? "rule" : "yes";
  }
  return { action, label: actionLabel(action), anyLogin, adminRefused, moduleGated, cells };
}

/** Every action, by group, in the groups' order; any action no group lists comes last, under "Other". */
export function actionMatrix(): { title: string; rows: ActionRow[] }[] {
  const placed = new Set(ACTION_GROUPS.flatMap((g) => g.actions));
  const other = (Object.keys(ACTION_ROLES) as ActionName[]).filter((a) => !placed.has(a));
  const groups = ACTION_GROUPS.map((g) => ({ title: g.title, rows: g.actions.map(actionRow) }));
  return other.length ? [...groups, { title: "Other", rows: other.map(actionRow) }] : groups;
}
