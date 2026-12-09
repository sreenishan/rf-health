import type { Role } from "@/lib/access";

/**
 * Who may run each server action, copied from the `authorize([...])` call at
 * the top of that action in `src/app/actions/*.ts`. The action is the source
 * of truth; this map lets a page show a button or form only to the roles the
 * action will accept, so nobody is offered something that ends in "Your role
 * does not allow that action". Keep the two in step when either changes.
 *
 * The administrator passes every `authorize()` call except the actions in
 * ADMIN_REFUSED below, and `canAct` says the same.
 * Pure data with no server imports, so client components can use it too.
 */
/** Every role: the role check of an action gated by an administration module instead (step 5). */
const ANY_LOGIN = ["admin", "front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "refractionist", "staff"] as const;
/** Every role that may hold Payroll (step 5f): never a clinical role (CLINICAL_ROLES in @/lib/modules). */
const PAYROLL_LOGINS = ["admin", "front_desk", "billing", "insurance", "mrd", "staff"] as const;

export const ACTION_ROLES = {
  // admission.ts
  admitPatient: ["front_desk"],
  // beds.ts
  reserveBed: ["front_desk", "nurse"],
  releaseBed: ["front_desk", "nurse"],
  markBedClean: ["front_desk", "nurse"],
  sendBedToMaintenance: ["front_desk", "nurse"],
  returnBedToService: ["front_desk", "nurse"],
  // billing.ts
  postCharge: ["billing"],
  postAllCharges: ["billing"],
  addManualLine: ["billing"],
  generateFinalBill: ["billing"],
  voidBill: ["billing"],
  reverseBillLine: ["billing"],
  // payments.ts (billing payments, owner decisions 24 Nov 2026): billing and
  // the front desk take deposits and payments; cancelling a receipt,
  // discounts and refunds are billing's only. The administrator is refused
  // all of them (MONEY_ACTIONS, ADMIN_REFUSED) and decides a discount above
  // the approval limit instead (approves, never applies).
  takeReceipt: ["billing", "front_desk"],
  cancelReceipt: ["billing"],
  applyDiscount: ["billing"],
  applyApprovedDiscount: ["billing"],
  withdrawDiscountRequest: ["billing"],
  refundCredit: ["billing"],
  decideDiscountRequest: ["admin"],
  // consents.ts (OD-2, B5): the front desk, doctors and nurses create, record
  // and revoke a general consent; the administrator is refused (clinical,
  // CLINICAL_ACTIONS; OD-2b). A print is logged for every role that prints a
  // consent form (CONSENT_PRINT_ROLES in @/lib/access, the administrator too).
  createGeneralConsent: ["front_desk", "doctor", "nurse"],
  recordGeneralConsentDecision: ["front_desk", "doctor", "nurse"],
  revokeGeneralConsent: ["front_desk", "doctor", "nurse"],
  reconsentGeneral: ["front_desk", "doctor", "nurse"],
  recordConsentPrinted: ["front_desk", "doctor", "nurse", "mrd"],
  // consents.ts, procedure consent (B5, OD-11): a doctor writes, signs and
  // revokes it; a doctor or a nurse records the patient's signature and the
  // witness once the doctor has signed. The administrator is refused all four.
  createProcedureConsent: ["doctor"],
  signProcedureConsent: ["doctor"],
  recordProcedureConsentDecision: ["doctor", "nurse"],
  revokeProcedureConsent: ["doctor"],
  // consents.ts, valuables declaration (B5, Phase 4): the front desk and nurses
  // record a declaration and return an item in custody; only a nurse voids one.
  // A doctor views only; the administrator is refused all three.
  recordValuables: ["front_desk", "nurse"],
  returnValuablesItem: ["front_desk", "nurse"],
  voidValuables: ["nurse"],
  // consents.ts, report delivery consent (B5, OD-6, Phase 7): the front desk
  // and doctors record and revoke the patient's choice; nurses, medical
  // records and the administrator read it. The administrator is refused both.
  recordReportDeliveryConsent: ["front_desk", "doctor"],
  revokeReportDeliveryConsent: ["front_desk", "doctor"],
  // consents.ts, the consents dashboard's filters (B6): sent by POST so a typed
  // UHID never reaches the address; read-only. The roles of the dashboard
  // (CONSENTS_DASHBOARD_ROLES; the administrator passes too).
  applyConsentFilters: ["front_desk", "nurse", "mrd"],
  // patient-history.ts, allergy list and medication history (B5, OD-9, OD-16):
  // the front desk, doctors and nurses add and correct a row and mark one
  // entered in error; only a doctor verifies or refutes one. Pharmacy, medical
  // records and the administrator read only; the administrator is refused all.
  addAllergy: ["front_desk", "doctor", "nurse"],
  updateAllergy: ["front_desk", "doctor", "nurse"],
  verifyAllergy: ["doctor"],
  refuteAllergy: ["doctor"],
  markAllergyEnteredInError: ["front_desk", "doctor", "nurse"],
  addMedicationHistory: ["front_desk", "doctor", "nurse"],
  updateMedicationHistory: ["front_desk", "doctor", "nurse"],
  discontinueMedication: ["front_desk", "doctor", "nurse"],
  verifyMedication: ["doctor"],
  markMedicationEnteredInError: ["front_desk", "doctor", "nurse"],
  // clinical.ts
  openConsultation: ["doctor"],
  saveConsultationNote: ["doctor"],
  adviseAdmission: ["doctor"],
  addLabOrder: ["doctor"],
  addPrescription: ["doctor"],
  saveRoundNote: ["doctor"],
  // Hospital feedback round 1 (1.4): a nurse enters a ward round note on a
  // doctor's behalf (unsigned), and any doctor confirms it (signs it).
  enterRoundNote: ["nurse"],
  confirmRoundNote: ["doctor"],
  dischargePatient: ["doctor"],
  addNoteAddendum: ["doctor"],
  // discharge-summary.ts (hospital feedback step 3, 17 Nov 2026): a doctor
  // drafts, signs and corrects (by addendum) a stay's discharge summary;
  // medical records and the administrator read and print it only.
  saveDischargeSummaryDraft: ["doctor"],
  signDischargeSummary: ["doctor"],
  addDischargeSummaryAddendum: ["doctor"],
  // Specialty EMR Phase 2: before a visit's first note, a doctor files it under
  // another of its consultant's specialties (audited; refused once a note exists).
  changeVisitSpecialty: ["doctor"],
  // refraction.ts (Specialty EMR Phase 3): the refraction on an eye clinic
  // visit, by the refractionist or the doctor; the administrator is refused.
  recordRefraction: ["refractionist", "doctor"],
  // diagnostics.ts
  collectSample: ["lab"],
  enterResults: ["lab"],
  releaseLabReport: ["lab"],
  correctLabResult: ["lab"],
  amendLabResult: ["lab"],
  raiseRadiologyOrder: ["radiology"],
  markStudyPerformed: ["radiology"],
  saveRadiologyReport: ["radiology"],
  addRadiologyAddendum: ["radiology"],
  // insurance.ts
  raisePreauth: ["insurance"],
  decidePreauth: ["insurance"],
  submitClaim: ["insurance", "billing"],
  recordClaimOutcome: ["insurance", "billing"],
  // follow-up.ts
  recommendFollowUp: ["doctor"],
  cancelFollowUp: ["doctor", "front_desk"],
  // masters.ts and reset.ts
  saveHospitalProfile: ["admin"],
  saveService: ["admin"],
  saveWard: ["admin"],
  saveBed: ["admin"],
  saveConsultant: ["admin"],
  saveSpecialty: ["admin"],
  saveSpecialtyField: ["admin"],
  moveSpecialtyField: ["admin"],
  saveDrug: ["admin"],
  savePayer: ["admin"],
  saveIcdCode: ["admin"],
  saveUser: ["admin"],
  clearSignInLock: ["admin"],
  saveSecurity: ["admin"],
  resetDemo: ["admin"],
  // mrd.ts
  codeEncounter: ["mrd"],
  // mar.ts (medication administration record, owner decisions 28 Nov 2026):
  // nurses and doctors record doses; only a doctor stops a medicine early.
  // Clinical, so the administrator is refused both (CLINICAL_ACTIONS).
  recordDose: ["nurse", "doctor"],
  stopMedication: ["doctor"],
  // nursing.ts
  recordOpdVitals: ["nurse"],
  addNursingNote: ["nurse"],
  addWardVitals: ["nurse"],
  // patients.ts
  registerPatient: ["front_desk"],
  bookOpdVisit: ["front_desk"],
  updatePatient: ["front_desk"],
  // aadhaar.ts (owner decisions, 24 Nov 2026): the full Aadhaar number is
  // shown to the administrator alone, on an explicit request that is audited.
  // Every other role sees it masked (XXXX XXXX 1234) and cannot reveal it.
  revealAadhaar: ["admin"],
  // pharmacy.ts
  dispenseLine: ["pharmacy"],
  mapPrescriptionDrug: ["pharmacy"],
  receiveBatch: ["pharmacy"],
  raiseIndent: ["nurse", "pharmacy"],
  issueIndent: ["pharmacy"],
  // medicine-requests.ts (hospital feedback step 4, owner decisions 18 Nov
  // 2026): a nurse or a doctor raises a medicine request for a patient (a
  // nurse names the ordering doctor) and gives a dose from ward stock, which
  // is charged to the patient; Pharmacy readies, issues (charged) or closes a
  // request as not available. All five are clinical: the administrator is
  // refused (CLINICAL_ACTIONS). Pharmacy (and the administrator) set each
  // ward's stock list and minimums; a nurse (or Pharmacy, as for any indent)
  // raises a top-up indent from the ward stock screen.
  raiseMedicineRequest: ["nurse", "doctor"],
  markMedicineRequestReady: ["pharmacy"],
  issueMedicineRequest: ["pharmacy"],
  markMedicineRequestNotAvailable: ["pharmacy"],
  giveFromWardStock: ["nurse", "doctor"],
  saveWardStockItem: ["pharmacy"],
  raiseTopUpIndent: ["nurse", "pharmacy"],
  // calendar.ts (hospital feedback step 2, 17 Nov 2026): a doctor adds,
  // corrects and cancels events on their own calendar; the administrator on
  // anyone's (not clinical, so not in ADMIN_REFUSED). The owner is checked in
  // the action (canManageCalendarOf in @/lib/calendar).
  createCalendarEvent: ["doctor"],
  updateCalendarEvent: ["doctor"],
  cancelCalendarEvent: ["doctor"],
  // scheduling.ts: the casualty arrival. Patient appointments (book, confirm,
  // reschedule, cancel, no-show, arrival, Mark Seen) were retired on 17 Nov
  // 2026 (hospital feedback step 2); their rows stay readable on the record.
  registerCasualtyArrival: ["front_desk", "nurse"],
  // visit.ts. closeVisit also refuses by closure: a doctor records Left
  // Without Being Seen only (the administrator, in ADMIN_REFUSED, records
  // neither); pages ask closuresOffered in @/lib/visit-closure before
  // offering it, not canAct.
  closeVisit: ["front_desk", "nurse", "doctor"],
  // transfers.ts (GAP-005): a bed move by the ward nurses or the front desk,
  // a change of treating consultant by a doctor.
  transferBed: ["nurse", "front_desk"],
  changeConsultant: ["doctor"],
  // surgery.ts (front desk and nurses read the surgery list; doctors run it,
  // the administrator never: ADMIN_REFUSED). recordSurgeryDecision also asks
  // canRecordSurgeryDecision in @/lib/surgery: a user whose role IS doctor.
  planSurgery: ["doctor"],
  sendSurgeryForReview: ["doctor"],
  recordSurgeryDecision: ["doctor"],
  resumeSurgeryReview: ["doctor"],
  scheduleSurgery: ["doctor"],
  rescheduleSurgery: ["doctor"],
  completeSurgery: ["doctor"],
  cancelSurgery: ["doctor"],
  // administration.ts (hospital feedback step 5a, owner approval 18 Nov
  // 2026): the department master, staff records and module access grants.
  // The administrator's only; not clinical, so none is in ADMIN_REFUSED.
  saveDepartment: ["admin"],
  saveStaff: ["admin"],
  grantModuleAccess: ["admin"],
  revokeModuleAccess: ["admin"],
  // assets.ts (hospital feedback step 5b, owner approval 18 Nov 2026): every
  // role, because a module is not a role. Any login may be granted Assets, so
  // the role check lets every login through and the action's next statement
  // asks hasModule("assets") (@/lib/modules), refusing a login without it as
  // a role check would. canAct says yes for every role; the Assets screens
  // are what a login without the module cannot open (canAccess, MODULE_NAV).
  saveAsset: ANY_LOGIN,
  changeAssetCondition: ANY_LOGIN,
  disposeAsset: ANY_LOGIN,
  requestAssetTransfer: ANY_LOGIN,
  decideAssetTransfer: ANY_LOGIN,
  receiveAssetTransfer: ANY_LOGIN,
  // leave.ts (hospital feedback step 5d, owner approval 18 Nov 2026). The
  // leave types are a Masters list: the administrator's only. The rest are
  // every role's: an employee applies for and cancels their own leave and a
  // reporting manager decides their reports' whatever the role, so the role
  // check lets every login through and the action then checks the login's
  // staff record, its reporting line, or hasModule("leave") for what is done
  // on someone else's behalf (applying for staff without a login, deciding
  // or cancelling anyone's, setting balances), refusing as a role check would.
  saveLeaveType: ["admin"],
  applyLeave: ANY_LOGIN,
  decideLeave: ANY_LOGIN,
  cancelLeave: ANY_LOGIN,
  setLeaveBalance: ANY_LOGIN,
  // requests.ts (hospital feedback step 5e, owner approval 18 Nov 2026). An
  // employee raises, edits when returned, resubmits and withdraws their own
  // request, and a manager decides what comes up their reporting line,
  // whatever the role: the role check lets every login through and the
  // action then checks the login's staff record, that the request waits for
  // this login (or that it is the administrator), refusing as a role check
  // would. Approval limits are the administrator's only.
  raiseRequest: ANY_LOGIN,
  resubmitRequest: ANY_LOGIN,
  withdrawRequest: ANY_LOGIN,
  decideRequest: ANY_LOGIN,

  // 0033 (owner, 29 Nov 2026). Every role, because a module is not a role:
  // each action then asks its own rule on the server. saveDepartmentHeads:
  // the administrator only. reportFault: any login with a staff record, for
  // its own department's equipment. The maintenance actions: hasModule
  // ("maintenance"). The department-request actions: the department's head or
  // deputy raises; the login it waits on decides; the maintenance team checks
  // a replacement; the administrator decides at any step.
  saveDepartmentHeads: ["admin"],
  reportFault: ANY_LOGIN,
  saveMaintenancePlan: ANY_LOGIN,
  raisePlannedJob: ANY_LOGIN,
  updateMaintenanceTicket: ANY_LOGIN,
  resolveMaintenanceTicket: ANY_LOGIN,
  raiseDepartmentRequest: ANY_LOGIN,
  resubmitDepartmentRequest: ANY_LOGIN,
  withdrawDepartmentRequest: ANY_LOGIN,
  checkDepartmentRequest: ANY_LOGIN,
  decideDepartmentRequest: ANY_LOGIN,
  setApprovalLimit: ["admin"],
  // payroll.ts (hospital feedback step 5f, owner approval 18 Nov 2026). The
  // administrator and a login granted Payroll, which a clinical role never
  // holds: the role check already leaves the clinical roles out
  // (PAYROLL_LOGINS), and the action then asks hasModule, refusing as a role
  // check would.
  saveSalaryStructure: PAYROLL_LOGINS,
  generatePayrollMonth: PAYROLL_LOGINS,
  regeneratePayrollMonth: PAYROLL_LOGINS,
  addPayrollAdjustment: PAYROLL_LOGINS,
  finalisePayrollMonth: PAYROLL_LOGINS,
  recordPayslipPrinted: PAYROLL_LOGINS,
  // ai.ts (AI assistants lane, draft for owner review). Each assistant is a
  // server action that returns a DRAFT; nothing is saved into the record by
  // it (the clinician puts the draft into the screen's own form and saves it
  // there). Clinical drafting, so every assistant is refused to the
  // administrator (AI_ASSIST_ACTIONS, ADMIN_REFUSED). recordAiOutcome logs
  // what the asker did with their own suggestion. saveAiSettings: the
  // administrator's consent that de-identified patient data may leave the
  // hospital for the online model.
  aiDraftDischargeSummary: ["doctor"],
  aiSuggestIcdCodes: ["doctor", "mrd"],
  aiTidyNote: ["doctor", "nurse"],
  aiSuggestTriage: ["nurse"],
  aiExplainInteractions: ["doctor", "pharmacy"],
  aiExplainLabReport: ["doctor", "lab"],
  aiReviewClaimPack: ["insurance"],
  recordAiOutcome: ["doctor", "nurse", "mrd", "pharmacy", "lab", "insurance"],
  saveAiSettings: ["admin"],
  // dietary.ts (Dietary Management module): doctors order and discontinue diets.
  orderDiet: ["doctor"],
  discontinueDiet: ["doctor"],
} as const satisfies Record<string, readonly Role[]>;

export type ActionName = keyof typeof ACTION_ROLES;

/**
 * Clinical records are authored by clinical roles only (owner decision D-09,
 * option B, P0-15; 19 and 21 Oct 2026): notes and addenda, orders (imaging
 * included), prescriptions, discharge, follow-ups, the change of treating
 * consultant, the surgery case from planning to completion, sample collection,
 * results, release and their corrections, radiology studies, reports and
 * addenda, dispensing and drug mapping, vitals and nursing notes, casualty
 * registration with its triage, and MRD coding. The surgery fitness decision
 * and visit closures were already refused to the administrator by their own
 * rules (canRecordSurgeryDecision, canCloseVisit); they are here too, so the
 * refusal is the same and is logged (GAP-090).
 */
export const CLINICAL_ACTIONS = [
  // consents.ts (OD-2, OD-2b: the administrator reads and prints consents, never records or revokes one)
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
  // patient-history.ts (B5: the administrator reads the allergy list and medication history, never writes them)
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
  // clinical.ts
  "openConsultation",
  "saveConsultationNote",
  "adviseAdmission",
  "addLabOrder",
  "addPrescription",
  "saveRoundNote",
  "enterRoundNote",
  "confirmRoundNote",
  "dischargePatient",
  "addNoteAddendum",
  "changeVisitSpecialty",
  // discharge-summary.ts
  "saveDischargeSummaryDraft",
  "signDischargeSummary",
  "addDischargeSummaryAddendum",
  // refraction.ts
  "recordRefraction",
  // follow-up.ts
  "recommendFollowUp",
  "cancelFollowUp",
  // transfers.ts
  "changeConsultant",
  // surgery.ts
  "planSurgery",
  "sendSurgeryForReview",
  "recordSurgeryDecision",
  "resumeSurgeryReview",
  "scheduleSurgery",
  "rescheduleSurgery",
  "completeSurgery",
  "cancelSurgery",
  // diagnostics.ts
  "collectSample",
  "enterResults",
  "releaseLabReport",
  "correctLabResult",
  "amendLabResult",
  "raiseRadiologyOrder",
  "markStudyPerformed",
  "saveRadiologyReport",
  "addRadiologyAddendum",
  // pharmacy.ts
  "dispenseLine",
  "mapPrescriptionDrug",
  // medicine-requests.ts (step 4: requests, their issue or closure, and ward stock given to a patient)
  "raiseMedicineRequest",
  "markMedicineRequestReady",
  "issueMedicineRequest",
  "markMedicineRequestNotAvailable",
  "giveFromWardStock",
  // mar.ts
  "recordDose",
  "stopMedication",
  // nursing.ts
  "recordOpdVitals",
  "addWardVitals",
  "addNursingNote",
  // scheduling.ts
  "registerCasualtyArrival",
  // mrd.ts
  "codeEncounter",
  // visit.ts
  "closeVisit",
  // dietary.ts
  "orderDiet",
  "discontinueDiet",
] as const satisfies readonly ActionName[];

/** The two owner-approved corrections of a final bill: the billing desk's alone (D-09, owner 21 Oct 2026). */
export const BILL_CORRECTIONS = ["voidBill", "reverseBillLine"] as const satisfies readonly ActionName[];

/**
 * The money actions (billing payments, owner decisions 24 Nov 2026): taking
 * a deposit or payment, cancelling a receipt, giving, applying or
 * withdrawing a discount, and refunding credit. The administrator is refused
 * every one, as with void and reversal (D-09); it decides a discount above
 * the approval limit (decideDiscountRequest, the administrator's own) and
 * never applies it.
 */
export const MONEY_ACTIONS = [
  "takeReceipt",
  "cancelReceipt",
  "applyDiscount",
  "applyApprovedDiscount",
  "withdrawDiscountRequest",
  "refundCredit",
] as const satisfies readonly ActionName[];

/**
 * The AI assistants that read patient data (AI assistants lane): refused to
 * the administrator, as clinical drafting is clinical work (D-09). The
 * administrator keeps saveAiSettings, its own.
 */
export const AI_ASSIST_ACTIONS = [
  "aiDraftDischargeSummary",
  "aiSuggestIcdCodes",
  "aiTidyNote",
  "aiSuggestTriage",
  "aiExplainInteractions",
  "aiExplainLabReport",
  "aiReviewClaimPack",
  "recordAiOutcome",
] as const satisfies readonly ActionName[];

/**
 * The actions the administrator is refused: the one list. Each of these
 * actions names itself to the role check (`await authorize(["doctor"],
 * "addPrescription")`), which refuses the administrator as it refuses any
 * other role outside the list, and records the refusal; canAct hides their
 * forms and buttons, and canAccess closes a screen that only runs one of them
 * (ACTION_SCREENS in @/lib/access). The administrator keeps every screen it
 * opens (clinical ones read-only), the masters, users, audit and reports, and
 * every other action. No break-glass.
 */
export const ADMIN_REFUSED: ReadonlySet<ActionName> = new Set<ActionName>([...CLINICAL_ACTIONS, ...BILL_CORRECTIONS, ...MONEY_ACTIONS, ...AI_ASSIST_ACTIONS]);

/** May this role run this server action? The administrator may, except the ADMIN_REFUSED actions. */
export function canAct(role: string | null | undefined, action: ActionName): boolean {
  if (!role) return false;
  if (role === "admin") return !ADMIN_REFUSED.has(action);
  return (ACTION_ROLES[action] as readonly string[]).includes(role);
}
