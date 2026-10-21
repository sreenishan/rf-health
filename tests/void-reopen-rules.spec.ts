import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ENCOUNTER_STATUS_ORDER } from "../src/lib/constants";
import { CLOSED_VISIT_STATUSES } from "../src/lib/visit-closure";
import {
  ENDED_VISIT_NO_ADMISSION,
  ENDED_VISIT_NO_VITALS,
  VOIDED_VISIT_NOTE,
  canAdviseAdmission,
  canRecordOpdVitals,
  reopenedForBilling,
  visitEnded,
} from "../src/lib/void-reopen";

/**
 * A voided bill reopens its visit for billing only (owner decision D-06,
 * option A; CR-D1 and OD-5 in decisions-casualty-rules.md), checked without a
 * browser: when admission may be advised, which visit counts as reopened for
 * billing, the wording, and that the consultation screen, adviseAdmission,
 * admitPatient and CONVENTIONS hold to it while the pharmacy's issue is left
 * as it was. Driven on screens in void-billing-only.spec.ts.
 *
 * And OPD vitals (owner decision 20 Oct 2026, completing D-06): refused on an
 * ended or billed visit, by recordOpdVitals and on the nurse's screens, while
 * ward vitals keep their own rule. Driven on screens in void-vitals-refused.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");
const ENDED = new Date("2026-10-19T09:15:00Z");

/** The body of `export async function name(` in a source file, up to the next export. */
function fnBody(file: string, name: string): string {
  const src = read(file);
  const at = src.indexOf(`async function ${name}(`);
  expect(at, `${name} in ${file}`).toBeGreaterThan(-1);
  const rest = src.slice(at);
  const end = rest.indexOf("\nexport ", 1);
  return end > 0 ? rest.slice(0, end) : rest;
}

test("admission is advised only on an open visit before Admission Advised: never on an ended, billed or closed one", () => {
  const before = ENCOUNTER_STATUS_ORDER.slice(0, ENCOUNTER_STATUS_ORDER.indexOf("admission_advised"));
  expect(before).toEqual(["waiting", "vitals_done", "in_consultation", "consulted"]);
  for (const status of ENCOUNTER_STATUS_ORDER) {
    expect(canAdviseAdmission({ status, endedAt: null }), `${status}, open`).toBe(before.includes(status));
    // A final bill stamps ended_at and a void leaves it: a voided OPD visit is "consulted" with an end time.
    expect(canAdviseAdmission({ status, endedAt: ENDED }), `${status}, ended`).toBe(false);
  }
  for (const status of CLOSED_VISIT_STATUSES) {
    expect(canAdviseAdmission({ status, endedAt: null }), status).toBe(false);
    expect(canAdviseAdmission({ status, endedAt: ENDED }), status).toBe(false);
  }
  expect(canAdviseAdmission({ status: "something_else", endedAt: null })).toBe(false);
});

test("a visit has ended once billed or given an end time", () => {
  expect(visitEnded({ status: "billed", endedAt: null })).toBe(true);
  expect(visitEnded({ status: "billed", endedAt: ENDED })).toBe(true);
  expect(visitEnded({ status: "consulted", endedAt: ENDED })).toBe(true);
  expect(visitEnded({ status: "discharged", endedAt: ENDED })).toBe(true);
  expect(visitEnded({ status: "consulted", endedAt: null })).toBe(false);
  expect(visitEnded({ status: "admitted", endedAt: null })).toBe(false);
});

test("reopened for billing: a void on record, ended, not billed now and not closed", () => {
  // A voided OPD visit and a voided stay.
  expect(reopenedForBilling({ status: "consulted", endedAt: ENDED }, 1)).toBe(true);
  expect(reopenedForBilling({ status: "discharged", endedAt: ENDED }, 2)).toBe(true);
  // Reissued (billed again), never voided, still open, or closed.
  expect(reopenedForBilling({ status: "billed", endedAt: ENDED }, 1)).toBe(false);
  expect(reopenedForBilling({ status: "discharged", endedAt: ENDED }, 0)).toBe(false);
  expect(reopenedForBilling({ status: "consulted", endedAt: null }, 1)).toBe(false);
  for (const status of CLOSED_VISIT_STATUSES) expect(reopenedForBilling({ status, endedAt: ENDED }, 1)).toBe(false);
});

test("the wording is the report's", () => {
  expect(ENDED_VISIT_NO_ADMISSION).toBe("This visit has ended (billed or voided); advise admission on a new visit.");
  expect(VOIDED_VISIT_NOTE).toBe("This visit's bill was voided for correction; clinical work goes on a new visit.");
  expect(ENDED_VISIT_NO_VITALS).toBe("Not recorded. This visit has ended (billed or voided); record vitals on a new visit.");
});

test("OPD vitals are recorded only on a visit neither closed nor ended (owner 20 Oct 2026)", () => {
  for (const status of ENCOUNTER_STATUS_ORDER) {
    // Open: every stage short of billed (which always carries an end time once billed).
    expect(canRecordOpdVitals({ status, endedAt: null }), `${status}, open`).toBe(status !== "billed");
    // Ended: a billed visit, a voided OPD visit (consulted with an end time), a discharged stay.
    expect(canRecordOpdVitals({ status, endedAt: ENDED }), `${status}, ended`).toBe(false);
  }
  for (const status of CLOSED_VISIT_STATUSES) {
    expect(canRecordOpdVitals({ status, endedAt: null }), status).toBe(false);
    expect(canRecordOpdVitals({ status, endedAt: ENDED }), status).toBe(false);
  }
  // The voided OPD visit of the report, exactly.
  expect(reopenedForBilling({ status: "consulted", endedAt: ENDED }, 1)).toBe(true);
  expect(canRecordOpdVitals({ status: "consulted", endedAt: ENDED })).toBe(false);
});

test("recordOpdVitals refuses an ended visit under the encounter lock, before the token or any write; ward vitals are unchanged", () => {
  const opd = fnBody("src/app/actions/nursing.ts", "recordOpdVitals");
  expect(opd).toContain(".select({ status: encounter.status, endedAt: encounter.endedAt })");
  expect(opd).toMatch(/\.where\(eq\(encounter\.id, encounterId\)\)\s*\.for\("update"\)/);
  expect(opd).toContain('if (visitEnded(enc)) return "ended" as const;');
  // Refused after the lock, before the form's token is claimed or a reading or a status is written.
  const ended = opd.indexOf('return "ended" as const');
  expect(ended).toBeGreaterThan(opd.indexOf('.for("update")'));
  expect(ended).toBeLessThan(opd.indexOf("claimSubmission("));
  expect(ended).toBeLessThan(opd.indexOf("tx.insert(vitals)"));
  expect(ended).toBeLessThan(opd.indexOf("tx.update(encounter)"));
  expect(opd).toMatch(/if \(outcome === "ended"\) \{\s*revalidatePath\("\/nurse"\);\s*await flash\(ENDED_VISIT_NO_VITALS, "error"\);/);

  // Inpatient ward vitals are admission-based and keep their own rule (refused once discharged).
  const ward = fnBody("src/app/actions/nursing.ts", "addWardVitals");
  expect(ward).toContain("lockOpenStay(tx, admissionId)");
  expect(ward).not.toContain("visitEnded");
  expect(ward).not.toContain("ENDED_VISIT_NO_VITALS");
});

test("the nurse's queue and vitals screen offer no reading on an ended visit, through canRecordOpdVitals", () => {
  const queue = read("src/app/(app)/nurse/page.tsx");
  expect(queue).toContain("endedAt: encounter.endedAt,");
  // A role that records vitals (D-09: not the administrator), on a visit that takes them.
  expect(queue).toContain("const takesVitals = recordsVitals && canRecordOpdVitals(r);");
  // Both Record Vitals and Repeat Reading sit behind it.
  const cell = queue.slice(queue.indexOf(") : !takesVitals ? null : r.status === WAITING ? ("));
  expect(cell.indexOf(") : !takesVitals ? null : r.status === WAITING ? (")).toBe(0);
  expect(cell.indexOf("Record Vitals")).toBeGreaterThan(0);
  expect(cell.indexOf("Repeat Reading")).toBeGreaterThan(cell.indexOf("Record Vitals"));

  const screen = read("src/app/(app)/nurse/vitals/[encounterId]/page.tsx");
  expect(screen).toContain("const ended = !closed && !canRecordOpdVitals(row.enc);");
  expect(screen).toMatch(/reopenedForBilling\(row\.enc, voids\)\s*\?\s*VOIDED_VISIT_NOTE/);
  // The form (and its Save Vitals) only after the closed, ended and read-only (D-09) branches.
  expect(screen.indexOf(") : ended ? (")).toBeGreaterThan(-1);
  expect(screen.indexOf(") : ended ? (")).toBeLessThan(screen.indexOf(") : !records ? ("));
  expect(screen.indexOf(") : !records ? (")).toBeLessThan(screen.indexOf("<form action={recordOpdVitals}>"));
});

test("the consultation screen offers Advise Admission only through canAdviseAdmission, and names a voided visit", () => {
  const page = read("src/app/(app)/doctor/consult/[encounterId]/page.tsx");
  // And only to a role that advises admission (D-09: not the administrator).
  expect(page).toContain('const canAdvise = canAdviseAdmission(enc) && canAct(user.role, "adviseAdmission");');
  // An unsigned note's "Sign & Advise Admission" is not offered on an ended visit either.
  expect(page).toContain("const adviseFromNote = !visitEnded(enc);");
  expect(page).toMatch(/\{adviseFromNote && \(\s*<SubmitButton name="intent" value="advise"/);
  // No "Admission advised" badge on a visit that never reached it (a voided one).
  expect(page).toContain(") : closed || !adviceReached ? null : (");
  expect(page).toMatch(/reopenedForBilling\(enc, voids\)\s*\?\s*VOIDED_VISIT_NOTE/);
  const chart = read("src/app/(app)/doctor/inpatients/[admissionId]/page.tsx");
  expect(chart).toMatch(/reopenedForBilling\(enc, voids\)\s*\?\s*VOIDED_VISIT_NOTE/);
});

test("adviseAdmission refuses an ended visit under the encounter lock; admitPatient never admits one", () => {
  const finish = fnBody("src/app/actions/clinical.ts", "finishConsultation");
  expect(finish).toContain("tx.select({ status: encounter.status, endedAt: encounter.endedAt })");
  expect(finish).toContain('if (intent === "advise" && locked && visitEnded(locked)) return "ended" as const;');
  // Refused before the form's token is claimed or anything is written.
  expect(finish.indexOf('return "ended" as const')).toBeLessThan(finish.indexOf("claimSubmission("));
  expect(finish).toMatch(/if \(outcome === "ended"\) \{\s*await flash\(ENDED_VISIT_NO_ADMISSION, "error"\);/);
  expect(finish).toContain('intent === "advise" ? isNull(encounter.endedAt) : undefined');

  const admit = fnBody("src/app/actions/admission.ts", "admitPatient");
  expect(admit).toMatch(/eq\(encounter\.status, ADMISSION_ADVISED\),\s*isNull\(encounter\.endedAt\)/);
  expect(admit).toContain("ended ? ENDED_VISIT_NO_ADMISSION : null");
});

test("the pharmacy's issue is unchanged: refused only on a billed or closed visit, not on an ended one", () => {
  const billing = read("src/lib/billing.ts");
  const lock = billing.slice(billing.indexOf("export async function lockUnbilledEncounter("));
  const body = lock.slice(0, lock.indexOf("\n}\n"));
  expect(body).toContain("ne(encounter.status, STATUS_BILLED)");
  expect(body).toContain("notInArray(encounter.status, CLOSED_VISIT_STATUSES)");
  expect(body).not.toContain("endedAt");
  expect(fnBody("src/app/actions/pharmacy.ts", "dispenseLine")).toContain("lockChargeableEncounter(tx, encounterId)");
});

test("CONVENTIONS states the rule", () => {
  const conventions = read("docs/CONVENTIONS.md").replace(/\s+/g, " ");
  expect(conventions).toContain("It reopens **for billing only** (owner decision D-06, 19 Oct 2026; `@/lib/void-reopen`)");
  expect(conventions).toContain("the pharmacy may still issue the prescribed quantities");
  expect(conventions).toContain("Advise Admission is neither offered nor accepted on a visit that has ended");
  expect(conventions).toContain("OPD vitals are refused on an ended or billed visit too (owner decision 20 Oct 2026; `canRecordOpdVitals`)");
  expect(conventions).toContain(`("${ENDED_VISIT_NO_VITALS}")`);
  expect(conventions).toContain("Ward vitals on a stay are unchanged");
});
