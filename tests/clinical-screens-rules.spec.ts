import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Wave 3 (track T3): the doctor's consultation, My Inpatients and the inpatient
 * chart, as rules over the source and pure functions (no server, no browser).
 * The browser half is tests/clinical-screens.spec.ts.
 *
 *  D-55   The doctor's inpatient chart shows no money: "Advance paid" is gone
 *         from its stay summary (it stays on bed detail and billing).
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");

const CHART = "src/app/(app)/doctor/inpatients/[admissionId]/page.tsx";

test("D-55: the doctor's inpatient chart shows no advance (nor any other money figure in its stay summary)", () => {
  const chart = read(CHART);
  expect(chart).not.toContain("Advance paid");
  expect(chart).not.toContain("advanceAmount");
  expect(chart).not.toContain("room rent / day");
  // The advance stays where the owner kept it: billing reads it, the chart does not.
  expect(read("src/lib/billing.ts")).toContain("advanceAmount");
});
