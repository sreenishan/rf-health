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
 *  D-43   (part) The discharge form sits behind "Start discharge", a native
 *         disclosure that is closed on arrival; Sign & Save Note and Save
 *         Round Note stay one click.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");

const CHART = "src/app/(app)/doctor/inpatients/[admissionId]/page.tsx";
const CONSULT = "src/app/(app)/doctor/consult/[encounterId]/page.tsx";
const START_DISCHARGE = "src/app/(app)/doctor/_lib/start-discharge.tsx";

test("D-55: the doctor's inpatient chart shows no advance (nor any other money figure in its stay summary)", () => {
  const chart = read(CHART);
  expect(chart).not.toContain("Advance paid");
  expect(chart).not.toContain("advanceAmount");
  expect(chart).not.toContain("room rent / day");
  // The advance stays where the owner kept it: billing reads it, the chart does not.
  expect(read("src/lib/billing.ts")).toContain("advanceAmount");
});

test("D-43: the discharge form, and only it, sits behind Start discharge; the notes stay one click", () => {
  const chart = read(CHART);
  expect(chart.split("<StartDischarge>"), "one disclosure on the chart").toHaveLength(2);
  const inside = chart.slice(chart.indexOf("<StartDischarge>"), chart.indexOf("</StartDischarge>"));
  expect(inside).toContain("<form action={dischargePatient}>");
  expect(inside).toContain("<NoImplicitSubmit />");
  expect(inside).toContain("Complete Discharge &amp; Print Summary");
  // The round note is not behind it, and nothing else posts a discharge.
  expect(inside).not.toContain("saveRoundNote");
  expect(chart.match(/action=\{dischargePatient\}/g)).toHaveLength(1);
  expect(chart.slice(0, chart.indexOf("<StartDischarge>"))).toContain("<form action={saveRoundNote}>");

  // The consultation keeps Sign & Save Note one click: no disclosure there.
  const consult = read(CONSULT);
  expect(consult).not.toContain("StartDischarge");
  expect(consult).not.toContain("<details");
  expect(consult).toMatch(/<SubmitButton name="intent" value="sign" size="lg">\s*<PenLine size=\{14\} \/>\s*Sign &amp; Save Note/);

  // A native disclosure: closed on arrival (no `open` in the markup), its summary
  // says "Start discharge", and the page's script only ever opens it (a draft
  // put back), never closes it.
  const disclosure = read(START_DISCHARGE);
  expect(disclosure).toMatch(/<details ref=\{ref\} data-start-discharge/);
  expect(disclosure).not.toMatch(/<details[^>]*\bopen\b/);
  expect(disclosure).toMatch(/<summary[\s\S]*Start discharge[\s\S]*<\/summary>/);
  expect(disclosure).toContain("el.open = true");
  expect(disclosure).not.toContain("el.open = false");
});
