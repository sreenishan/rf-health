import { expect, test } from "@playwright/test";
import {
  LAB_TESTS,
  checkEntry,
  deriveFlag,
  parseValue,
  templateFor,
  type Analyte,
} from "../src/app/(app)/lab/_lib/analytes";

/**
 * The server's check on a lab result entry (`checkEntry`, used by
 * `enterResults`; HMIS-001, HMIS-125), checked without a browser. Nothing is
 * defaulted: a missing, unlisted or non-numeric value refuses the whole entry,
 * so no row is written, and what is accepted is exactly what was posted. Pure
 * functions only; nothing is read from or written to the demo.
 *
 * The browser half (every select opens empty, an untouched form cannot be
 * saved or released, crafted posts write nothing) is tests/lab-entry.spec.ts.
 */

/** Post values by analyte name, as the form's `v_<i>` fields would. */
function post(analytes: readonly Analyte[], byName: Record<string, string>) {
  return (i: number) => byName[analytes[i].name] ?? "";
}

const GROUPING = templateFor("Blood Grouping & Rh Typing").analytes;
const RBS = templateFor("Random Blood Sugar (RBS)").analytes;
const CULTURE = templateFor("Blood Culture & Sensitivity").analytes;

test("an untouched Blood Grouping entry (nothing posted) is refused, naming what is missing", () => {
  const r = checkEntry(GROUPING, () => "");
  expect(r.ok).toBe(false);
  if (!r.ok) {
    expect(r.error).toMatch(/^Nothing was saved\./);
    expect(r.error).toContain("ABO Blood Group");
    expect(r.error).toContain("Rh (D) Typing");
  }
});

test("a crafted post without v_0 is refused even when the rest is valid", () => {
  const r = checkEntry(GROUPING, post(GROUPING, { "Rh (D) Typing": "Negative" }));
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toContain("ABO Blood Group");
});

test('a choice the list does not offer ("Z") is refused', () => {
  const r = checkEntry(GROUPING, post(GROUPING, { "ABO Blood Group": "Z", "Rh (D) Typing": "Positive" }));
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toBe('Nothing was saved. "Z" is not a listed result for ABO Blood Group.');
  // Not even a case variant of a listed option is taken as that option.
  expect(checkEntry(GROUPING, post(GROUPING, { "ABO Blood Group": "ab", "Rh (D) Typing": "Positive" })).ok).toBe(false);
});

test('a non-numeric value ("abc") for a numeric analyte is refused', () => {
  const r = checkEntry(RBS, post(RBS, { "Blood Glucose, Random": "abc" }));
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toBe('Nothing was saved. Blood Glucose, Random must be a number, and "abc" is not one.');
  for (const bad of ["12 mg", "0x1A", "Infinity", "NaN", "1e999", "--5", "5..2", "."]) {
    expect(checkEntry(RBS, post(RBS, { "Blood Glucose, Random": bad })).ok, bad).toBe(false);
  }
});

test("a missing numeric analyte refuses the whole panel, not just that row", () => {
  const cbp = templateFor("Complete Blood Picture (CBP)").analytes;
  const all = Object.fromEntries(cbp.map((a) => [a.name, "10"]));
  expect(checkEntry(cbp, post(cbp, all)).ok).toBe(true);
  const r = checkEntry(cbp, post(cbp, { ...all, "Platelet Count": "" }));
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.error).toBe("Nothing was saved. Enter or choose a result for Platelet Count.");
});

test("a completed entry is accepted exactly as chosen, and flags are still derived", () => {
  const r = checkEntry(GROUPING, post(GROUPING, { "ABO Blood Group": "B", "Rh (D) Typing": "Negative" }));
  expect(r.ok).toBe(true);
  if (r.ok) {
    expect(r.values.map((v) => [v.analyte.name, v.value])).toEqual([
      ["ABO Blood Group", "B"],
      ["Rh (D) Typing", "Negative"],
    ]);
  }
  const rbs = checkEntry(RBS, post(RBS, { "Blood Glucose, Random": "260" }));
  expect(rbs.ok).toBe(true);
  if (rbs.ok) {
    expect(rbs.values[0].value).toBe("260");
    expect(deriveFlag(rbs.values[0].analyte, "260", "M")).toBe("high");
  }
  // What a bench user types is still read: grouping, comparators, spaces.
  expect(parseValue("5,400")).toBe(5400);
  expect(parseValue("< 0.1")).toBe(0.1);
  expect(parseValue(" 1.02 ")).toBe(1.02);
  expect(parseValue("-2.5")).toBe(-2.5);
  expect(parseValue("1e3")).toBe(1000);
});

test("free-text analytes stay optional; a culture with no growth needs no organism", () => {
  const r = checkEntry(CULTURE, post(CULTURE, { "Culture, Aerobic (48 hours)": "No growth" }));
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.values.map((v) => v.analyte.name)).toEqual(["Culture, Aerobic (48 hours)"]);
  // The culture result itself is a choice, so it is still required.
  expect(checkEntry(CULTURE, post(CULTURE, { "Organism Isolated": "Klebsiella pneumoniae" })).ok).toBe(false);
});

test("a test with no template (one free-text line) still needs a value", () => {
  const unknown = templateFor("Serum Ferritin").analytes;
  expect(checkEntry(unknown, () => "").ok).toBe(false);
  expect(checkEntry(unknown, () => "180 ng/mL").ok).toBe(true);
});

test("every choice analyte in the catalogue refuses missing and unlisted values and accepts each of its options", () => {
  let choices = 0;
  for (const [testName, t] of Object.entries(LAB_TESTS)) {
    t.analytes.forEach((a, i) => {
      if (a.kind !== "choice") return;
      choices++;
      // Fill every other analyte validly, so only this one decides.
      const valid = (j: number) => {
        const b = t.analytes[j];
        return b.kind === "choice" ? b.options[0] : b.kind === "numeric" ? "1" : "";
      };
      const withValue = (v: string) => (j: number) => (j === i ? v : valid(j));
      expect(checkEntry(t.analytes, withValue("")).ok, `${testName}: ${a.name} missing`).toBe(false);
      expect(checkEntry(t.analytes, withValue("Z")).ok, `${testName}: ${a.name} = Z`).toBe(false);
      for (const option of a.options) {
        const r = checkEntry(t.analytes, withValue(option));
        expect(r.ok, `${testName}: ${a.name} = ${option}`).toBe(true);
        if (r.ok) expect(r.values.find((v) => v.analyte.name === a.name)?.value).toBe(option);
      }
    });
  }
  // Blood Grouping 2, NS1 1, Widal 4, Culture 1, Urine 11: the panels the audit names.
  expect(choices).toBeGreaterThanOrEqual(19);
});
