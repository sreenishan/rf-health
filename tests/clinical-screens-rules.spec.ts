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
import {
  abnormalWords,
  criticalFirst,
  criticalWords,
  hasReleasedCritical,
  labStageFrom,
  releasedFlagsOf,
} from "../src/app/(app)/doctor/_lib/lab-pad";
import { LAB_ORDER_STATUS } from "../src/lib/constants";
import { DISCHARGE_TEMPLATE } from "../src/lib/templates/discharge-summary";
import type { ClinicalTemplate } from "../src/lib/templates/types";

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
 *  UI-22  The order pad shows each lab test's stage (the lab worklist's own
 *         rule) and, once released, its critical values in words first
 *         ("Critical: …") and how many others are out of range ("Abnormal n");
 *         a test with a released critical value leads the pad.
 *  UI-B2-PREFILL  The note templates' example placeholders are prompts: no
 *         example value (no figure, no "e.g."), set italic (PROMPT_PLACEHOLDER)
 *         by the one renderer.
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

test("UI-B2-PREFILL: every note template's placeholder is a prompt, and the renderer sets it italic", () => {
  const dir = path.join(REPO, "src/lib/templates");
  const templates: ClinicalTemplate[] = [
    ...fs
      .readdirSync(dir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as ClinicalTemplate),
    DISCHARGE_TEMPLATE,
  ];
  expect(templates.length, "the five note templates and the discharge summary").toBeGreaterThanOrEqual(6);
  let prompts = 0;
  for (const t of templates) {
    for (const section of [...t.sections, ...(t.roundSections ?? [])]) {
      for (const f of section.fields) {
        if (f.placeholder === undefined) continue;
        prompts++;
        const where = `${t.key} › ${f.key}: ${JSON.stringify(f.placeholder)}`;
        // A prompt: no example reading, dose, date, count or score, and no "e.g." example.
        expect(f.placeholder, where).not.toMatch(/\d/);
        expect(f.placeholder, where).not.toMatch(/\be\.\s?g\./i);
        expect(f.placeholder.trim(), where).not.toBe("");
        expect(f.placeholder, `${where} (no em dash in UI text)`).not.toContain("—");
      }
    }
  }
  expect(prompts).toBeGreaterThan(50);

  // The one renderer sets every template text, textarea and number prompt italic.
  const form = read("src/components/template-form.tsx");
  expect(form).toContain('import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";');
  expect(form.match(/className=\{PROMPT_PLACEHOLDER\}/g)).toHaveLength(2);
  expect(read("src/lib/placeholder.ts")).toContain('export const PROMPT_PLACEHOLDER = "placeholder:italic placeholder:text-ink-3";');
});

test("UI-22: a lab test's stage on the pad follows the lab worklist's rule", () => {
  expect(labStageFrom({ sampled: false, results: 0, released: 0 })).toBe("ordered");
  expect(labStageFrom({ sampled: true, results: 0, released: 0 })).toBe("collected");
  expect(labStageFrom({ sampled: true, results: 3, released: 0 })).toBe("resulted");
  expect(labStageFrom({ sampled: true, results: 3, released: 3 })).toBe("validated");
  // Its words are the lab's own (LAB_ORDER_STATUS, through the lab's StageBadge).
  for (const stage of ["ordered", "collected", "resulted", "validated"] as const) expect(LAB_ORDER_STATUS[stage]).toBeTruthy();
  // The same rule as the laboratory worklist's stageOf.
  const queries = read("src/app/(app)/lab/_lib/queries.ts");
  expect(queries).toContain('if (!sample) return "ordered";');
  expect(queries).toContain('if (!agg || agg.n === 0) return "collected";');
  expect(queries).toContain('return agg.validated > 0 ? "validated" : "resulted";');
});

test("UI-22: released critical values come first, in words; the rest as Abnormal n; critical tests lead the pad", () => {
  const flags = releasedFlagsOf([
    { analyte: "Sodium", value: "128", unit: "mmol/L", flag: "low" },
    { analyte: "Potassium", value: "6.9", unit: "mmol/L", flag: "critical" },
    { analyte: "Chloride", value: "101", unit: "mmol/L", flag: "normal" },
    { analyte: "Urine colour", value: "Red", unit: null, flag: "high" },
  ]);
  expect(flags.critical).toEqual([{ analyte: "Potassium", value: "6.9", unit: "mmol/L" }]);
  expect(flags.abnormal).toBe(2);
  expect(criticalWords(flags.critical[0])).toBe("Critical: Potassium 6.9 mmol/L");
  expect(criticalWords({ analyte: "Blood culture", value: "Growth", unit: null })).toBe("Critical: Blood culture Growth");
  expect(abnormalWords(2)).toBe("Abnormal 2");
  expect(releasedFlagsOf([])).toEqual({ critical: [], abnormal: 0 });

  const a = { key: "a", releasedFlags: null };
  const b = { key: "b", releasedFlags: { critical: [], abnormal: 1 } };
  const c = { key: "c", releasedFlags: flags };
  const d = { key: "d", releasedFlags: { critical: [{ analyte: "Glucose", value: "450", unit: "mg/dL" }], abnormal: 0 } };
  expect(hasReleasedCritical(c)).toBe(true);
  expect(hasReleasedCritical(b)).toBe(false);
  expect(criticalFirst([a, b, c, d]).map((r) => r.key)).toEqual(["c", "d", "a", "b"]);

  // On the pad: the critical words lead the lab line, before "Laboratory" and the stage.
  const pad = read("src/app/(app)/doctor/_lib/order-pad.tsx");
  expect(pad).toContain("{criticalFirst(rows).map((r, i) => (");
  const lab = pad.slice(pad.indexOf("criticalWords(v)"));
  expect(lab.indexOf("criticalWords(v)")).toBeLessThan(lab.indexOf("Laboratory"));
  // The stage in the pad's precise words (hospital feedback round 1, 1.2d: "Sample not collected yet", ...).
  const stage = "{labStageWording(r.labStage)}";
  expect(lab.indexOf(stage), "the stage on the lab line").toBeGreaterThan(-1);
  expect(lab.indexOf("Laboratory")).toBeLessThan(lab.indexOf(stage));
  expect(lab.indexOf(stage)).toBeLessThan(lab.indexOf("abnormalWords("));
  // Only released values are counted. Investigations read newest first (owner, 30 Nov 2026), the
  // prescription print keeping its advised list in the order written.
  const investigations = read("src/app/(app)/doctor/_lib/investigations.ts");
  expect(investigations).toContain('r.releasedFlags = r.labStage === "validated" ? releasedFlagsOf(');
  expect(investigations).toContain("isNotNull(labResult.validatedAt)");
  expect(investigations).toContain(
    "return out.sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime() || b.key.localeCompare(a.key));"
  );
  expect(read("src/app/(print)/print/prescription/[encounterId]/page.tsx")).toContain(
    "(a, b) => a.orderedAt.getTime() - b.orderedAt.getTime() || a.key.localeCompare(b.key)"
  );
});

test("D-45: the gauge and every vitals history use the one rule and the one renderer", () => {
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

  // The nurse's history table (Record Vitals and the ward's Vitals Chart) draws
  // its flags through the same renderer, with no local copy of it.
  const nurse = read("src/app/(app)/nurse/_components/vitals.tsx");
  expect(nurse).toContain("<HistoryReading value={v.temp} flag={tempFlag(v.temp)} />");
  expect(nurse).toContain("<HistoryReading value={v.spo2} flag={spo2Flag(v.spo2)} />");
  expect(nurse).not.toMatch(/function Flagged\b|data-vitals-flag=/);
});

test("D-45 pills fit: a flagged vitals history stacks where its table would not fit, and the recorder may wrap", () => {
  // With a Fever or Low SpO₂ pill and a named recorder (full suite, 25 Oct) the Ward Chart's and the bed page's
  // tables needed about 760px (card 694px at 1024 with the menu open, 718px on a tablet) and the doctor's
  // side-column table 482px (445px at 1440): SpO₂ and its pill went behind a sideways scroll.
  const nurse = read("src/app/(app)/nurse/_components/vitals.tsx");
  expect(nurse).toContain("const S = STACK_860;");
  expect(nurse).not.toMatch(/"text-caption text-ink-2 @min-\[\d+px\]:whitespace-nowrap"/);
  const bed = read("src/app/(app)/beds/[bedId]/page.tsx");
  expect(bed).toContain("const VS = STACK_860;");
  expect(bed).toContain("<Table role=\"table\" className={VS.table}>");
  expect(bed).not.toMatch(/"text-label text-ink-2 @min-\[\d+px\]:whitespace-nowrap"/);
  const chart = read(CHART);
  expect(chart).toContain("const VITALS = STACK_500;");
  const stacks = read("src/components/ui/stacked-table.ts");
  expect(stacks).toContain('table: "block @min-[500px]:table');
  expect(stacks).not.toContain("STACK_420");
});

const INPATIENTS = "src/app/(app)/doctor/inpatients/page.tsx";
const CLINICAL_UI = "src/app/(app)/doctor/_lib/clinical-ui.tsx";

test("the three screens: no page breadcrumb, no local Figure; note bands stick clear of the pinned chrome (UI-35)", () => {
  for (const file of [CONSULT, CHART, INPATIENTS]) {
    const src = read(file);
    // The app header keeps the one breadcrumb navigation (appointments-redesign.spec.ts counts it).
    expect(src, file).not.toMatch(/breadcrumb=\{/);
    expect(src, file).not.toContain("ArrowLeft");
    // WAVE-PLAN section 12: the figures are the shared StatValue / StatCell + FigureValue / Stat.
    expect(src, file).not.toMatch(/import\s*\{[^}]*\bFigure\b[^}]*\}\s*from\s*"[^"]*clinical-ui"/);
    expect(src, file).not.toContain("StatStrip");
  }
  // UI-35: the bands stick where the pinned chrome ends, one layer under the patient banner.
  const ui = read(CLINICAL_UI);
  expect(ui).toContain("[&_section>h3]:top-[var(--note-band-top,61px)]");
  expect(ui).toContain("[&_section>h3]:z-[9]");
  expect(ui).toContain("<NoteBandOffset />");
  expect(ui).not.toContain("top-[52px]");
  const offset = read("src/app/(app)/doctor/_lib/note-band-offset.tsx");
  expect(offset).toContain('document.querySelector<HTMLElement>("[data-app-header]")');
  expect(offset).toContain('document.querySelector<HTMLElement>("[data-patient-banner]")');
  expect(offset).toContain('host.style.setProperty("--note-band-top", `${top}px`)');
  // WAVE-PLAN section 12: the local figure and its divider are gone (no caller is left).
  expect(ui).not.toMatch(/export function (Figure|FigureDivider)\b/);
});

test("D-55: the doctor's inpatient chart shows no advance paid and no room rent (the lab total stays under Investigations)", () => {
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
