import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  FEVER,
  FEVER_AT_F,
  LOW_SPO2,
  LOW_SPO2_BELOW,
  isFever,
  isLowSpo2,
  leadingNumber,
  spo2Flag,
  tempFlag,
} from "../src/app/(app)/doctor/_lib/vitals-flags";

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
 *  D-45   (owner's clinical confirmation, 22 Oct 2026) Vitals history tables
 *         show "Fever" (temperature at or above 100.4 °F) and "Low SpO₂"
 *         (saturation below 94 %) as words, from the one rule the gauge uses.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8");

const CHART = "src/app/(app)/doctor/inpatients/[admissionId]/page.tsx";
const CONSULT = "src/app/(app)/doctor/consult/[encounterId]/page.tsx";
const START_DISCHARGE = "src/app/(app)/doctor/_lib/start-discharge.tsx";
const VITALS = "src/app/(app)/doctor/_lib/vitals.tsx";

test("D-45: Fever at or above 100.4 °F and Low SpO₂ below 94 %, as words", () => {
  expect(FEVER_AT_F).toBe(100.4);
  expect(LOW_SPO2_BELOW).toBe(94);
  expect(FEVER).toBe("Fever");
  expect(LOW_SPO2).toBe("Low SpO₂");

  // The boundaries, both sides.
  expect(isFever(100.4)).toBe(true);
  expect(isFever(100.3)).toBe(false);
  expect(isFever(103)).toBe(true);
  expect(isLowSpo2(93.9)).toBe(true);
  expect(isLowSpo2(94)).toBe(false);
  expect(isLowSpo2(99)).toBe(false);

  // Free text: the leading number decides, as on the gauge.
  for (const [raw, flag] of [
    ["100.4", FEVER],
    ["101.2 F", FEVER],
    ["102 (axillary)", FEVER],
    ["100.3", null],
    ["98.6", null],
    ["afebrile", null],
    ["", null],
    [null, null],
    [undefined, null],
  ] as const) {
    expect(tempFlag(raw), `temperature ${JSON.stringify(raw)}`).toBe(flag);
  }
  for (const [raw, flag] of [
    ["93", LOW_SPO2],
    ["92% on air", LOW_SPO2],
    ["88 %", LOW_SPO2],
    ["94", null],
    ["98%", null],
    ["on oxygen", null],
    ["", null],
    [null, null],
  ] as const) {
    expect(spo2Flag(raw), `saturation ${JSON.stringify(raw)}`).toBe(flag);
  }
  expect(leadingNumber(" 99.1 F ")).toBe(99.1);
  expect(leadingNumber("148/92")).toBeNull();
  expect(leadingNumber("left arm")).toBeNull();
});

test("D-45: the gauge and the doctor's vitals history use the one rule", () => {
  const vitals = read(VITALS);
  // The gauge's thresholds come from the shared rule, not from literals.
  expect(vitals).toContain('reading(v.temp, "Temp", "°F", (t) => (isFever(t) ? "Fever" : undefined))');
  expect(vitals).toContain('reading(v.spo2, "SpO₂", "%", (s) => (isLowSpo2(s) ? "Low" : undefined))');
  expect(vitals).not.toMatch(/>=\s*100\.4|<\s*94\b/);
  // The history cell shows the word on a pill beside the reading.
  expect(vitals).toMatch(/export function HistoryReading\(/);
  expect(vitals).toContain('<Badge tone="critical">{flag}</Badge>');

  const chart = read(CHART);
  expect(chart).toContain("<HistoryReading value={v.temp} flag={tempFlag(v.temp)} />");
  expect(chart).toContain("<HistoryReading value={v.spo2} flag={spo2Flag(v.spo2)} />");
});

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
