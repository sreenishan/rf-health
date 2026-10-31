import { expect, test } from "@playwright/test";
import {
  LEGACY_LABEL,
  allergySummary,
  coversRegistrationText,
  bannerLine,
  canRefuteAllergy,
  canVerifyAllergy,
  isMaterialAllergyChange,
  legacyAllergyRow,
  onBanner,
  substanceKey,
  validateAllergy,
  validateHistoryReason,
  verificationAfterEdit,
  verificationLabel,
  type AllergyInput,
  type AllergyRowLike,
} from "../src/lib/allergy-list";
import {
  isMaterialMedicationChange,
  medicationKey,
  medicationLine,
  medicationVerificationLabel,
  sameCurrentMedication,
  validateDiscontinue,
  validateMedication,
  type MedicationInput,
} from "../src/lib/medication-history";
import { ACTION_SCREENS, canAccess, consentTabSections, canSeeConsentTab } from "../src/lib/access";
import { ACTION_ROLES, ADMIN_REFUSED, canAct } from "../src/lib/action-roles";

/**
 * The allergy list and medication history rules (consents plan, Phase 5, B3,
 * B6 and the critic's allergy cases; owner approval of 31 Oct 2026), checked
 * without a browser: the de-duplication key, the labels (an unverified
 * allergy is never labelled verified), the merge of the rows with the
 * registration text (OD-8), the verification reset on a material edit, the
 * validators, and who may see and do what (B5). Pure functions only; nothing
 * is read from or written to the database.
 */

const NOW = new Date("2026-10-31T10:00:00+05:30");

function row(over: Partial<AllergyRowLike> & { id: number; substance: string }): AllergyRowLike {
  return {
    allergyType: "drug",
    reaction: null,
    severity: "unknown",
    status: "active",
    source: "patient",
    verification: "unverified",
    verifiedByName: null,
    legacyTextSnapshot: null,
    ...over,
  };
}

const allergy = (over: Partial<AllergyInput> = {}): AllergyInput => ({
  allergyType: "drug",
  substance: "Penicillin",
  reaction: "Rash",
  severity: "moderate",
  onsetDate: "",
  source: "patient",
  reportedByName: "",
  notes: "",
  ...over,
});

const medicine = (over: Partial<MedicationInput> = {}): MedicationInput => ({
  drugName: "Metformin",
  dose: "500 mg",
  frequency: "Twice daily",
  route: "oral",
  startDate: "2024-01-10",
  endDate: "",
  prescriberText: "Dr. Kavitha, Apollo Clinic",
  source: "patient",
  ...over,
});

/* ── De-duplication ─────────────────────────────────────────────────────── */

test("the substance key ignores case and spacing, and nothing else", () => {
  expect(substanceKey("  Penicillin   G ")).toBe("penicillin g");
  expect(substanceKey("PENICILLIN G")).toBe(substanceKey("penicillin\tg"));
  expect(substanceKey("Penicillin")).not.toBe(substanceKey("Penicillins"));
  expect(substanceKey("Amoxicillin")).not.toBe(substanceKey("Ampicillin"));
});

/* ── Labels: unverified is never shown as verified ──────────────────────── */

test("every unverified label says not verified and names who reported it; only a verified row says Verified by", () => {
  for (const source of ["patient", "guardian", "staff_observed", "legacy_registration"] as const) {
    const label = verificationLabel({ verification: "unverified", source, verifiedByName: "Dr. Ramesh Varma" });
    expect(label, source).toMatch(/– not verified$/);
    expect(label, source).not.toMatch(/Verified by/);
    expect(label, source).not.toContain("Dr. Ramesh Varma");
  }
  expect(verificationLabel({ verification: "unverified", source: "patient" })).toBe("Patient-reported – not verified");
  expect(verificationLabel({ verification: "unverified", source: "legacy_registration" })).toBe(LEGACY_LABEL);
  expect(LEGACY_LABEL).toBe("Recorded at registration – not verified");
  expect(verificationLabel({ verification: "verified", source: "patient", verifiedByName: "Dr. Ramesh Varma" })).toBe("Verified by Dr. Ramesh Varma");
  expect(verificationLabel({ verification: "refuted", source: "patient", verifiedByName: "Dr. Ramesh Varma" })).toBe("Refuted by Dr. Ramesh Varma");
  // The medication list says the same.
  expect(medicationVerificationLabel({ verification: "unverified", source: "guardian" })).toMatch(/– not verified$/);
  expect(medicationVerificationLabel({ verification: "verified", source: "patient", verifiedByName: "Dr. Anitha Reddy" })).toContain("Dr. Anitha Reddy");
});

/* ── The banner: rows merged with the registration text (B6) ────────────── */

test("the registration text alone: shown, labelled, never verified", () => {
  const s = allergySummary([], "NKDA but penicillin rash");
  expect(s.state).toBe("recorded");
  expect(s.items).toEqual([]);
  expect(s.legacy).toEqual({ text: "NKDA but penicillin rash", label: LEGACY_LABEL });
  expect(allergySummary([], "Nil known")).toEqual({ state: "none-known", items: [], legacy: null });
  expect(allergySummary([], "  ")).toEqual({ state: "not-recorded", items: [], legacy: null });
  expect(allergySummary([], null).state).toBe("not-recorded");
  expect(legacyAllergyRow("Sulpha drugs")?.label).toBe(LEGACY_LABEL);
  expect(legacyAllergyRow("NKDA")).toBeNull();
});

test("any active row makes the banner red, whatever the registration text says; Nil known only with no row on it", () => {
  const pen = row({ id: 1, substance: "Penicillin", reaction: "rash", severity: "severe" });
  for (const text of ["Nil known", "", null, "NKDA"]) {
    const s = allergySummary([pen], text);
    expect(s.state, String(text)).toBe("recorded");
    expect(s.items.map((i) => i.substance)).toEqual(["Penicillin"]);
    expect(s.legacy, "a none-phrase is not shown as an allergy").toBeNull();
  }
  expect(allergySummary([pen], "Sulpha drugs").legacy?.text).toBe("Sulpha drugs");
  expect(allergySummary([pen], "Nil known").items[0].label).toBe("Patient-reported – not verified");
  expect(bannerLine(allergySummary([pen], null).items[0])).toBe("Penicillin (rash, severe) – Patient-reported – not verified");
});

test("refuted, entered-in-error and no longer active rows are never on the banner", () => {
  const rows = [
    row({ id: 1, substance: "Peanuts", verification: "refuted", verifiedByName: "Dr. X" }),
    row({ id: 2, substance: "Latex", status: "entered_in_error" }),
    row({ id: 3, substance: "Egg", status: "inactive" }),
  ];
  for (const r of rows) expect(onBanner(r), r.substance).toBe(false);
  expect(allergySummary(rows, "Nil known")).toEqual({ state: "none-known", items: [], legacy: null });
  expect(allergySummary(rows, "").state).toBe("not-recorded");
  // A verified active row is on it, labelled with the doctor.
  const s = allergySummary([...rows, row({ id: 4, substance: "Aspirin", verification: "verified", verifiedByName: "Dr. Ramesh Varma" })], "");
  expect(s.items.map((i) => [i.substance, i.label])).toEqual([["Aspirin", "Verified by Dr. Ramesh Varma"]]);
});

test("the most severe allergy is listed first", () => {
  const s = allergySummary(
    [
      row({ id: 1, substance: "Dust", severity: "mild" }),
      row({ id: 2, substance: "Penicillin", severity: "life_threatening" }),
      row({ id: 3, substance: "Sulfa", severity: "unknown" }),
      row({ id: 4, substance: "Ibuprofen", severity: "severe" }),
    ],
    ""
  );
  expect(s.items.map((i) => i.substance)).toEqual(["Penicillin", "Ibuprofen", "Dust", "Sulfa"]);
});

test("converting the registration text hides it only while the conversion is on the banner and the text is unchanged", () => {
  const converted = row({ id: 7, substance: "Sulpha drugs", source: "legacy_registration", legacyTextSnapshot: "Sulpha drugs" });
  // Converted from exactly this text: shown once, as the row, with the registration label.
  let s = allergySummary([converted], "Sulpha drugs");
  expect(s.legacy).toBeNull();
  expect(s.items.map((i) => i.label)).toEqual([LEGACY_LABEL]);
  // The front desk changed the text later: it shows again.
  s = allergySummary([converted], "Sulpha drugs, latex");
  expect(s.legacy?.text).toBe("Sulpha drugs, latex");
  // A conversion of different text never hides the text.
  expect(allergySummary([{ ...converted, legacyTextSnapshot: "Sulpha" }], "Sulpha drugs").legacy?.text).toBe("Sulpha drugs");
  // The conversion refuted or entered in error: the text shows again, never verified.
  for (const off of [{ verification: "refuted" as const }, { status: "entered_in_error" as const }, { status: "inactive" as const }]) {
    const t = allergySummary([{ ...converted, ...off }], "Sulpha drugs");
    expect(t.legacy, JSON.stringify(off)).toEqual({ text: "Sulpha drugs", label: LEGACY_LABEL });
    expect(t.state).toBe("recorded");
  }
  // A verified conversion: the row says Verified by; the unchanged text is not shown twice.
  s = allergySummary([{ ...converted, verification: "verified", verifiedByName: "Dr. Anitha Reddy" }], " Sulpha drugs ");
  expect(s.legacy).toBeNull();
  expect(s.items[0].label).toBe("Verified by Dr. Anitha Reddy");
});

test("a registration text that names several allergies is never hidden by a row for one of them", () => {
  // "Sulpha, latex" converted as "Sulpha": latex must stay on the banner (the registration text shows).
  const part = row({ id: 8, substance: "Sulpha", source: "legacy_registration", legacyTextSnapshot: "Sulpha, latex" });
  let s = allergySummary([part], "Sulpha, latex");
  expect(s.legacy).toEqual({ text: "Sulpha, latex", label: LEGACY_LABEL });
  expect(s.items.map((i) => i.substance)).toEqual(["Sulpha"]);
  expect(coversRegistrationText(part, "Sulpha, latex")).toBe(false);
  // Converted whole, the text is shown once; spacing and case of the substance do not matter.
  const whole = { ...part, substance: "  sulpha,   LATEX " };
  expect(coversRegistrationText(whole, "Sulpha, latex")).toBe(true);
  expect(allergySummary([whole], "Sulpha, latex").legacy).toBeNull();
  // A later edit of the converted row's substance un-converts it: the text shows again.
  s = allergySummary([{ ...whole, substance: "Sulpha" }], "Sulpha, latex");
  expect(s.legacy?.text).toBe("Sulpha, latex");
  // Only a conversion of the registration text counts.
  expect(coversRegistrationText({ ...whole, source: "patient" }, "Sulpha, latex")).toBe(false);
});

/* ── Editing and verification ───────────────────────────────────────────── */

test("a material edit resets verification unless a doctor ticks Verified now; a note does not", () => {
  const before = { substance: "Penicillin", allergyType: "drug", severity: "mild", reaction: "rash" };
  expect(isMaterialAllergyChange(before, { ...before })).toBe(false);
  expect(isMaterialAllergyChange(before, { ...before, substance: " penicillin " }), "case and spacing are not a change").toBe(false);
  expect(isMaterialAllergyChange(before, { ...before, substance: "Amoxicillin" })).toBe(true);
  expect(isMaterialAllergyChange(before, { ...before, allergyType: "food" })).toBe(true);
  expect(isMaterialAllergyChange(before, { ...before, severity: "severe" })).toBe(true);
  expect(isMaterialAllergyChange(before, { ...before, reaction: "anaphylaxis" })).toBe(true);
  expect(verificationAfterEdit("verified", true, false)).toBe("unverified");
  expect(verificationAfterEdit("refuted", true, false)).toBe("unverified");
  expect(verificationAfterEdit("verified", false, false)).toBe("verified");
  expect(verificationAfterEdit("verified", true, true)).toBe("verified");
  expect(verificationAfterEdit("unverified", false, false)).toBe("unverified");
  // Medicines: the name, dose, frequency or route.
  const med = { drugName: "Metformin", dose: "500 mg", frequency: "BD", route: "oral" };
  expect(isMaterialMedicationChange(med, { ...med })).toBe(false);
  expect(isMaterialMedicationChange(med, { ...med, dose: "1 g" })).toBe(true);
  expect(isMaterialMedicationChange(med, { ...med, route: null })).toBe(true);
  expect(isMaterialMedicationChange(med, { ...med, drugName: "METFORMIN" })).toBe(false);
});

test("a doctor verifies or refutes a row once; an entered-in-error row is closed", () => {
  expect(canVerifyAllergy({ status: "active", verification: "unverified" })).toBe(true);
  expect(canVerifyAllergy({ status: "active", verification: "verified" })).toBe(false);
  expect(canVerifyAllergy({ status: "active", verification: "refuted" })).toBe(true);
  expect(canRefuteAllergy({ status: "inactive", verification: "verified" })).toBe(true);
  expect(canRefuteAllergy({ status: "active", verification: "refuted" })).toBe(false);
  expect(canVerifyAllergy({ status: "entered_in_error", verification: "unverified" })).toBe(false);
  expect(canRefuteAllergy({ status: "entered_in_error", verification: "unverified" })).toBe(false);
});

/* ── Validators ─────────────────────────────────────────────────────────── */

test("the allergy form: type, substance, severity and reporter required; a guardian named; dates real and not ahead", () => {
  const ok = validateAllergy(allergy({ substance: "  Penicillin   G " }), NOW);
  expect(ok.ok && ok.value).toMatchObject({ substance: "Penicillin G", substanceKey: "penicillin g", reaction: "Rash", source: "patient" });
  const errs = (i: AllergyInput) => {
    const r = validateAllergy(i, NOW);
    return r.ok ? {} : r.errors;
  };
  expect(Object.keys(errs(allergy({ allergyType: "" })))).toEqual(["allergyType"]);
  expect(Object.keys(errs(allergy({ allergyType: "drugs" })))).toEqual(["allergyType"]);
  expect(Object.keys(errs(allergy({ substance: "   " })))).toEqual(["substance"]);
  expect(Object.keys(errs(allergy({ substance: "x".repeat(121) })))).toEqual(["substance"]);
  expect(Object.keys(errs(allergy({ severity: "" })))).toEqual(["severity"]);
  expect(Object.keys(errs(allergy({ source: "" })))).toEqual(["source"]);
  expect(Object.keys(errs(allergy({ source: "legacy_registration" }))), "only a doctor's conversion posts the registration source").toEqual(["source"]);
  expect(validateAllergy(allergy({ source: "legacy_registration" }), NOW, { allowLegacy: true }).ok).toBe(true);
  expect(Object.keys(errs(allergy({ source: "guardian" })))).toEqual(["reportedByName"]);
  expect(validateAllergy(allergy({ source: "guardian", reportedByName: "Meena (mother)" }), NOW).ok).toBe(true);
  expect(Object.keys(errs(allergy({ onsetDate: "2026-02-30" })))).toEqual(["onsetDate"]);
  expect(Object.keys(errs(allergy({ onsetDate: "2026-11-01" })))).toEqual(["onsetDate"]);
  expect(validateAllergy(allergy({ onsetDate: "2026-10-31" }), NOW).ok).toBe(true);
  expect(Object.keys(errs(allergy({ notes: "n".repeat(501) })))).toEqual(["notes"]);
  expect(validateHistoryReason("")).toMatch(/^Give/);
  expect(validateHistoryReason("r".repeat(501))).toMatch(/500/);
  expect(validateHistoryReason("Typing error")).toBeNull();
});

test("the medication form: the name and reporter required, dates in order, route from the list", () => {
  const ok = validateMedication(medicine(), NOW);
  expect(ok.ok).toBe(true);
  const errs = (i: MedicationInput) => {
    const r = validateMedication(i, NOW);
    return r.ok ? {} : r.errors;
  };
  expect(Object.keys(errs(medicine({ drugName: " " })))).toEqual(["drugName"]);
  expect(Object.keys(errs(medicine({ route: "nasal" })))).toEqual(["route"]);
  expect(validateMedication(medicine({ route: "" }), NOW).ok, "the route may be unknown").toBe(true);
  expect(Object.keys(errs(medicine({ startDate: "2026-12-01" })))).toEqual(["startDate"]);
  expect(Object.keys(errs(medicine({ endDate: "2023-12-31" })))).toEqual(["endDate"]);
  expect(Object.keys(errs(medicine({ source: "doctor" })))).toEqual(["source"]);
  expect(medicationLine({ drugName: "Metformin", dose: "500 mg", frequency: "Twice daily", route: "oral" })).toBe("Metformin 500 mg, Twice daily, Oral");
  expect(medicationLine({ drugName: "Aspirin", dose: null, frequency: null, route: null })).toBe("Aspirin");
});

test("discontinuing needs a reason; the date is today when blank, never ahead or before the start", () => {
  const r = validateDiscontinue({ reason: "", endDate: "" }, { startDate: null }, NOW);
  expect(r.ok).toBe(false);
  const t = validateDiscontinue({ reason: "Stopped by the cardiologist", endDate: "" }, { startDate: "2024-01-10" }, NOW);
  expect(t.ok && t.value.endDate).toBe("2026-10-31");
  expect(validateDiscontinue({ reason: "x", endDate: "2026-11-02" }, { startDate: null }, NOW).ok).toBe(false);
  expect(validateDiscontinue({ reason: "x", endDate: "2023-01-01" }, { startDate: "2024-01-10" }, NOW).ok).toBe(false);
});

test("the soft duplicate: the same medicine on the current list, by name, case and spacing aside", () => {
  const rows = [
    { id: 1, drugName: "Metformin", status: "current" as const },
    { id: 2, drugName: "Atorvastatin", status: "discontinued" as const },
  ];
  expect(sameCurrentMedication(" metformin ", rows)?.id).toBe(1);
  expect(sameCurrentMedication("Atorvastatin", rows), "a discontinued one is no duplicate").toBeUndefined();
  expect(sameCurrentMedication("Metformin", rows, 1), "a row is no duplicate of itself").toBeUndefined();
  expect(medicationKey("Metformin  SR")).toBe("metformin sr");
});

/* ── Who may see and do what (B5, OD-9, OD-12) ──────────────────────────── */

const ALLERGY_ACTIONS = ["addAllergy", "updateAllergy", "markAllergyEnteredInError", "addMedicationHistory", "updateMedicationHistory", "discontinueMedication", "markMedicationEnteredInError"] as const;
const DOCTOR_ONLY = ["verifyAllergy", "refuteAllergy", "verifyMedication"] as const;

test("the front desk, doctors and nurses record; only a doctor verifies; the administrator and everyone else are refused", () => {
  for (const a of ALLERGY_ACTIONS) {
    expect([...ACTION_ROLES[a]].sort(), a).toEqual(["doctor", "front_desk", "nurse"]);
    expect(ADMIN_REFUSED.has(a), a).toBe(true);
  }
  for (const a of DOCTOR_ONLY) {
    expect([...ACTION_ROLES[a]], a).toEqual(["doctor"]);
    expect(ADMIN_REFUSED.has(a), a).toBe(true);
    for (const r of ["front_desk", "nurse", "pharmacy", "admin", "mrd"]) expect(canAct(r, a), `${r} ${a}`).toBe(false);
  }
  expect(ACTION_SCREENS.find((s) => s.pattern.test("/patients/4/allergies/new"))?.action).toBe("addAllergy");
  expect(ACTION_SCREENS.find((s) => s.pattern.test("/patients/4/medications/new"))?.action).toBe("addMedicationHistory");
});

test("the tab's sections: pharmacy sees the allergy list and the medication history only; medical records the medicines; the lab and billing none", () => {
  // Phase 7 added the report delivery section (B5): pharmacy is not shown it either.
  expect(consentTabSections("pharmacy")).toEqual({
    allergies: true,
    medications: true,
    generalConsent: false,
    procedureConsent: false,
    valuables: false,
    reportDelivery: false,
  });
  expect(consentTabSections("mrd")).toMatchObject({ allergies: false, medications: true, generalConsent: true });
  for (const r of ["front_desk", "doctor", "nurse", "admin"]) expect(consentTabSections(r), r).toMatchObject({ allergies: true, medications: true });
  for (const r of ["lab", "radiology", "billing", "insurance"]) {
    expect(canSeeConsentTab(r), r).toBe(false);
    for (const path of ["/allergies/1", "/medications/1", "/patients/1/allergies/new", "/patients/1/medications/new"]) {
      expect(canAccess(r, path), `${r} ${path}`).toBe(false);
    }
  }
  expect(canAccess("pharmacy", "/allergies/1")).toBe(true);
  expect(canAccess("pharmacy", "/patients/1/allergies/new")).toBe(false);
  expect(canAccess("mrd", "/allergies/1")).toBe(false);
  expect(canAccess("mrd", "/medications/1")).toBe(true);
  expect(canAccess("admin", "/allergies/1")).toBe(true);
  expect(canAccess("admin", "/patients/1/allergies/new")).toBe(false);
});
