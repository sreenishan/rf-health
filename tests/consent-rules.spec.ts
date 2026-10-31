import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { getTableColumns } from "drizzle-orm";
import { generalConsent, procedureConsent } from "../src/lib/db/schema";
import {
  CLINICAL_TEXT_MAX,
  CONSENT_MESSAGES,
  CONSENT_STATUSES,
  DRAFT_MARK,
  FULL_SCOPE,
  GENERAL_CONSENT,
  GENERAL_SCOPE,
  GENERAL_VALIDITY_MONTHS,
  GUARDIAN_AGE,
  NO_SCOPE,
  PRINT_WATERMARK,
  PROCEDURE_CONSENT_ACK,
  PROCEDURE_MESSAGES,
  PROCEDURE_STATUS_LABEL,
  PROCEDURE_TEXT_FIELDS,
  PROCEDURE_VALIDITY_DAYS,
  STATUS_LABEL,
  canReconsent,
  canRecordDecision,
  canRecordProcedureDecision,
  canRevoke,
  canRevokeProcedure,
  canSignProcedure,
  canTransition,
  effectiveStatus,
  generalConsentNo,
  generalValidUntil,
  guardianRequired,
  isDraftWording,
  isProcedureSigner,
  procedureChanged,
  procedureConsentNo,
  procedureContentInput,
  procedurePrintWatermark,
  procedureReplaceable,
  procedureShownStatus,
  procedureValidUntil,
  sameName,
  sameProcedure,
  supersedesOnReconsent,
  surgeryConsentRefusal,
  surgeryOpenForConsent,
  validateDecision,
  validateProcedureContent,
  validateProcedureDecision,
  validateRevocation,
  type ConsentStatus,
  type DecisionInput,
} from "../src/lib/consents";
import {
  ACTION_SCREENS,
  CONSENT_PRINT_ROLES,
  CONSENT_VIEW_ROLES,
  NAV_BY_ROLE,
  PROCEDURE_CONSENT_PRINT_ROLES,
  PROCEDURE_CONSENT_ROLES,
  RECORD_HISTORY_ROLES,
  canAccess,
  canSeeConsentTab,
  canSeeRecordHistory,
  consentTabSections,
  type Role,
} from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, CLINICAL_ACTIONS, canAct } from "../src/lib/action-roles";
import { datetimeLocalValue } from "../src/lib/surgery";

/**
 * General consent (Phase 2 of the consents plan; owner decisions of 31 Oct
 * 2026: OD-2 roles, OD-3 wet ink with staff attestation and a witness, OD-7
 * twelve months, OD-13 printed events, OD-14 print roles, OD-19 draft wording
 * with a version id, OD-20 guardians, OD-21 revocation recorded only). The
 * pure rules, without a browser or a database: status and expiry, the moves a
 * consent may make, the decision and revocation checks, who may do what, and
 * the shape of the actions and the print page in the source.
 * The screens are driven in general-consent.spec.ts and consent-access.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (...p: string[]) => fs.readFileSync(path.join(REPO, ...p), "utf8");
const ROLES = Object.keys(NAV_BY_ROLE) as Role[];

const NOW = new Date(2026, 9, 31, 11, 0);
const CREATED = new Date(2026, 9, 31, 10, 0);

/** A decision form as posted, with every box ticked for an adult patient signing for themselves. */
function accept(over: Partial<DecisionInput> = {}): DecisionInput {
  return {
    decision: "accept",
    version: GENERAL_CONSENT.version,
    signerType: "patient",
    signerName: "Meenakshi Raghavan",
    guardianRelationship: "",
    guardianReason: "",
    cannotConsent: "",
    ageConfirmed: "on",
    witnessName: "Lakshmi Narayanan",
    signedAt: datetimeLocalValue(new Date(2026, 9, 31, 10, 30)),
    paperFormRef: "MRD/GC/0001",
    attested: "on",
    declineReason: "",
    scope: Object.fromEntries(GENERAL_SCOPE.map((s) => [s.key, "on"])),
    ...over,
  };
}
const ctx = (age = 42) => ({ consentVersion: GENERAL_CONSENT.version, patientAge: age, createdAt: CREATED, now: NOW });
const errorsOf = (r: ReturnType<typeof validateDecision>) => (r.ok ? {} : r.errors);

test.describe("wording (OD-19)", () => {
  test("the general wording is a marked draft with a version id, and names every item it covers", () => {
    expect(DRAFT_MARK).toBe("DRAFT – awaiting approval");
    expect(GENERAL_CONSENT.version).toBe("general-v1-draft");
    expect(GENERAL_CONSENT.text.startsWith(DRAFT_MARK)).toBe(true);
    expect(GENERAL_CONSENT.text).toContain(GENERAL_CONSENT.version);
    expect(isDraftWording(GENERAL_CONSENT.text)).toBe(true);
    expect(isDraftWording("Approved wording")).toBe(false);
    for (const s of GENERAL_SCOPE) expect(GENERAL_CONSENT.text).toContain(`${s.label}: ${s.text}`);
    expect(GENERAL_SCOPE.map((s) => s.key)).toEqual(["consultation_examination", "routine_treatment", "information_storage"]);
    // A general consent never stands in for a procedure consent, and says so.
    expect(GENERAL_CONSENT.text).toMatch(/never covers/);
    // OD-21: revocation applies from then; records are kept.
    expect(GENERAL_CONSENT.text).toMatch(/revoke this consent at any time/);
  });

  test("no em dash in any consent wording, label or message", () => {
    const strings = [
      GENERAL_CONSENT.text,
      ...Object.values(STATUS_LABEL),
      ...Object.values(PRINT_WATERMARK).filter((s): s is string => !!s),
      ...Object.values(CONSENT_MESSAGES),
    ];
    for (const s of strings) expect(s, s).not.toContain("—");
    for (const f of [
      "src/lib/consents.ts",
      "src/app/actions/consents.ts",
      "src/app/(app)/consents/_lib/ui.tsx",
      "src/app/(app)/consents/general/[cid]/page.tsx",
      "src/app/(app)/patients/[id]/consents/general/new/page.tsx",
      "src/app/(print)/print/consent-general/[id]/page.tsx",
      "src/components/consent-print.tsx",
      "src/components/print-recorder.tsx",
    ]) {
      expect(read(f), f).not.toContain("—");
    }
  });

  test("the scope a pending consent starts with, and the one an accepted consent holds", () => {
    expect(Object.values(NO_SCOPE).every((v) => v === false)).toBe(true);
    expect(Object.values(FULL_SCOPE).every((v) => v === true)).toBe(true);
    expect(Object.keys(FULL_SCOPE).sort()).toEqual(GENERAL_SCOPE.map((s) => s.key).sort());
  });
});

test.describe("status and expiry (OD-7)", () => {
  test("Expired is derived from valid_until, never stored", () => {
    const until = new Date(2027, 9, 31, 10, 30);
    expect(effectiveStatus({ status: "accepted", validUntil: until }, new Date(2027, 9, 31, 10, 29))).toBe("accepted");
    expect(effectiveStatus({ status: "accepted", validUntil: until }, until)).toBe("expired");
    expect(effectiveStatus({ status: "accepted", validUntil: until }, new Date(2028, 0, 1))).toBe("expired");
    expect(effectiveStatus({ status: "accepted", validUntil: null }, NOW)).toBe("accepted");
    for (const s of ["pending", "declined", "revoked", "superseded"] as const) {
      expect(effectiveStatus({ status: s, validUntil: new Date(2000, 0, 1) }, NOW), s).toBe(s);
    }
    expect([...CONSENT_STATUSES]).toEqual(["pending", "accepted", "declined", "revoked", "superseded"]);
  });

  test(`valid for ${GENERAL_VALIDITY_MONTHS} months from the signature; 29 February keeps to February`, () => {
    expect(GENERAL_VALIDITY_MONTHS).toBe(12);
    expect(generalValidUntil(new Date(2026, 9, 31, 10, 30))).toEqual(new Date(2027, 9, 31, 10, 30));
    expect(generalValidUntil(new Date(2028, 1, 29, 9, 0))).toEqual(new Date(2029, 1, 28, 9, 0));
    expect(generalValidUntil(new Date(2026, 0, 31, 9, 0))).toEqual(new Date(2027, 0, 31, 9, 0));
  });

  test("the moves a consent may make", () => {
    const allowed: [ConsentStatus, ConsentStatus][] = [
      ["pending", "accepted"],
      ["pending", "declined"],
      ["pending", "superseded"],
      ["accepted", "revoked"],
      ["accepted", "superseded"],
    ];
    for (const from of CONSENT_STATUSES) {
      for (const to of CONSENT_STATUSES) {
        const want = allowed.some(([f, t]) => f === from && t === to);
        expect(canTransition(from, to), `${from} -> ${to}`).toBe(want);
      }
    }
  });

  test("decision, revocation and re-consent: on which statuses each is offered", () => {
    const v = GENERAL_CONSENT.version;
    const past = new Date(2026, 0, 1);
    const future = new Date(2027, 9, 1);
    expect(canRecordDecision({ status: "pending", consentVersion: v })).toBe(true);
    expect(canRecordDecision({ status: "pending", consentVersion: "general-v0" })).toBe(false);
    expect(canRecordDecision({ status: "accepted", consentVersion: v })).toBe(false);

    expect(canRevoke({ status: "accepted", validUntil: future }, NOW)).toBe(true);
    expect(canRevoke({ status: "accepted", validUntil: past }, NOW), "expired: renewed, not revoked").toBe(false);
    expect(canRevoke({ status: "pending", validUntil: null }, NOW)).toBe(false);

    const row = (status: ConsentStatus, validUntil: Date | null, consentVersion: string = v) => ({ status, validUntil, consentVersion });
    expect(canReconsent(row("declined", null), NOW)).toBe(true);
    expect(canReconsent(row("revoked", future), NOW)).toBe(true);
    expect(canReconsent(row("accepted", past), NOW), "expired").toBe(true);
    expect(canReconsent(row("accepted", future), NOW), "still valid").toBe(false);
    expect(canReconsent(row("pending", null), NOW)).toBe(false);
    expect(canReconsent(row("pending", null, "general-v0"), NOW), "pending on a replaced wording").toBe(true);
    expect(canReconsent(row("superseded", null), NOW)).toBe(false);

    // Re-consent supersedes the old row only while it holds the one-live-consent index.
    expect(supersedesOnReconsent({ status: "accepted" })).toBe(true);
    expect(supersedesOnReconsent({ status: "pending" })).toBe(true);
    expect(supersedesOnReconsent({ status: "declined" })).toBe(false);
    expect(supersedesOnReconsent({ status: "revoked" })).toBe(false);
  });

  test("a printed form that is not a valid consent carries its status across it", () => {
    expect(PRINT_WATERMARK.accepted).toBeNull();
    expect(PRINT_WATERMARK.pending).toBe("PENDING – not valid until recorded");
    for (const s of ["declined", "revoked", "superseded", "expired"] as const) {
      expect(PRINT_WATERMARK[s], s).toBe(`${STATUS_LABEL[s].toUpperCase()} – not valid`);
    }
    expect(generalConsentNo(123)).toBe("GC-000123");
  });
});

test.describe("recording the signed form (OD-3, OD-20)", () => {
  test("an adult signing for themselves, witnessed and attested, is accepted with its validity", () => {
    const r = validateDecision(accept(), ctx());
    expect(r.ok).toBe(true);
    if (!r.ok || r.value.decision !== "accept") throw new Error("accepted");
    expect(r.value.signerType).toBe("patient");
    expect(r.value.guardianRelationship).toBeNull();
    expect(r.value.paperFormRef).toBe("MRD/GC/0001");
    expect(r.value.validUntil).toEqual(generalValidUntil(new Date(2026, 9, 31, 10, 30)));
  });

  test(`under ${GUARDIAN_AGE}, or unable to consent, a guardian signs`, () => {
    expect(GUARDIAN_AGE).toBe(18);
    expect(guardianRequired(17, false)).toBe(true);
    expect(guardianRequired(18, false)).toBe(false);
    expect(guardianRequired(40, true)).toBe(true);
    expect(errorsOf(validateDecision(accept(), ctx(12))).signerType).toMatch(/recorded age is 12\. Under 18, a guardian signs/);
    expect(errorsOf(validateDecision(accept({ cannotConsent: "on" }), ctx(40))).signerType).toMatch(/unable to consent/);
    const guardian = accept({ signerType: "guardian", signerName: "Ravi Krishnan", guardianRelationship: "Father", guardianReason: "minor" });
    expect(validateDecision(guardian, ctx(12)).ok).toBe(true);
    // A guardian needs a relationship and a reason.
    expect(errorsOf(validateDecision({ ...guardian, guardianRelationship: "" }, ctx(12))).guardianRelationship).toBeTruthy();
    expect(errorsOf(validateDecision({ ...guardian, guardianReason: "" }, ctx(12))).guardianReason).toBeTruthy();
    // "Minor" only for a recorded age under 18; a guardian for an adult only when marked unable to consent.
    expect(errorsOf(validateDecision(guardian, ctx(40))).guardianReason).toMatch(/not a minor/);
    expect(errorsOf(validateDecision({ ...guardian, guardianReason: "unconscious" }, ctx(40))).guardianReason).toMatch(/cannot consent/);
    expect(validateDecision({ ...guardian, guardianReason: "unconscious", cannotConsent: "on" }, ctx(40)).ok).toBe(true);
  });

  test("the witness is someone other than the signer (case and spaces aside)", () => {
    expect(sameName(" Meenakshi  RAGHAVAN ", "meenakshi raghavan")).toBe(true);
    expect(sameName("", "")).toBe(false);
    expect(errorsOf(validateDecision(accept({ witnessName: "MEENAKSHI  Raghavan" }), ctx())).witnessName).toMatch(/someone other/);
    expect(errorsOf(validateDecision(accept({ witnessName: "" }), ctx())).witnessName).toBeTruthy();
  });

  test("every item ticked, the age confirmed, the attestation given and a believable signing time", () => {
    expect(errorsOf(validateDecision(accept({ scope: { consultation_examination: "on", routine_treatment: "on", information_storage: "" } }), ctx())).scope).toMatch(
      /Tick every item/
    );
    expect(errorsOf(validateDecision(accept({ ageConfirmed: "" }), ctx())).ageConfirmed).toBeTruthy();
    expect(errorsOf(validateDecision(accept({ attested: "" }), ctx())).attested).toMatch(/in your presence/);
    expect(errorsOf(validateDecision(accept({ signedAt: "" }), ctx())).signedAt).toBeTruthy();
    expect(errorsOf(validateDecision(accept({ signedAt: "2026-02-31T10:00" }), ctx())).signedAt).toBeTruthy();
    expect(errorsOf(validateDecision(accept({ signedAt: datetimeLocalValue(new Date(2026, 9, 31, 12, 0)) }), ctx())).signedAt).toMatch(/future/);
    expect(errorsOf(validateDecision(accept({ signedAt: datetimeLocalValue(new Date(2026, 9, 29, 10, 0)) }), ctx())).signedAt).toMatch(
      /more than a day before/
    );
    expect(validateDecision(accept({ signedAt: datetimeLocalValue(new Date(2026, 9, 30, 11, 0)) }), ctx()).ok, "the day before").toBe(true);
    expect(validateDecision(accept({ paperFormRef: "" }), ctx()).ok, "the paper reference is optional").toBe(true);
    expect(errorsOf(validateDecision(accept({ signerType: "" }), ctx())).signerType).toBeTruthy();
    expect(errorsOf(validateDecision(accept({ decision: "maybe" }), ctx())).decision).toBeTruthy();
  });

  test("declined needs its reason; a form on a replaced wording is refused", () => {
    const decline = accept({ decision: "decline", declineReason: "" });
    expect(errorsOf(validateDecision(decline, ctx())).declineReason).toMatch(/reason/);
    const ok = validateDecision({ ...decline, declineReason: "Wishes to discuss with family first" }, ctx());
    expect(ok.ok && ok.value).toEqual({ decision: "decline", declineReason: "Wishes to discuss with family first" });
    expect(errorsOf(validateDecision(accept({ version: "general-v0" }), ctx())).version).toMatch(/wording has changed/);
    expect(errorsOf(validateDecision(accept(), { ...ctx(), consentVersion: "general-v0" })).version).toMatch(/wording has changed/);
  });

  test("revocation needs its reason and who asked for it (OD-21)", () => {
    expect(validateRevocation({ reason: "Patient asked", signerName: "Meenakshi Raghavan" }).ok).toBe(true);
    const none = validateRevocation({ reason: "", signerName: "" });
    expect(none.ok).toBe(false);
    if (!none.ok) expect(Object.keys(none.errors)).toEqual(["reason", "signerName"]);
  });
});

test.describe("who may do what (OD-2, OD-2b, OD-12, OD-14)", () => {
  const CONSENT_ACTIONS = ["createGeneralConsent", "recordGeneralConsentDecision", "revokeGeneralConsent", "reconsentGeneral"] as const;

  test("the front desk, doctors and nurses record; the administrator and medical records read and print only", () => {
    for (const a of CONSENT_ACTIONS) {
      expect([...ACTION_ROLES[a]].sort(), a).toEqual(["doctor", "front_desk", "nurse"]);
      expect((CLINICAL_ACTIONS as readonly string[]).includes(a), `${a} is clinical`).toBe(true);
      expect(ADMIN_REFUSED.has(a), `${a}: the administrator is refused (OD-2b)`).toBe(true);
      for (const role of ROLES) expect(canAct(role, a), `${role} ${a}`).toBe(["front_desk", "doctor", "nurse"].includes(role));
    }
    expect([...ACTION_ROLES.recordConsentPrinted].sort()).toEqual(["doctor", "front_desk", "mrd", "nurse"]);
    expect(ADMIN_REFUSED.has("recordConsentPrinted"), "printing is not clinical").toBe(false);
    for (const role of ROLES) expect(canAct(role, "recordConsentPrinted"), role).toBe((CONSENT_PRINT_ROLES as readonly string[]).includes(role));
  });

  test("consent screens, forms and printed forms open for exactly their roles", () => {
    expect([...CONSENT_PRINT_ROLES].sort()).toEqual(["admin", "doctor", "front_desk", "mrd", "nurse"]);
    expect([...CONSENT_VIEW_ROLES].sort()).toEqual(["admin", "doctor", "front_desk", "mrd", "nurse"]);
    expect(ACTION_SCREENS.find((s) => s.pattern.test("/patients/7/consents/general/new"))?.action).toBe("createGeneralConsent");
    for (const role of ROLES) {
      const views = (CONSENT_VIEW_ROLES as readonly string[]).includes(role);
      expect(canAccess(role, "/consents/general/12"), `${role} opens a consent`).toBe(views);
      expect(canAccess(role, "/print/consent-general/12"), `${role} prints a consent`).toBe((CONSENT_PRINT_ROLES as readonly string[]).includes(role));
      expect(canAccess(role, "/patients/7/consents/general/new"), `${role} opens New General Consent`).toBe(canAct(role, "createGeneralConsent"));
      expect(consentTabSections(role).generalConsent, `${role}: the general consent section`).toBe(views);
      expect(canSeeConsentTab(role), `${role}: the Consents & History tab`).toBe(views);
    }
    // The other printed documents are unchanged: any signed-in role prints them; a bill, its own roles.
    expect(canAccess("lab", "/print/prescription/5")).toBe(true);
    expect(canAccess("front_desk", "/print/bill/5")).toBe(false);
    // Lab, radiology, billing and insurance never see the tab (OD-12).
    for (const role of ["lab", "radiology", "billing", "insurance"] as const) expect(canSeeConsentTab(role), role).toBe(false);
  });
});

test("OD-12b: the History tab is not shown to the lab, radiology, billing or insurance desks", () => {
  expect([...RECORD_HISTORY_ROLES].sort()).toEqual(["admin", "doctor", "front_desk", "mrd", "nurse", "pharmacy"]);
  for (const role of ROLES) expect(canSeeRecordHistory(role), role).toBe(!["lab", "radiology", "billing", "insurance"].includes(role));
  const record = read("src/app/(app)/patients/[id]/page.tsx");
  expect(record, "its data is read only for a role shown it").toMatch(/const history = canSeeRecordHistory\(me\.role\)\s*\? \(await auditEntries/);
});

test.describe("the actions and pages, in the source", () => {
  const ACTIONS = read("src/app/actions/consents.ts");
  const body = (name: string) => {
    const from = ACTIONS.indexOf(`export async function ${name}(`);
    expect(from, name).toBeGreaterThan(-1);
    const rest = ACTIONS.slice(from + 10);
    const next = rest.indexOf("\nexport async function");
    return ACTIONS.slice(from, next === -1 ? undefined : from + 10 + next);
  };

  test("every write: role check first, the one-time token claimed before the first write, its event and its audit row in the same transaction", () => {
    for (const name of ["createGeneralConsent", "recordGeneralConsentDecision", "revokeGeneralConsent", "reconsentGeneral"]) {
      const b = body(name);
      expect(b, name).toMatch(new RegExp(`^export async function ${name}\\(fd: FormData\\) \\{\\n  const user = await authorize\\(\\["front_desk", "doctor", "nurse"\\], "${name}"\\);`));
      expect(b, name).toContain(`submissionOf(fd, "${name}", user.id)`);
      expect(b, name).toContain("db.transaction(");
      const claim = b.indexOf("await claimSubmission(tx, sent);");
      expect(claim, `${name} claims its token`).toBeGreaterThan(-1);
      const firstWrite = b.search(/\.(insert|update)\((generalConsent|consentEvent|auditLog)\)/);
      expect(firstWrite, `${name}: the first write comes after the claim`).toBeGreaterThan(claim);
      expect(b, `${name} writes a consent_event`).toContain("tx.insert(consentEvent)");
      expect(b, `${name} writes its audit row on the transaction`).toContain("tx.insert(auditLog)");
      expect(b, `${name}: never through recordAudit (its own connection)`).not.toContain("recordAudit(");
      expect(b, `${name} locks what it decides on`).toMatch(/\.for\("update"\)|lockConsent\(tx,/);
    }
    // The patient a form was opened for is the consent's own, checked under the lock.
    for (const name of ["recordGeneralConsentDecision", "revokeGeneralConsent", "reconsentGeneral"]) {
      expect(body(name), name).toMatch(/row\.patientId !== patientId|old\.patientId !== patientId/);
    }
    // Nothing is ever deleted.
    expect(ACTIONS).not.toMatch(/\.delete\(/);
  });

  test("a print is logged by the Print button's action, never by opening the print page (OD-13)", () => {
    const b = body("recordConsentPrinted");
    expect(b).toMatch(/^export async function recordConsentPrinted\(fd: FormData\) \{\n  const user = await authorize\(\["front_desk", "doctor", "nurse", "mrd"\]\);/);
    expect(b).toContain('event: "printed"');
    expect(b).toContain("fromStatus: row.status,\n        toStatus: row.status,");
    const print = read("src/app/(print)/print/consent-general/[id]/page.tsx");
    expect(print).toContain("await requirePageAccess();");
    expect(print, "the page hands the action to the Print button").toMatch(/<RecordPrint action=\{recordConsentPrinted\}/);
    expect(print, "and never calls it").not.toMatch(/recordConsentPrinted\(/);
    expect(print, "and writes nothing itself").not.toMatch(/\.insert\(|\.update\(|db\.transaction/);
    expect(print).toContain("notFound()");
    const button = read("src/components/print-button.tsx");
    expect(button).toContain("printWithRecord()");
  });

  test("the record reads the tab's data only for a role shown it, and only on that tab", () => {
    const record = read("src/app/(app)/patients/[id]/page.tsx");
    expect(record).toMatch(/tab === "consents" && consentSections\.generalConsent \? await generalConsentsOf\(p\.id\) : \[\]/);
    expect(record).toMatch(/\{ key: "surgeries"[^\n]*\n\s*\{ key: "consents", label: "Consents & History"[^\n]*\n\s*\{ key: "documents"/);
  });

  test("migration 0017 holds the same statuses and the same complete scope as the code", () => {
    const sql = read("drizzle/0017_consents_patient_history.sql");
    const statuses = /"general_consent_status_check" CHECK \("status" IN \(([^)]*)\)\)/.exec(sql)?.[1];
    expect(statuses?.split(",").map((s) => s.trim().replace(/'/g, ""))).toEqual([...CONSENT_STATUSES]);
    const scope = /"scope" @> '(\{[^']*\})'::jsonb/.exec(sql)?.[1];
    expect(JSON.parse(scope!)).toEqual(FULL_SCOPE);
  });
});

/* ── Procedure consent (Phase 3; OD-7, OD-10, OD-11, B5) ───────────────── */

test.describe("procedure consent rules (Phase 3)", () => {
  const SCHEDULED = { status: "scheduled", procedureName: "Laparoscopic cholecystectomy" };
  const FUTURE = new Date(2026, 10, 20, 10, 0);
  const PAST = new Date(2026, 9, 1, 10, 0);
  const pc = (over: Partial<{ status: ConsentStatus; validUntil: Date | null; consentVersion: string; procedureName: string; doctorSignedAt: Date | null }> = {}) => ({
    status: "accepted" as ConsentStatus,
    validUntil: FUTURE,
    consentVersion: PROCEDURE_CONSENT_ACK.version,
    procedureName: "Laparoscopic cholecystectomy",
    doctorSignedAt: null as Date | null,
    ...over,
  });

  test("the acknowledgement is a marked draft with a version id, for this procedure only; no em dash anywhere", () => {
    expect(PROCEDURE_CONSENT_ACK.version).toBe("procedure-v1-draft");
    expect(PROCEDURE_CONSENT_ACK.text.startsWith(DRAFT_MARK)).toBe(true);
    expect(PROCEDURE_CONSENT_ACK.text).toContain(PROCEDURE_CONSENT_ACK.version);
    expect(PROCEDURE_CONSENT_ACK.text).toMatch(/does not cover any other procedure, and a general consent does not cover this one/);
    expect(PROCEDURE_TEXT_FIELDS.map((f) => f.key)).toEqual(["purpose", "benefits", "risks", "alternatives"]);
    const strings = [
      PROCEDURE_CONSENT_ACK.text,
      ...Object.values(PROCEDURE_STATUS_LABEL),
      ...Object.values(PROCEDURE_MESSAGES),
      ...PROCEDURE_TEXT_FIELDS.flatMap((f) => [f.label, f.hint]),
      ...(["used", "surgery_cancelled", "pending", "expired"] as const).map((s) => procedurePrintWatermark(s, false) ?? ""),
      procedurePrintWatermark("accepted", true) ?? "",
    ];
    for (const s of strings) expect(s, s).not.toContain("—");
    expect(PROCEDURE_MESSAGES.procedureChanged).toBe("Procedure changed since consent – new consent needed");
  });

  test("OD-7: valid 30 days from the signature; used once the surgery is completed, never expired after that", () => {
    expect(PROCEDURE_VALIDITY_DAYS).toBe(30);
    expect(procedureValidUntil(new Date(2026, 9, 31, 10, 0)).getTime() - new Date(2026, 9, 31, 10, 0).getTime()).toBe(30 * 86_400_000);
    expect(procedureShownStatus(pc(), SCHEDULED, NOW)).toBe("accepted");
    expect(procedureShownStatus(pc({ validUntil: PAST }), SCHEDULED, NOW)).toBe("expired");
    expect(procedureShownStatus(pc({ validUntil: PAST }), { ...SCHEDULED, status: "completed" }, NOW), "used, not expired").toBe("used");
    expect(procedureShownStatus(pc(), { ...SCHEDULED, status: "cancelled" }, NOW)).toBe("surgery_cancelled");
    expect(procedureShownStatus(pc({ status: "pending", validUntil: null }), { ...SCHEDULED, status: "completed" }, NOW), "only an accepted one is used").toBe("pending");
    expect(procedureShownStatus(pc({ status: "revoked" }), SCHEDULED, NOW)).toBe("revoked");
    expect(PROCEDURE_STATUS_LABEL.used).toBe("Accepted – used");
    expect(PROCEDURE_STATUS_LABEL.surgery_cancelled).toBe("Accepted – surgery cancelled");
  });

  test("a changed procedure is not covered; the print never shows a non-valid consent clean", () => {
    expect(sameProcedure("Laparoscopic  cholecystectomy ", "laparoscopic cholecystectomy")).toBe(true);
    expect(procedureChanged(pc(), SCHEDULED)).toBe(false);
    expect(procedureChanged(pc(), { ...SCHEDULED, procedureName: "Open cholecystectomy" })).toBe(true);
    expect(procedurePrintWatermark("accepted", false)).toBeNull();
    expect(procedurePrintWatermark("used", false)).toBeNull();
    expect(procedurePrintWatermark("accepted", true)).toBe("PROCEDURE CHANGED – new consent needed");
    expect(procedurePrintWatermark("pending", true)).toBe("PROCEDURE CHANGED – new consent needed");
    expect(procedurePrintWatermark("pending", false)).toBe(PRINT_WATERMARK.pending);
    expect(procedurePrintWatermark("surgery_cancelled", false)).toBe("SURGERY CANCELLED – not valid");
    for (const s of ["revoked", "superseded", "expired", "declined"] as const) expect(procedurePrintWatermark(s, false)).toBe(PRINT_WATERMARK[s]);
  });

  test("written only for an open surgery; a new one replaces only a consent that no longer covers it", () => {
    expect(surgeryConsentRefusal({ status: "cancelled" })).toBe(PROCEDURE_MESSAGES.surgeryCancelled);
    expect(surgeryConsentRefusal({ status: "completed" })).toBe(PROCEDURE_MESSAGES.surgeryCompleted);
    expect(surgeryConsentRefusal({ status: "not_fit" })).toBe(PROCEDURE_MESSAGES.surgeryNotFit);
    for (const s of ["tentative", "under_review", "fit", "deferred", "investigations", "scheduled"]) {
      expect(surgeryConsentRefusal({ status: s }), s).toBeNull();
      expect(surgeryOpenForConsent({ status: s }), s).toBe(true);
    }
    expect(procedureReplaceable(pc(), SCHEDULED, NOW), "a valid accepted one stands").toBe(false);
    expect(procedureReplaceable(pc({ status: "pending", validUntil: null }), SCHEDULED, NOW), "a pending one stands").toBe(false);
    expect(procedureReplaceable(pc(), { ...SCHEDULED, procedureName: "Open cholecystectomy" }, NOW), "procedure changed").toBe(true);
    expect(procedureReplaceable(pc({ validUntil: PAST }), SCHEDULED, NOW), "expired").toBe(true);
    for (const s of ["declined", "revoked", "superseded"] as const) expect(procedureReplaceable(pc({ status: s }), SCHEDULED, NOW), s).toBe(true);
    expect(procedureReplaceable(pc({ status: "pending", validUntil: null, consentVersion: "procedure-v0" }), SCHEDULED, NOW), "old wording").toBe(true);
  });

  test("the doctor who wrote it or the surgery's surgeon signs it, before the patient's acceptance is recorded", () => {
    const pending = pc({ status: "pending", validUntil: null });
    expect(canSignProcedure(pending, SCHEDULED)).toBe(true);
    expect(canSignProcedure({ ...pending, doctorSignedAt: NOW }, SCHEDULED), "signed once").toBe(false);
    expect(canSignProcedure(pending, { ...SCHEDULED, status: "cancelled" })).toBe(false);
    expect(canSignProcedure(pending, { ...SCHEDULED, procedureName: "Open cholecystectomy" })).toBe(false);
    const row = { doctorUserId: 5 };
    const surgery = { surgeonId: 3 };
    expect(isProcedureSigner({ id: 5, role: "doctor", consultantId: 9 }, row, surgery), "the author").toBe(true);
    expect(isProcedureSigner({ id: 6, role: "doctor", consultantId: 3 }, row, surgery), "the surgeon").toBe(true);
    expect(isProcedureSigner({ id: 7, role: "doctor", consultantId: 4 }, row, surgery), "another doctor").toBe(false);
    expect(isProcedureSigner({ id: 5, role: "nurse", consultantId: null }, row, surgery), "not a doctor").toBe(false);
    expect(isProcedureSigner({ id: 8, role: "admin", consultantId: 3 }, row, surgery), "the administrator").toBe(false);
    expect(canRecordProcedureDecision(pending, SCHEDULED)).toBe(true);
    expect(canRecordProcedureDecision(pending, { ...SCHEDULED, status: "completed" })).toBe(false);
    expect(canRecordProcedureDecision(pending, { ...SCHEDULED, procedureName: "Open cholecystectomy" })).toBe(false);
    expect(canRecordProcedureDecision(pc(), SCHEDULED), "accepted already").toBe(false);
    expect(canRevokeProcedure(pc(), SCHEDULED, NOW)).toBe(true);
    expect(canRevokeProcedure(pc(), { ...SCHEDULED, status: "completed" }, NOW), "used").toBe(false);
    expect(canRevokeProcedure(pc({ validUntil: PAST }), SCHEDULED, NOW), "expired").toBe(false);
  });

  test("the doctor's explanation: purpose, benefits, risks and alternatives each required", () => {
    const fd = (over: Record<string, string> = {}) => {
      const f = new FormData();
      const base: Record<string, string> = {
        procedureName: "Laparoscopic cholecystectomy",
        purpose: "Remove the gall bladder",
        benefits: "Relief of pain",
        risks: "Bleeding, infection",
        alternatives: "Medical management",
        patientQuestions: "",
        answersGiven: "",
        ...over,
      };
      for (const [k, v] of Object.entries(base)) f.set(k, v);
      return f;
    };
    expect(validateProcedureContent(procedureContentInput(fd())).ok).toBe(true);
    for (const k of ["purpose", "benefits", "risks", "alternatives"]) {
      const r = validateProcedureContent(procedureContentInput(fd({ [k]: "   " })));
      expect(r.ok, k).toBe(false);
      if (!r.ok) expect(Object.keys(r.errors), k).toEqual([k]);
    }
    const long = validateProcedureContent(procedureContentInput(fd({ risks: "x".repeat(CLINICAL_TEXT_MAX + 1) })));
    expect(long.ok).toBe(false);
  });

  test("the patient's decision: explained, the same signing rules as a general consent, 30 days", () => {
    const input = (over: Partial<DecisionInput & { explained: string; interpreterName: string }> = {}) => ({
      ...accept({ version: PROCEDURE_CONSENT_ACK.version }),
      explained: "on",
      interpreterName: "",
      ...over,
    });
    const pctx = (age = 42) => ({ consentVersion: PROCEDURE_CONSENT_ACK.version, patientAge: age, createdAt: CREATED, now: NOW });
    const ok = validateProcedureDecision(input(), pctx());
    expect(ok.ok).toBe(true);
    if (ok.ok && ok.value.decision === "accept") {
      expect(ok.value.validUntil.getTime() - ok.value.signedAt.getTime()).toBe(30 * 86_400_000);
      expect(ok.value.interpreterName).toBeNull();
    }
    const errs = (r: ReturnType<typeof validateProcedureDecision>) => (r.ok ? {} : r.errors);
    expect(errs(validateProcedureDecision(input({ explained: "" }), pctx())).explained).toMatch(/explained the procedure/);
    expect(errs(validateProcedureDecision(input(), pctx(12))).signerType).toMatch(/Under 18, a guardian signs/);
    expect(errs(validateProcedureDecision(input({ witnessName: "meenakshi raghavan" }), pctx())).witnessName).toMatch(/someone other/);
    expect(errs(validateProcedureDecision(input({ version: GENERAL_CONSENT.version }), pctx())).version, "a general consent's form").toMatch(/wording has changed/);
    expect(errs(validateProcedureDecision(input({ decision: "decline", declineReason: "" }), pctx())).declineReason).toMatch(/reason/);
    const declined = validateProcedureDecision(input({ decision: "decline", declineReason: "Wants a second opinion" }), pctx());
    expect(declined.ok && declined.value).toEqual({ decision: "decline", declineReason: "Wants a second opinion" });
    expect(procedureConsentNo(42)).toBe("PC-000042");
  });

  test("B5: a doctor writes, signs and revokes; a doctor or a nurse records; the front desk sees no procedure consent", () => {
    for (const a of ["createProcedureConsent", "signProcedureConsent", "revokeProcedureConsent"] as const) {
      expect([...ACTION_ROLES[a]], a).toEqual(["doctor"]);
    }
    expect([...ACTION_ROLES.recordProcedureConsentDecision].sort()).toEqual(["doctor", "nurse"]);
    for (const a of ["createProcedureConsent", "signProcedureConsent", "recordProcedureConsentDecision", "revokeProcedureConsent"] as const) {
      expect((CLINICAL_ACTIONS as readonly string[]).includes(a), a).toBe(true);
      expect(ADMIN_REFUSED.has(a), `${a}: the administrator is refused`).toBe(true);
      expect(canAct("admin", a), a).toBe(false);
    }
    expect([...PROCEDURE_CONSENT_ROLES].sort()).toEqual(["admin", "doctor", "mrd", "nurse"]);
    expect([...PROCEDURE_CONSENT_PRINT_ROLES].sort()).toEqual(["admin", "doctor", "mrd", "nurse"]);
    expect(ACTION_SCREENS.find((s) => s.pattern.test("/patients/7/consents/procedure/new"))?.action).toBe("createProcedureConsent");
    for (const role of ROLES) {
      const views = (PROCEDURE_CONSENT_ROLES as readonly string[]).includes(role);
      expect(canAccess(role, "/consents/procedure/12"), `${role} opens a procedure consent`).toBe(views);
      expect(canAccess(role, "/print/consent-procedure/12"), `${role} prints one`).toBe(views);
      expect(canAccess(role, "/patients/7/consents/procedure/new"), `${role} opens New Procedure Consent`).toBe(role === "doctor");
      expect(consentTabSections(role).procedureConsent, `${role}: the procedure consent section`).toBe(views);
    }
    // The general consent's print rule is unchanged for the front desk.
    expect(canAccess("front_desk", "/print/consent-general/12")).toBe(true);
  });

  test("a general consent can never stand in for a procedure consent (OD-11)", () => {
    expect(Object.keys(getTableColumns(generalConsent)), "a general consent names no surgery").not.toContain("surgeryId");
    expect(getTableColumns(procedureConsent).surgeryId.notNull).toBe(true);
    const sql = read("drizzle/0017_consents_patient_history.sql");
    expect(sql).toMatch(/"surgery_id" integer NOT NULL,/);
    expect(sql).toMatch(/"procedure_consent_surgery_patient_fk"\s+FOREIGN KEY \("surgery_id", "patient_id"\) REFERENCES "public"\."surgery"\("id", "patient_id"\)/);
    // OD-10: the surgery's moves never read a consent (informational only).
    expect(read("src/app/actions/surgery.ts")).not.toMatch(/procedureConsent|procedure_consent/);
  });

  test("procedure writes: role check first, the token claimed before the first write, the surgery re-read for the patient, event and audit row in the transaction", () => {
    const ACTIONS = read("src/app/actions/consents.ts");
    const body = (name: string) => {
      const from = ACTIONS.indexOf(`export async function ${name}(`);
      expect(from, name).toBeGreaterThan(-1);
      const rest = ACTIONS.slice(from + 10);
      const next = rest.indexOf("\nexport async function");
      return ACTIONS.slice(from, next === -1 ? undefined : from + 10 + next);
    };
    const roles: Record<string, string> = {
      createProcedureConsent: '["doctor"]',
      signProcedureConsent: '["doctor"]',
      recordProcedureConsentDecision: '["doctor", "nurse"]',
      revokeProcedureConsent: '["doctor"]',
    };
    for (const [name, r] of Object.entries(roles)) {
      const b = body(name);
      expect(b.split("\n")[1], name).toBe(`  const user = await authorize(${r}, "${name}");`);
      expect(b, name).toContain(`submissionOf(fd, "${name}", user.id)`);
      const claim = b.indexOf("await claimSubmission(tx, sent);");
      expect(claim, name).toBeGreaterThan(-1);
      const firstWrite = b.search(/\.(insert|update)\((procedureConsent|consentEvent|auditLog)\)/);
      expect(firstWrite, `${name}: the first write comes after the claim`).toBeGreaterThan(claim);
      expect(b, name).toContain("tx.insert(consentEvent)");
      expect(b, name).toContain("tx.insert(auditLog)");
      expect(b, name).not.toContain("recordAudit(");
    }
    expect(body("createProcedureConsent")).toContain("s.patientId !== patientId");
    for (const name of ["signProcedureConsent", "recordProcedureConsentDecision", "revokeProcedureConsent"]) {
      expect(body(name), name).toContain("locked.row.patientId !== patientId || locked.surgery.patientId !== patientId");
    }
    expect(body("recordProcedureConsentDecision")).toContain("PROCEDURE_MESSAGES.doctorNotSigned");
    expect(body("signProcedureConsent")).toContain("isProcedureSigner(user, row, s)");

    const print = read("src/app/(print)/print/consent-procedure/[id]/page.tsx");
    expect(print).toContain("await requirePageAccess();");
    expect(print).toMatch(/<RecordPrint action=\{recordConsentPrinted\} fields=\{\{ kind: "procedure"/);
    expect(print).not.toMatch(/\.insert\(|\.update\(|db\.transaction|recordConsentPrinted\(/);
    expect(print).toContain("notFound()");
    const record = read("src/app/(app)/patients/[id]/page.tsx");
    expect(record).toMatch(/tab === "consents" && consentSections\.procedureConsent \? await procedureConsentsOf\(p\.id\) : \[\]/);
    const surgeryPage = read("src/app/(app)/surgeries/[id]/page.tsx");
    expect(surgeryPage).toMatch(/showsConsent \? procedureConsentsForSurgery\(s\.id\) : Promise\.resolve\(\[\]\)/);
  });
});
