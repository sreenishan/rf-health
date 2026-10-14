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
  expect(parseValue("1,23,456")).toBe(123456);
  expect(parseValue("12,345.6")).toBe(12345.6);
});

test("a comma that is not digit grouping is refused, never read as another number", () => {
  // "0,5" used to be read as 5, so a serum potassium of "0,5" was stored flagged Normal.
  for (const bad of ["0,5", "1,2", "5,4,0,0", ",5", "5,", "1,2345", "12,34", "123,45,678", "5,,400"]) {
    expect(parseValue(bad), bad).toBeNull();
    const r = checkEntry(RBS, post(RBS, { "Blood Glucose, Random": bad }));
    expect(r.ok, bad).toBe(false);
    if (!r.ok) expect(r.error).toBe(`Nothing was saved. Blood Glucose, Random must be a number, and "${bad}" is not one.`);
  }
  // Real grouping, international or Indian, still reads.
  for (const [good, n] of [["5,400", 5400], ["12,345,678", 12345678], ["1,00,000", 100000], ["1,23,45,678", 12345678], ["< 1,000.5", 1000.5]] as const) {
    expect(parseValue(good), good).toBe(n);
  }
});

test("a culture with no growth needs no organism, and the culture result itself is required", () => {
  const r = checkEntry(CULTURE, post(CULTURE, { "Culture, Aerobic (48 hours)": "No growth" }));
  expect(r.ok).toBe(true);
  if (r.ok) expect(r.values.map((v) => v.analyte.name)).toEqual(["Culture, Aerobic (48 hours)"]);
  // The culture result itself is a choice, so it is still required, and its
  // absence is reported as missing rather than as a mismatch with the text.
  const missing = checkEntry(CULTURE, post(CULTURE, { "Organism Isolated": "Klebsiella pneumoniae" }));
  expect(missing.ok).toBe(false);
  if (!missing.ok) {
    expect(missing.error).toBe("Nothing was saved. Enter or choose a result for Culture, Aerobic (48 hours).");
  }
});

test("a growth is refused without its organism and sensitivity, and no growth with either", () => {
  // HMIS-125: a culture saved as 1 of 3 analytes, then locked for good.
  const bare = checkEntry(CULTURE, post(CULTURE, { "Culture, Aerobic (48 hours)": "Growth seen" }));
  expect(bare.ok).toBe(false);
  if (!bare.ok) {
    expect(bare.error).toBe(
      'Nothing was saved. Culture, Aerobic (48 hours) is "Growth seen", so enter Organism Isolated and Antibiotic Sensitivity.'
    );
  }
  const noSensitivity = checkEntry(
    CULTURE,
    post(CULTURE, { "Culture, Aerobic (48 hours)": "Growth seen", "Organism Isolated": "Klebsiella pneumoniae" })
  );
  expect(noSensitivity.ok).toBe(false);
  if (!noSensitivity.ok) {
    expect(noSensitivity.error).toBe(
      'Nothing was saved. Culture, Aerobic (48 hours) is "Growth seen", so enter Antibiotic Sensitivity.'
    );
  }
  // Spaces are not an entry.
  const spaces = post(CULTURE, {
    "Culture, Aerobic (48 hours)": "Growth seen",
    "Organism Isolated": "  ",
    "Antibiotic Sensitivity": "  ",
  });
  expect(checkEntry(CULTURE, spaces).ok).toBe(false);

  // The contradiction: no growth, yet an organism or a sensitivity pattern.
  const contradiction = checkEntry(
    CULTURE,
    post(CULTURE, {
      "Culture, Aerobic (48 hours)": "No growth",
      "Organism Isolated": "Klebsiella pneumoniae",
      "Antibiotic Sensitivity": "Resistant to all",
    })
  );
  expect(contradiction.ok).toBe(false);
  if (!contradiction.ok) {
    expect(contradiction.error).toBe(
      'Nothing was saved. Culture, Aerobic (48 hours) is "No growth", so leave Organism Isolated and Antibiotic Sensitivity blank.'
    );
  }
  const sensitivityOnly = post(CULTURE, {
    "Culture, Aerobic (48 hours)": "No growth",
    "Antibiotic Sensitivity": "Sensitive to Meropenem",
  });
  expect(checkEntry(CULTURE, sensitivityOnly).ok).toBe(false);

  // A complete growth is stored exactly as entered, and flagged abnormal.
  const complete = checkEntry(
    CULTURE,
    post(CULTURE, {
      "Culture, Aerobic (48 hours)": "Growth seen",
      "Organism Isolated": "Klebsiella pneumoniae",
      "Antibiotic Sensitivity": "Sensitive to Meropenem, Amikacin",
    })
  );
  expect(complete.ok).toBe(true);
  if (complete.ok) {
    expect(complete.values.map((v) => [v.analyte.name, v.value])).toEqual([
      ["Culture, Aerobic (48 hours)", "Growth seen"],
      ["Organism Isolated", "Klebsiella pneumoniae"],
      ["Antibiotic Sensitivity", "Sensitive to Meropenem, Amikacin"],
    ]);
    expect(deriveFlag(complete.values[0].analyte, "Growth seen", "M")).toBe("high");
  }
});

test("every requiredWhen in the catalogue names a choice on its own panel and values that choice lists", () => {
  let rules = 0;
  for (const [testName, t] of Object.entries(LAB_TESTS)) {
    for (const a of t.analytes) {
      if (a.kind !== "text" || !a.requiredWhen) continue;
      rules++;
      const rule = a.requiredWhen;
      const choice = t.analytes.find((b) => b.name === rule.analyte);
      expect(choice?.kind, `${testName}: ${a.name} depends on a choice`).toBe("choice");
      if (choice?.kind === "choice") {
        for (const v of rule.values) expect(choice.options, `${testName}: ${a.name}`).toContain(v);
      }
    }
  }
  expect(rules, "the culture's organism and sensitivity").toBeGreaterThanOrEqual(2);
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
      // Fill every other analyte validly, so only this one decides. Text tied
      // to a choice is entered exactly when the choice posted calls for it.
      const withValue = (v: string) => {
        const posted = (j: number): string => {
          if (j === i) return v;
          const b = t.analytes[j];
          if (b.kind === "choice") return b.options[0];
          if (b.kind === "numeric") return "1";
          const rule = b.requiredWhen;
          if (!rule) return "";
          return rule.values.includes(posted(t.analytes.findIndex((c) => c.name === rule.analyte))) ? "Entered" : "";
        };
        return posted;
      };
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
