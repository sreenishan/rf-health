import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, BILL_CORRECTIONS, CLINICAL_ACTIONS, canAct, type ActionName } from "../src/lib/action-roles";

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
  "bookAppointment",
  "markArrived",
  "markSeen",
  "confirmAppointment",
  "cancelAppointment",
  "markNoShow",
  "rescheduleAppointment",
  "receiveBatch",
  "raiseIndent",
  "issueIndent",
  // Consents (OD-13, OD-14, owner 31 Oct 2026): the administrator prints a consent form, so its print is logged.
  "recordConsentPrinted",
  // The consents dashboard's filters (B6, sent by POST so a typed UHID stays out of the address): read-only; the administrator filters too.
  "applyConsentFilters",
  // The doctors' Calendar (hospital feedback step 2, owner 17 Nov 2026): not clinical, so the administrator
  // manages every doctor's calendar (the owner is checked in the action, canManageCalendarOf).
  "createCalendarEvent",
  "updateCalendarEvent",
  "cancelCalendarEvent",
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

test("D-09: the administrator is refused exactly the clinical actions and the two bill corrections", () => {
  expect(DECISION_TABLE).toHaveLength(34);
  expect(
    [...CLINICAL_ACTIONS].sort(),
    "the decision's 34, the fitness decision and visit closure, the consent actions (OD-2b), the ward round actions (1.4) and the Specialty EMR's"
  ).toEqual([...DECISION_TABLE, "recordSurgeryDecision", "closeVisit", ...CONSENT_ACTIONS, ...WARD_ROUND_ACTIONS, ...SPECIALTY_EMR_ACTIONS].sort());
  expect([...BILL_CORRECTIONS].sort()).toEqual(["reverseBillLine", "voidBill"]);
  expect([...ADMIN_REFUSED].sort()).toEqual([...CLINICAL_ACTIONS, ...BILL_CORRECTIONS].sort());
  expect(ADMIN_REFUSED.size).toBe(38 + CONSENT_ACTIONS.length + WARD_ROUND_ACTIONS.length + SPECIALTY_EMR_ACTIONS.length);
  expect(ACTION_ROLES.changeVisitSpecialty).toEqual(["doctor"]);
  expect(ACTION_ROLES.recordRefraction).toEqual(["refractionist", "doctor"]);
  expect(ACTION_ROLES.enterRoundNote).toEqual(["nurse"]);
  expect(ACTION_ROLES.confirmRoundNote).toEqual(["doctor"]);

  const all = Object.keys(ACTION_ROLES) as ActionName[];
  const adminOnly = all.filter((a) => (ACTION_ROLES[a] as readonly string[]).includes("admin"));
  expect(adminOnly, "the masters, users, security and Reset Demo").toHaveLength(15);
  // Every action is refused, kept, or the administrator's own: 46 + 30 + 15.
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
