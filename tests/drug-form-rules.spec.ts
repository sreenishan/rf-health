import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { DRUG_FORMS } from "../src/lib/constants";
import { isDrugForm, unitNoun } from "../src/lib/drug-identity";
import { MAX_QUANTITY_BY_FORM } from "../src/lib/prescribing";

/**
 * The drug master's form is one of the fixed list (DG-06, server part),
 * checked without a browser: `isDrugForm` accepts exactly DRUG_FORMS (the list
 * the formulary screen offers, in frozen src/lib/constants.ts), and saveDrug
 * refuses anything else before it writes, like a missing form. A crafted post
 * is sent in drug-form.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

test("a drug form is exactly one of DRUG_FORMS; nothing else is", () => {
  for (const f of DRUG_FORMS) expect(isDrugForm(f), f).toBe(true);
  for (const f of ["", "Inhaler", "Puff", "tablet", "TABLET", "Tablets", " Tablet", "Tablet ", "IV fluid", "Drop", "Other", "units"]) {
    expect(isDrugForm(f), JSON.stringify(f)).toBe(false);
  }
});

test("every listed form has its dispensing unit and its quantity ceiling, so an accepted form is always a known one", () => {
  for (const f of DRUG_FORMS) {
    expect(unitNoun(f), f).not.toBe("units");
    expect(MAX_QUANTITY_BY_FORM[f], f).toBeGreaterThan(0);
  }
});

test("every drug the demo seeds has a listed form", () => {
  const seed = read("src/lib/seed/hmis-modules.ts");
  const forms = [...seed.matchAll(/\{ name: "[^"]+", form: "([^"]+)"/g)].map((m) => m[1]);
  expect(forms.length).toBeGreaterThan(20);
  expect(forms.filter((f) => !isDrugForm(f))).toEqual([]);
});

test("saveDrug refuses a form outside the list before anything is written, as it refuses a missing one", () => {
  const masters = read("src/app/actions/masters.ts");
  const action = masters.slice(masters.indexOf("export async function saveDrug("));
  const body = action.slice(0, action.indexOf("\nexport async function"));
  const refusal = body.indexOf('if (!values.name || !isDrugForm(values.form)) done("/masters/drugs", null);');
  expect(refusal).toBeGreaterThan(-1);
  // Before the first transaction (an edit) and before the token is claimed (a new item).
  expect(refusal).toBeLessThan(body.indexOf("db.transaction("));
  expect(refusal).toBeLessThan(body.indexOf("claimSubmission("));
});
