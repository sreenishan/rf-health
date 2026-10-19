import type { Role } from "@/lib/access";

/**
 * Who may run each server action, copied from the `authorize([...])` call at
 * the top of that action in `src/app/actions/*.ts`. The action is the source
 * of truth; this map lets a page show a button or form only to the roles the
 * action will accept, so nobody is offered something that ends in "Your role
 * does not allow that action". Keep the two in step when either changes.
 *
 * The administrator passes every `authorize()` call, so `canAct` allows it.
 * Pure data with no server imports, so client components can use it too.
 */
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
  // clinical.ts
  openConsultation: ["doctor"],
  saveConsultationNote: ["doctor"],
  adviseAdmission: ["doctor"],
  addLabOrder: ["doctor"],
  addPrescription: ["doctor"],
  saveRoundNote: ["doctor"],
  dischargePatient: ["doctor"],
  addNoteAddendum: ["doctor"],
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
  // nursing.ts
  recordOpdVitals: ["nurse"],
  addNursingNote: ["nurse"],
  addWardVitals: ["nurse"],
  // patients.ts
  registerPatient: ["front_desk"],
  bookOpdVisit: ["front_desk"],
  updatePatient: ["front_desk"],
  // pharmacy.ts
  dispenseLine: ["pharmacy"],
  mapPrescriptionDrug: ["pharmacy"],
  receiveBatch: ["pharmacy"],
  raiseIndent: ["nurse", "pharmacy"],
  issueIndent: ["pharmacy"],
  // scheduling.ts
  bookAppointment: ["front_desk"],
  markArrived: ["front_desk"],
  markSeen: ["front_desk", "doctor"],
  confirmAppointment: ["front_desk"],
  cancelAppointment: ["front_desk"],
  markNoShow: ["front_desk"],
  rescheduleAppointment: ["front_desk"],
  registerCasualtyArrival: ["front_desk", "nurse"],
  // visit.ts. closeVisit also refuses by closure: a doctor records Left
  // Without Being Seen only, and the administrator records neither; pages
  // ask closuresOffered in @/lib/visit-closure before offering it, not canAct.
  closeVisit: ["front_desk", "nurse", "doctor"],
  // transfers.ts (GAP-005): a bed move by the ward nurses or the front desk,
  // a change of treating consultant by a doctor.
  transferBed: ["nurse", "front_desk"],
  changeConsultant: ["doctor"],
  // surgery.ts (front desk and nurses read the surgery list; doctors run it).
  // recordSurgeryDecision also refuses every role but doctor itself, the
  // administrator included: pages ask canRecordSurgeryDecision in
  // @/lib/surgery before offering the form, not canAct.
  planSurgery: ["doctor"],
  sendSurgeryForReview: ["doctor"],
  recordSurgeryDecision: ["doctor"],
  resumeSurgeryReview: ["doctor"],
  scheduleSurgery: ["doctor"],
  rescheduleSurgery: ["doctor"],
  completeSurgery: ["doctor"],
  cancelSurgery: ["doctor"],
} as const satisfies Record<string, readonly Role[]>;

export type ActionName = keyof typeof ACTION_ROLES;

/** May this role run this server action? The administrator always may. */
export function canAct(role: string | null | undefined, action: ActionName): boolean {
  if (!role) return false;
  if (role === "admin") return true;
  return (ACTION_ROLES[action] as readonly string[]).includes(role);
}
