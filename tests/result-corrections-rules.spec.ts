import { expect, test } from "@playwright/test";
import { templateFor, type Flag } from "../src/app/(app)/lab/_lib/analytes";
import { ADDENDUM_REASONS, LAB_CORRECTION_REASONS } from "../src/lib/constants";
import {
  ADDENDUM_TEXT_MAX,
  AFTER_RELEASE,
  BEFORE_RELEASE,
  CORRECTION_NOTE_MAX,
  addendumInputRefusal,
  addendumRefusal,
  alreadyApplied,
  basisOf,
  correctionInputRefusal,
  historyByResult,
  labRevisionRefusal,
  labRevisionStage,
  planLabRevision,
  sameValue,
  type StoredValue,
} from "../src/lib/result-corrections";

/**
 * GAP-008, checked without a browser: which change a lab order allows in
 * which state (correction before release, amendment after), the server's check
 * on the values (the rules of first entry, a real change, nothing removed),
 * the flag recomputed for the new value, the history that makes a value
 * "Amended" with its original, the double-submission guard, and when a
 * radiology report takes an addendum. The rules are in
 * src/lib/result-corrections.ts; the screens and the actions are driven in
 * result-corrections.spec.ts.
 *
 * Pure functions only; nothing is read from or written to the demo.
 */

const RBS = templateFor("Random Blood Sugar (RBS)").analytes;
const GROUPING = templateFor("Blood Grouping & Rh Typing").analytes;
const CULTURE = templateFor("Blood Culture & Sensitivity").analytes;
const CBP = templateFor("Complete Blood Picture (CBP)").analytes;

/** The values on record, by analyte name, as the action reads them. */
function onRecord(values: Record<string, [string, Flag]>): Map<string, StoredValue> {
  return new Map(Object.entries(values).map(([name, [value, flag]], i) => [name, { resultId: 100 + i, value, flag }]));
}

/** Post new values by analyte name, as the form's `c_<i>` fields would. */
function post(analytes: ReturnType<typeof templateFor>["analytes"], byName: Record<string, string>) {
  return (i: number) => byName[analytes[i].name] ?? "";
}

test.describe("which change the order allows", () => {
  test("nothing entered: neither a correction nor an amendment", () => {
    const s = { entered: false, released: false };
    expect(labRevisionStage(s)).toBeNull();
    expect(labRevisionRefusal(BEFORE_RELEASE, s)).toMatch(/^Nothing was saved\. No results have been entered/);
    expect(labRevisionRefusal(AFTER_RELEASE, s)).toMatch(/^Nothing was saved\. No results have been entered/);
  });

  test("entered, not released: a correction, and an amendment is refused", () => {
    const s = { entered: true, released: false };
    expect(labRevisionStage(s)).toBe(BEFORE_RELEASE);
    expect(labRevisionRefusal(BEFORE_RELEASE, s)).toBeNull();
    expect(labRevisionRefusal(AFTER_RELEASE, s)).toMatch(/not been released yet: correct the value before release/);
  });

  test("released: an amendment, and a correction is refused (it must be amended)", () => {
    const s = { entered: true, released: true };
    expect(labRevisionStage(s)).toBe(AFTER_RELEASE);
    expect(labRevisionRefusal(AFTER_RELEASE, s)).toBeNull();
    expect(labRevisionRefusal(BEFORE_RELEASE, s)).toMatch(/already been released.*amend the released result instead/);
  });
});

test.describe("reason and note", () => {
  test("every listed reason is accepted; none, or one off the list, is refused", () => {
    for (const r of LAB_CORRECTION_REASONS) expect(correctionInputRefusal(r, "")).toBeNull();
    expect(correctionInputRefusal("", "")).toBe("Nothing was saved. Choose the reason for the change from the list.");
    expect(correctionInputRefusal("Clerk changed mind", "")).toMatch(/Choose the reason/);
    expect(correctionInputRefusal("transcription error", "")).toMatch(/Choose the reason/);
  });

  test(`a note up to ${CORRECTION_NOTE_MAX} characters is kept; a longer one is refused, never cut`, () => {
    expect(correctionInputRefusal(LAB_CORRECTION_REASONS[0], "x".repeat(CORRECTION_NOTE_MAX))).toBeNull();
    expect(correctionInputRefusal(LAB_CORRECTION_REASONS[0], "x".repeat(CORRECTION_NOTE_MAX + 1))).toMatch(
      /Keep the note to 300 characters/
    );
  });
});

test.describe("the values posted", () => {
  const rbs = onRecord({ "Blood Glucose, Random": ["126", "normal"] });

  test("nothing posted is refused: a blank box means 'leave it'", () => {
    const r = planLabRevision(RBS, rbs, () => "", "F");
    expect(r).toEqual({ ok: false, error: "Nothing was saved. Enter the corrected value for at least one analyte." });
  });

  test("the value already on record is not a change, however it is written", () => {
    for (const same of ["126", " 126 ", "126.0"]) {
      const r = planLabRevision(RBS, rbs, post(RBS, { "Blood Glucose, Random": same }), "F");
      expect(r.ok, same).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/already on record, so there is nothing to change/);
    }
  });

  test("a numeric value must be a number, and a choice one of its options, as at entry", () => {
    const abc = planLabRevision(RBS, rbs, post(RBS, { "Blood Glucose, Random": "abc" }), "F");
    expect(abc.ok).toBe(false);
    if (!abc.ok) expect(abc.error).toBe('Nothing was saved. Blood Glucose, Random must be a number, and "abc" is not one.');

    const grouping = onRecord({ "ABO Blood Group": ["B", "normal"], "Rh (D) Typing": ["Negative", "normal"] });
    const z = planLabRevision(GROUPING, grouping, post(GROUPING, { "ABO Blood Group": "Z" }), "M");
    expect(z.ok).toBe(false);
    if (!z.ok) expect(z.error).toBe('Nothing was saved. "Z" is not a listed result for ABO Blood Group.');
  });

  test("a real change carries the old and new value and the flag recomputed for the new one", () => {
    const r = planLabRevision(RBS, rbs, post(RBS, { "Blood Glucose, Random": "450" }), "F");
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.changes).toHaveLength(1);
    expect(r.changes[0]).toMatchObject({ resultId: 100, oldValue: "126", oldFlag: "normal", newValue: "450", newFlag: "critical" });

    const back = planLabRevision(RBS, onRecord({ "Blood Glucose, Random": ["450", "critical"] }), post(RBS, { "Blood Glucose, Random": "162" }), "F");
    expect(back.ok && back.changes[0]).toMatchObject({ oldFlag: "critical", newFlag: "high" });
  });

  test("the flag uses the range for the patient's sex", () => {
    const hb = onRecord(Object.fromEntries(CBP.map((a) => [a.name, ["5", "normal"] as [string, Flag]])));
    const male = planLabRevision(CBP, hb, post(CBP, { Haemoglobin: "12.5" }), "M");
    const female = planLabRevision(CBP, hb, post(CBP, { Haemoglobin: "12.5" }), "F");
    expect(male.ok && male.changes[0].newFlag).toBe("low");
    expect(female.ok && female.changes[0].newFlag).toBe("normal");
  });

  test("only the values that change are changes; the rest are left alone", () => {
    const grouping = onRecord({ "ABO Blood Group": ["B", "normal"], "Rh (D) Typing": ["Negative", "normal"] });
    const r = planLabRevision(GROUPING, grouping, post(GROUPING, { "ABO Blood Group": "AB", "Rh (D) Typing": "Negative" }), "M");
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.changes.map((c) => [c.analyte.name, c.oldValue, c.newValue])).toEqual([["ABO Blood Group", "B", "AB"]]);
  });

  test("a comparator is part of the value: '< 0.1' is not 0.1", () => {
    const a = RBS[0];
    expect(sameValue(a, "5400", "5,400")).toBe(true);
    expect(sameValue(a, "< 0.1", "0.1")).toBe(false);
    expect(sameValue(a, "< 0.1", "<0.1")).toBe(true);
    expect(sameValue(a, null, "0.1")).toBe(false);
  });

  test("a culture changed to growth needs its organism and sensitivity, which are added as new values", () => {
    const noGrowth = onRecord({ "Culture, Aerobic (48 hours)": ["No growth", "normal"] });
    const bare = planLabRevision(CULTURE, noGrowth, post(CULTURE, { "Culture, Aerobic (48 hours)": "Growth seen" }), "F");
    expect(bare.ok).toBe(false);
    if (!bare.ok) expect(bare.error).toMatch(/so enter Organism Isolated and Antibiotic Sensitivity/);

    const full = planLabRevision(
      CULTURE,
      noGrowth,
      post(CULTURE, {
        "Culture, Aerobic (48 hours)": "Growth seen",
        "Organism Isolated": "Klebsiella pneumoniae",
        "Antibiotic Sensitivity": "Sensitive to Meropenem",
      }),
      "F"
    );
    expect(full.ok).toBe(true);
    if (!full.ok) return;
    expect(full.changes.map((c) => [c.analyte.name, c.resultId, c.oldValue])).toEqual([
      ["Culture, Aerobic (48 hours)", 100, "No growth"],
      ["Organism Isolated", null, null],
      ["Antibiotic Sensitivity", null, null],
    ]);
  });

  test("a value on record is never removed: a culture with an organism cannot become 'No growth'", () => {
    const growth = onRecord({
      "Culture, Aerobic (48 hours)": ["Growth seen", "high"],
      "Organism Isolated": ["Klebsiella pneumoniae", "normal"],
      "Antibiotic Sensitivity": ["Sensitive to Meropenem", "normal"],
    });
    const r = planLabRevision(CULTURE, growth, post(CULTURE, { "Culture, Aerobic (48 hours)": "No growth" }), "F");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/would leave Organism Isolated on record, and a value already entered cannot be removed/);
  });
});

test.describe("double submission and out-of-date forms", () => {
  test("the basis is a count, or the form is out of date", () => {
    expect(basisOf("0")).toBe(0);
    expect(basisOf(" 3 ")).toBe(3);
    for (const bad of ["", "-1", "1.5", "abc", "9999999"]) expect(basisOf(bad), bad).toBeNull();
  });

  test("a second press of a saved form is recognised: every posted value is already on record", () => {
    const now = onRecord({ "Blood Glucose, Random": ["162", "high"] });
    expect(alreadyApplied(RBS, now, post(RBS, { "Blood Glucose, Random": "162" }))).toBe(true);
    expect(alreadyApplied(RBS, now, post(RBS, { "Blood Glucose, Random": "180" }))).toBe(false);
    expect(alreadyApplied(RBS, now, () => "")).toBe(false);
  });
});

test.describe("history: Amended, and the value first released", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 9, 15, 9, min));

  test("a correction before release never makes a value Amended", () => {
    const h = historyByResult([{ id: 1, labResultId: 7, stage: BEFORE_RELEASE, oldValue: "126", newValue: "162", revisedAt: at(1) }]);
    expect(h.get(7)).toEqual({ amended: false, original: null, corrected: true, entered: "126" });
  });

  test("an amendment marks it Amended, and the original is the value first released, however often amended", () => {
    const h = historyByResult([
      // Out of order on purpose: the history is read by time.
      { id: 3, labResultId: 7, stage: AFTER_RELEASE, oldValue: "450", newValue: "300", revisedAt: at(9) },
      { id: 1, labResultId: 7, stage: BEFORE_RELEASE, oldValue: "126", newValue: "162", revisedAt: at(1) },
      { id: 2, labResultId: 7, stage: AFTER_RELEASE, oldValue: "162", newValue: "450", revisedAt: at(5) },
      { id: 4, labResultId: 8, stage: AFTER_RELEASE, oldValue: null, newValue: "Klebsiella pneumoniae", revisedAt: at(6) },
    ]);
    expect(h.get(7)).toEqual({ amended: true, original: "162", corrected: true, entered: "126" });
    expect(h.get(8)).toEqual({ amended: true, original: null, corrected: false, entered: null });
    expect(h.has(9)).toBe(false);
  });
});

test.describe("radiology addendum", () => {
  test("only on a signed report", () => {
    expect(addendumRefusal({ status: "reported", reported: true })).toBeNull();
    for (const status of ["ordered", "performed"]) {
      expect(addendumRefusal({ status, reported: false }), status).toMatch(/no signed report yet/);
    }
  });

  test("a listed reason and some text, within the limit", () => {
    for (const r of ADDENDUM_REASONS) expect(addendumInputRefusal(r, "Comparison with the film of 12 Oct.")).toBeNull();
    expect(addendumInputRefusal("", "Text")).toBe("No addendum was added. Choose why the addendum is being added.");
    expect(addendumInputRefusal("Because", "Text")).toMatch(/Choose why/);
    expect(addendumInputRefusal(ADDENDUM_REASONS[0], "")).toBe("No addendum was added. Write the addendum.");
    expect(addendumInputRefusal(ADDENDUM_REASONS[0], "x".repeat(ADDENDUM_TEXT_MAX))).toBeNull();
    expect(addendumInputRefusal(ADDENDUM_REASONS[0], "x".repeat(ADDENDUM_TEXT_MAX + 1))).toMatch(/Keep the addendum to 4000/);
  });
});
