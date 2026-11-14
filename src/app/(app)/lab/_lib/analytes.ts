import { SPECIMENS } from "@/lib/constants";

/**
 * The analyte master for the laboratory module.
 *
 * Every Laboratory service the demo seeds has a template here: the analytes it
 * reports, their units, and the reference range each value is judged against.
 * A panel such as Complete Blood Picture yields thirteen rows; Random Blood
 * Sugar yields one.
 *
 * The templates live here and nowhere else, because the flag stored against a
 * result is DERIVED from these ranges at the moment of entry (see `deriveFlag`)
 * and then written into `lab_result`. The screen and the printed report both
 * read that stored flag, so the two can never disagree about what was abnormal.
 *
 * Ranges are adult values as used by Indian clinical laboratories. Where a
 * range differs by sex it is written per sex rather than averaged away.
 */

export type Specimen = (typeof SPECIMENS)[number];

/** Result flag, matching the `lab_result.flag` enum exactly. */
export type Flag = "low" | "normal" | "high" | "critical";

/**
 * A numeric reference interval. Either bound may be absent — a lipid target is
 * a ceiling ("< 200"), HDL is a floor ("> 40"). `critLow` / `critHigh` are the
 * panic limits: a value past one of them is a critical result, not merely an
 * abnormal one.
 */
export type Range = {
  low?: number;
  high?: number;
  critLow?: number;
  critHigh?: number;
};

/** A range that differs by sex. Resolved against the patient at entry time. */
export type SexedRange = { M: Range; F: Range };

export type Analyte =
  | {
      kind: "numeric";
      name: string;
      unit?: string;
      range: Range | SexedRange;
      placeholder?: string;
    }
  | {
      kind: "choice";
      name: string;
      options: readonly string[];
      /** Values that count as normal. Omitted = informational, never flagged. */
      normal?: readonly string[];
      refText?: string;
    }
  | {
      kind: "text";
      name: string;
      refText?: string;
      placeholder?: string;
      /**
       * Ties this text to a choice analyte on the same panel (by name): it is
       * required when that choice is one of `values`, and must be left blank
       * when the choice is anything else. Without it the text is optional.
       */
      requiredWhen?: { analyte: string; values: readonly string[] };
    };

export type LabTest = {
  /** What the phlebotomist draws. Pre-selected on the collection form. */
  specimen: Specimen;
  analytes: readonly Analyte[];
  /** Printed under the analyte table where the method matters clinically. */
  note?: string;
};

const sexed = (M: Range, F: Range): SexedRange => ({ M, F });

/* ── Panel building blocks reused across tests ───────────────────────────── */

const SODIUM: Analyte = {
  kind: "numeric",
  name: "Serum Sodium",
  unit: "mmol/L",
  range: { low: 136, high: 145, critLow: 120, critHigh: 160 },
};
const POTASSIUM: Analyte = {
  kind: "numeric",
  name: "Serum Potassium",
  unit: "mmol/L",
  range: { low: 3.5, high: 5.1, critLow: 2.8, critHigh: 6.2 },
};

/* ── The catalogue ───────────────────────────────────────────────────────── */

export const LAB_TESTS: Record<string, LabTest> = {
  "Complete Blood Picture (CBP)": {
    specimen: "Whole blood (EDTA)",
    note: "Cell counts by automated 5-part differential analyser; peripheral smear reviewed microscopically.",
    analytes: [
      {
        kind: "numeric",
        name: "Haemoglobin",
        unit: "g/dL",
        range: sexed(
          { low: 13, high: 17, critLow: 7, critHigh: 20 },
          { low: 12, high: 15, critLow: 7, critHigh: 20 }
        ),
      },
      {
        kind: "numeric",
        name: "RBC Count",
        unit: "million/cumm",
        range: sexed({ low: 4.5, high: 5.5 }, { low: 3.8, high: 4.8 }),
      },
      {
        kind: "numeric",
        name: "Packed Cell Volume (PCV)",
        unit: "%",
        range: sexed({ low: 40, high: 50 }, { low: 36, high: 46 }),
      },
      { kind: "numeric", name: "MCV", unit: "fL", range: { low: 83, high: 101 } },
      { kind: "numeric", name: "MCH", unit: "pg", range: { low: 27, high: 32 } },
      {
        kind: "numeric",
        name: "MCHC",
        unit: "g/dL",
        range: { low: 31.5, high: 34.5 },
      },
      {
        kind: "numeric",
        name: "Total Leucocyte Count",
        unit: "/cumm",
        range: { low: 4000, high: 11000, critLow: 2000, critHigh: 30000 },
      },
      { kind: "numeric", name: "Neutrophils", unit: "%", range: { low: 40, high: 75 } },
      { kind: "numeric", name: "Lymphocytes", unit: "%", range: { low: 20, high: 45 } },
      { kind: "numeric", name: "Eosinophils", unit: "%", range: { low: 1, high: 6 } },
      { kind: "numeric", name: "Monocytes", unit: "%", range: { low: 2, high: 10 } },
      { kind: "numeric", name: "Basophils", unit: "%", range: { low: 0, high: 1 } },
      {
        kind: "numeric",
        name: "Platelet Count",
        unit: "/cumm",
        range: { low: 150000, high: 450000, critLow: 50000, critHigh: 1000000 },
      },
    ],
  },

  "Erythrocyte Sedimentation Rate (ESR)": {
    specimen: "Whole blood (EDTA)",
    note: "Westergren method, read at one hour.",
    analytes: [
      {
        kind: "numeric",
        name: "ESR (Westergren)",
        unit: "mm / 1st hr",
        range: sexed({ low: 0, high: 15 }, { low: 0, high: 20 }),
      },
    ],
  },

  "Random Blood Sugar (RBS)": {
    specimen: "Plasma (fluoride)",
    note: "Glucose oxidase–peroxidase method. Collected irrespective of the last meal.",
    analytes: [
      {
        kind: "numeric",
        name: "Blood Glucose, Random",
        unit: "mg/dL",
        range: { low: 79, high: 140, critLow: 50, critHigh: 400 },
      },
    ],
  },

  "HbA1c (Glycated Haemoglobin)": {
    specimen: "Whole blood (EDTA)",
    note: "HPLC method. 5.7–6.4% indicates pre-diabetes; 6.5% and above is diagnostic of diabetes mellitus.",
    analytes: [
      {
        kind: "numeric",
        name: "Glycated Haemoglobin (HbA1c)",
        unit: "%",
        range: { low: 4, high: 5.6 },
      },
      {
        kind: "numeric",
        name: "Estimated Average Glucose",
        unit: "mg/dL",
        range: { low: 68, high: 114 },
      },
    ],
  },

  "Liver Function Test (LFT)": {
    specimen: "Serum",
    analytes: [
      {
        kind: "numeric",
        name: "Bilirubin, Total",
        unit: "mg/dL",
        range: { low: 0.2, high: 1.2, critHigh: 15 },
      },
      {
        kind: "numeric",
        name: "Bilirubin, Direct",
        unit: "mg/dL",
        range: { low: 0, high: 0.3 },
      },
      {
        kind: "numeric",
        name: "Bilirubin, Indirect",
        unit: "mg/dL",
        range: { low: 0.2, high: 0.9 },
      },
      { kind: "numeric", name: "SGOT (AST)", unit: "U/L", range: { low: 15, high: 40 } },
      {
        kind: "numeric",
        name: "SGPT (ALT)",
        unit: "U/L",
        range: sexed({ low: 10, high: 49 }, { low: 10, high: 36 }),
      },
      {
        kind: "numeric",
        name: "Alkaline Phosphatase",
        unit: "U/L",
        range: { low: 46, high: 116 },
      },
      {
        kind: "numeric",
        name: "Gamma GT (GGT)",
        unit: "U/L",
        range: sexed({ low: 10, high: 71 }, { low: 6, high: 42 }),
      },
      {
        kind: "numeric",
        name: "Total Protein",
        unit: "g/dL",
        range: { low: 6.4, high: 8.3 },
      },
      {
        kind: "numeric",
        name: "Albumin",
        unit: "g/dL",
        range: { low: 3.5, high: 5.2 },
      },
      {
        kind: "numeric",
        name: "Globulin",
        unit: "g/dL",
        range: { low: 2.3, high: 3.5 },
      },
      { kind: "numeric", name: "A : G Ratio", range: { low: 1, high: 2.1 } },
    ],
  },

  "Renal Function Test (RFT)": {
    specimen: "Serum",
    analytes: [
      { kind: "numeric", name: "Blood Urea", unit: "mg/dL", range: { low: 17, high: 43 } },
      {
        kind: "numeric",
        name: "Blood Urea Nitrogen (BUN)",
        unit: "mg/dL",
        range: { low: 8, high: 20 },
      },
      {
        kind: "numeric",
        name: "Serum Creatinine",
        unit: "mg/dL",
        range: sexed(
          { low: 0.7, high: 1.3, critHigh: 6 },
          { low: 0.6, high: 1.1, critHigh: 6 }
        ),
      },
      {
        kind: "numeric",
        name: "Serum Uric Acid",
        unit: "mg/dL",
        range: sexed({ low: 3.5, high: 7.2 }, { low: 2.6, high: 6 }),
      },
      SODIUM,
      POTASSIUM,
      {
        kind: "numeric",
        name: "Serum Calcium",
        unit: "mg/dL",
        range: { low: 8.6, high: 10.2 },
      },
      {
        kind: "numeric",
        name: "Serum Phosphorus",
        unit: "mg/dL",
        range: { low: 2.5, high: 4.5 },
      },
    ],
  },

  "Serum Electrolytes (Na / K / Cl)": {
    specimen: "Serum",
    note: "Measured by ion-selective electrode.",
    analytes: [
      SODIUM,
      POTASSIUM,
      {
        kind: "numeric",
        name: "Serum Chloride",
        unit: "mmol/L",
        range: { low: 98, high: 107 },
      },
      {
        kind: "numeric",
        name: "Serum Bicarbonate",
        unit: "mmol/L",
        range: { low: 22, high: 29 },
      },
    ],
  },

  "Lipid Profile": {
    specimen: "Serum",
    note: "Reported against NCEP ATP III desirable levels. A 12-hour fast is assumed.",
    analytes: [
      {
        kind: "numeric",
        name: "Total Cholesterol",
        unit: "mg/dL",
        range: { high: 200 },
      },
      { kind: "numeric", name: "Triglycerides", unit: "mg/dL", range: { high: 150 } },
      {
        kind: "numeric",
        name: "HDL Cholesterol",
        unit: "mg/dL",
        range: sexed({ low: 40 }, { low: 50 }),
      },
      { kind: "numeric", name: "LDL Cholesterol", unit: "mg/dL", range: { high: 100 } },
      {
        kind: "numeric",
        name: "VLDL Cholesterol",
        unit: "mg/dL",
        range: { low: 10, high: 30 },
      },
      {
        kind: "numeric",
        name: "Total Cholesterol : HDL Ratio",
        range: { high: 4.5 },
      },
    ],
  },

  "Thyroid Profile (T3, T4, TSH)": {
    specimen: "Serum",
    note: "Chemiluminescence immunoassay. Reference intervals are for non-pregnant adults.",
    analytes: [
      {
        kind: "numeric",
        name: "Total Tri-iodothyronine (T3)",
        unit: "ng/dL",
        range: { low: 80, high: 200 },
      },
      {
        kind: "numeric",
        name: "Total Thyroxine (T4)",
        unit: "µg/dL",
        range: { low: 4.8, high: 12.7 },
      },
      {
        kind: "numeric",
        name: "Thyroid Stimulating Hormone (TSH)",
        unit: "µIU/mL",
        range: { low: 0.35, high: 5.5 },
      },
    ],
  },

  "Urine Routine & Microscopy": {
    specimen: "Urine",
    note: "Mid-stream sample. Physical and chemical examination by dipstick; microscopy on centrifuged deposit.",
    analytes: [
      {
        kind: "choice",
        name: "Colour",
        options: ["Pale yellow", "Straw", "Amber", "Dark yellow", "Reddish"],
        normal: ["Pale yellow", "Straw"],
        refText: "Pale yellow",
      },
      {
        kind: "choice",
        name: "Appearance",
        options: ["Clear", "Slightly turbid", "Turbid"],
        normal: ["Clear"],
        refText: "Clear",
      },
      { kind: "numeric", name: "Reaction (pH)", range: { low: 5, high: 8 } },
      {
        kind: "numeric",
        name: "Specific Gravity",
        range: { low: 1.005, high: 1.03 },
      },
      {
        kind: "choice",
        name: "Protein (Albumin)",
        options: ["Nil", "Trace", "1+", "2+", "3+"],
        normal: ["Nil"],
        refText: "Nil",
      },
      {
        kind: "choice",
        name: "Glucose",
        options: ["Nil", "Trace", "1+", "2+", "3+"],
        normal: ["Nil"],
        refText: "Nil",
      },
      {
        kind: "choice",
        name: "Ketone Bodies",
        options: ["Nil", "Trace", "1+", "2+"],
        normal: ["Nil"],
        refText: "Nil",
      },
      {
        kind: "choice",
        name: "Bile Salts",
        options: ["Absent", "Present"],
        normal: ["Absent"],
        refText: "Absent",
      },
      {
        kind: "choice",
        name: "Bile Pigments",
        options: ["Absent", "Present"],
        normal: ["Absent"],
        refText: "Absent",
      },
      {
        kind: "choice",
        name: "Urobilinogen",
        options: ["Normal", "Increased"],
        normal: ["Normal"],
        refText: "Normal",
      },
      { kind: "numeric", name: "Pus Cells (WBC)", unit: "/hpf", range: { high: 5 } },
      { kind: "numeric", name: "Red Blood Cells", unit: "/hpf", range: { high: 2 } },
      { kind: "numeric", name: "Epithelial Cells", unit: "/hpf", range: { high: 5 } },
      {
        kind: "choice",
        name: "Casts",
        options: ["Nil", "Hyaline", "Granular", "Pus cell casts"],
        normal: ["Nil"],
        refText: "Nil",
      },
      {
        kind: "choice",
        name: "Crystals",
        options: ["Nil", "Calcium oxalate", "Uric acid", "Triple phosphate"],
        normal: ["Nil"],
        refText: "Nil",
      },
      {
        kind: "choice",
        name: "Bacteria",
        options: ["Nil", "Occasional", "Numerous"],
        normal: ["Nil"],
        refText: "Nil",
      },
    ],
  },

  "Dengue NS1 Antigen": {
    specimen: "Serum",
    note: "NS1 antigen capture ELISA. A non-reactive result in the first five days of fever does not exclude dengue.",
    analytes: [
      {
        kind: "choice",
        name: "Dengue NS1 Antigen",
        options: ["Non-reactive", "Reactive"],
        normal: ["Non-reactive"],
        refText: "Non-reactive",
      },
    ],
  },

  "Widal Test": {
    specimen: "Serum",
    note: "Tube agglutination. A titre of 1:160 or above, or a four-fold rise in paired sera, is significant.",
    analytes: [
      {
        kind: "choice",
        name: 'S. typhi "O" Antigen',
        options: ["Non-reactive", "1:20", "1:40", "1:80", "1:160", "1:320"],
        normal: ["Non-reactive", "1:20", "1:40", "1:80"],
        refText: "≤ 1:80",
      },
      {
        kind: "choice",
        name: 'S. typhi "H" Antigen',
        options: ["Non-reactive", "1:20", "1:40", "1:80", "1:160", "1:320"],
        normal: ["Non-reactive", "1:20", "1:40", "1:80"],
        refText: "≤ 1:80",
      },
      {
        kind: "choice",
        name: 'S. paratyphi "AH" Antigen',
        options: ["Non-reactive", "1:20", "1:40", "1:80", "1:160", "1:320"],
        normal: ["Non-reactive", "1:20", "1:40", "1:80"],
        refText: "≤ 1:80",
      },
      {
        kind: "choice",
        name: 'S. paratyphi "BH" Antigen',
        options: ["Non-reactive", "1:20", "1:40", "1:80", "1:160", "1:320"],
        normal: ["Non-reactive", "1:20", "1:40", "1:80"],
        refText: "≤ 1:80",
      },
    ],
  },

  "C-Reactive Protein (CRP)": {
    specimen: "Serum",
    note: "Quantitative immunoturbidimetric assay.",
    analytes: [
      {
        kind: "numeric",
        name: "C-Reactive Protein",
        unit: "mg/L",
        range: { high: 6, critHigh: 100 },
      },
    ],
  },

  "Blood Grouping & Rh Typing": {
    specimen: "Whole blood (EDTA)",
    note: "Forward and reverse grouping by tube method.",
    analytes: [
      { kind: "choice", name: "ABO Blood Group", options: ["A", "B", "AB", "O"], refText: "–" },
      { kind: "choice", name: "Rh (D) Typing", options: ["Positive", "Negative"], refText: "–" },
    ],
  },

  "Blood Culture & Sensitivity": {
    specimen: "Whole blood (EDTA)",
    note: "Automated continuous-monitoring blood culture system. Sensitivity by Kirby-Bauer disc diffusion.",
    analytes: [
      {
        kind: "choice",
        name: "Culture, Aerobic (48 hours)",
        options: ["No growth", "Growth seen"],
        normal: ["No growth"],
        refText: "No growth",
      },
      // A growth is reported with its organism and sensitivity, never alone
      // (results are entered once and cannot be completed later); no growth
      // carries neither. The placeholders are prompts with no clinical
      // content (UI-03): never an organism or a sensitivity pattern.
      {
        kind: "text",
        name: "Organism Isolated",
        refText: "–",
        placeholder: "Organism, as identified",
        requiredWhen: { analyte: "Culture, Aerobic (48 hours)", values: ["Growth seen"] },
      },
      {
        kind: "text",
        name: "Antibiotic Sensitivity",
        refText: "–",
        placeholder: "Antibiotics tested: sensitive / resistant",
        requiredWhen: { analyte: "Culture, Aerobic (48 hours)", values: ["Growth seen"] },
      },
    ],
  },
};

/**
 * Investigations a consultant can order that carry no specimen — they are
 * performed and reported by Radiology, not by the laboratory bench. They are
 * named here so the pending-samples worklist can leave them alone instead of
 * asking a phlebotomist to draw blood for a chest film.
 */
export const IMAGING_TESTS: Record<string, string> = {
  "X-Ray Chest PA View": "X-Ray",
  "X-Ray Limb / Joint (AP & Lateral)": "X-Ray",
  "Ultrasound Abdomen & Pelvis": "Ultrasound",
  "CT Brain (Plain)": "CT",
  "Electrocardiogram (ECG)": "ECG",
  "2D Echocardiography": "Echo",
};

export function isImaging(testName: string): boolean {
  return testName in IMAGING_TESTS;
}

/**
 * An older imaging lab order and the radiology order the desk registered for
 * the same study are one study (billing charges the pair once, `unbilledItemsOf`).
 * For one visit, both lists oldest first: each radiology order takes the oldest
 * imaging lab order of the same study name not yet taken. Returns each radiology
 * order's pair and the imaging lab orders left unmatched (on no worklist).
 */
export function matchImagingLabOrders<L extends { testName: string }, R extends { studyName: string }>(
  imagingLabs: readonly L[],
  studies: readonly R[]
): { pairOf: Map<R, L>; unmatched: L[] } {
  const waiting = new Map<string, L[]>();
  for (const l of imagingLabs) waiting.set(l.testName, [...(waiting.get(l.testName) ?? []), l]);
  const pairOf = new Map<R, L>();
  for (const r of studies) {
    const pair = waiting.get(r.studyName)?.shift();
    if (pair) pairOf.set(r, pair);
  }
  const taken = new Set<L>(pairOf.values());
  return { pairOf, unmatched: imagingLabs.filter((l) => !taken.has(l)) };
}

/**
 * The template for a test. A name the catalogue does not carry still results —
 * as a single free-text line — so an investigation added to the service master
 * later can never become a dead end on the bench.
 */
export function templateFor(testName: string): LabTest {
  return (
    LAB_TESTS[testName] ?? {
      specimen: "Serum",
      analytes: [{ kind: "text", name: testName, refText: "–" }],
    }
  );
}

/** Resolve a possibly sex-specific range against the patient being reported. */
export function rangeFor(range: Range | SexedRange, sex: string): Range {
  if ("M" in range || "F" in range) {
    const s = range as SexedRange;
    return sex === "F" ? s.F : s.M;
  }
  return range as Range;
}

/** "13.0 – 17.0", "< 200", "> 40" — the text stored on the result row. */
export function refText(a: Analyte, sex: string): string {
  if (a.kind === "numeric") {
    const r = rangeFor(a.range, sex);
    const lo = r.low !== undefined ? fmtBound(r.low) : undefined;
    const hi = r.high !== undefined ? fmtBound(r.high) : undefined;
    if (lo !== undefined && hi !== undefined) return `${lo} – ${hi}`;
    if (hi !== undefined) return `< ${hi}`;
    if (lo !== undefined) return `> ${lo}`;
    return "–";
  }
  return a.refText ?? "–";
}

/** Cell counts read better grouped; decimals must not be dropped. */
function fmtBound(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) >= 1000) return n.toLocaleString("en-IN");
  return String(n);
}

/**
 * The whole-number part of a value: plain digits, or digits grouped by commas
 * in the international ("12,345,678") or Indian ("1,23,45,678") style. A comma
 * anywhere else is not grouping.
 */
const WHOLE = String.raw`(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3}|\d+)`;
const NUMBER = new RegExp(String.raw`^[-+]?(?:${WHOLE}(?:\.\d*)?|\.\d+)(?:e[-+]?\d+)?$`, "i");

/**
 * Tolerates "5,400", "1,23,456", "< 0.1", "1.02 ": anything a bench user
 * actually types. Anything that is not a plain decimal number once a leading
 * comparator is set aside ("abc", "12 mg", "0x1A", "Infinity") is not a number:
 * null. Nor is a comma that is not digit grouping: "0,5" is never read as 5,
 * nor "1,2" as 12.
 */
export function parseValue(raw: string): number | null {
  const cleaned = raw.trim().replace(/^[<>≤≥]\s*/, "").trim();
  if (!NUMBER.test(cleaned)) return null;
  const n = Number(cleaned.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** One analyte's value as it will be stored: exactly what was entered or chosen. */
export type EnteredValue = { analyte: Analyte; value: string };

export type EntryCheck = { ok: true; values: EnteredValue[] } | { ok: false; error: string };

/** "A, B and C", or "A, B, C and 9 more" for a long list. */
function nameList(names: string[]): string {
  const shown = names.length > 4 ? names.slice(0, 3) : names;
  const rest = names.length - shown.length;
  const items = rest > 0 ? [...shown, `${rest} more`] : shown;
  return items.length === 1 ? items[0] : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A submitted value echoed back in a message: quoted, and cut short if long. */
function quoted(value: string): string {
  return `"${value.length > 24 ? `${value.slice(0, 24)}...` : value}"`;
}

/**
 * The server's check on a submitted analyte grid, before anything is stored.
 * Nothing is defaulted and nothing is inferred: what the bench user entered or
 * chose is what is stored, or nothing is.
 *
 * - every choice analyte must carry one of its own options, exactly as listed;
 *   a missing choice or one the list does not offer refuses the whole entry;
 * - every numeric analyte must carry a number (`parseValue`); a missing or
 *   unreadable value refuses the whole entry;
 * - a free-text analyte tied to a choice (`requiredWhen`: a culture's organism
 *   and sensitivity) must be entered when that choice calls for it ("Growth
 *   seen") and left blank when it does not ("No growth");
 * - other free-text analytes are optional and a blank one is simply not
 *   stored, but at least one value must be present.
 *
 * `valueOf(i)` is the trimmed value posted for the i-th analyte (`v_<i>`), ""
 * when absent. On refusal, `error` says what to correct, starting "Nothing was
 * saved." so the user knows no value was kept.
 */
export function checkEntry(analytes: readonly Analyte[], valueOf: (index: number) => string): EntryCheck {
  const missing: string[] = [];
  const offList: string[] = [];
  const notNumber: string[] = [];
  const values: EnteredValue[] = [];

  analytes.forEach((a, i) => {
    const value = valueOf(i).trim();
    if (a.kind === "text") {
      if (value) values.push({ analyte: a, value });
      return;
    }
    if (!value) {
      missing.push(a.name);
      return;
    }
    if (a.kind === "choice" && !a.options.includes(value)) {
      offList.push(`${quoted(value)} is not a listed result for ${a.name}`);
      return;
    }
    if (a.kind === "numeric" && parseValue(value) === null) {
      notNumber.push(`${a.name} must be a number, and ${quoted(value)} is not one`);
      return;
    }
    values.push({ analyte: a, value });
  });

  // Text tied to a choice, grouped by that choice. A choice that is itself
  // missing or unlisted is already reported above, so its texts are not judged.
  const tied = new Map<number, { needed: string[]; notWanted: string[] }>();
  analytes.forEach((a, i) => {
    if (a.kind !== "text" || !a.requiredWhen) return;
    const rule = a.requiredWhen;
    const c = analytes.findIndex((b) => b.kind === "choice" && b.name === rule.analyte);
    const choice = c >= 0 ? analytes[c] : undefined;
    if (!choice || choice.kind !== "choice") return;
    const chosen = valueOf(c).trim();
    if (!choice.options.includes(chosen)) return;
    const entered = valueOf(i).trim() !== "";
    const wanted = rule.values.includes(chosen);
    if (wanted === entered) return;
    const group = tied.get(c) ?? { needed: [], notWanted: [] };
    (wanted ? group.needed : group.notWanted).push(a.name);
    tied.set(c, group);
  });
  const dependent: string[] = [];
  for (const [c, { needed, notWanted }] of tied) {
    const said = `${analytes[c].name} is ${quoted(valueOf(c).trim())}`;
    if (needed.length > 0) dependent.push(`${said}, so enter ${nameList(needed)}`);
    if (notWanted.length > 0) dependent.push(`${said}, so leave ${nameList(notWanted)} blank`);
  }

  const problems = [
    ...(missing.length > 0 ? [`Enter or choose a result for ${nameList(missing)}`] : []),
    ...offList,
    ...notNumber,
    ...dependent,
  ];
  if (problems.length > 0) return { ok: false, error: `Nothing was saved. ${problems.join(". ")}.` };
  if (values.length === 0) return { ok: false, error: "Nothing was saved. Enter at least one value." };
  return { ok: true, values };
}

/**
 * The single place a flag is decided. Called once, at entry, and the answer is
 * written to `lab_result.flag` — the report never re-derives it, so a later
 * edit to a reference range cannot silently restate a released result.
 */
export function deriveFlag(a: Analyte, value: string, sex: string): Flag {
  const v = value.trim();
  if (!v) return "normal";

  if (a.kind === "numeric") {
    const n = parseValue(v);
    if (n === null) return "normal";
    const r = rangeFor(a.range, sex);
    if (r.critLow !== undefined && n <= r.critLow) return "critical";
    if (r.critHigh !== undefined && n >= r.critHigh) return "critical";
    if (r.low !== undefined && n < r.low) return "low";
    if (r.high !== undefined && n > r.high) return "high";
    return "normal";
  }

  if (a.kind === "choice") {
    // No normal set means the result is informational — a blood group is
    // neither high nor low.
    if (!a.normal) return "normal";
    return a.normal.some((o) => o.toLowerCase() === v.toLowerCase()) ? "normal" : "high";
  }

  return "normal";
}

/**
 * How a flag reads to a human. Qualitative results have no direction, so the
 * generic "Abnormal" is used wherever the analyte is not numeric.
 */
export function flagLabel(flag: Flag, kind: Analyte["kind"] | "numeric" = "numeric"): string {
  if (flag === "normal") return "Normal";
  if (flag === "critical") return "Critical";
  if (kind !== "numeric") return "Abnormal";
  return flag === "high" ? "High" : "Low";
}

/**
 * The monochrome marker. Colour is an aid on screen and absent on a mono laser
 * printer, so every abnormal result also carries a letter: H above range, L
 * below, A for a qualitative abnormality, and a trailing asterisk for a value
 * past the panic limit.
 */
export function flagMark(flag: Flag, kind: Analyte["kind"] | "numeric" = "numeric"): string {
  if (flag === "normal") return "";
  if (kind !== "numeric") return flag === "critical" ? "A *" : "A";
  if (flag === "critical") return "C *";
  return flag === "high" ? "H" : "L";
}

/** Abnormal results are the ones a reporting pathologist scans for first. */
export function isAbnormal(flag: string): boolean {
  return flag === "low" || flag === "high" || flag === "critical";
}

/**
 * `LAB/2026/00042` — the sticker number that goes on the tube. Made once, when
 * the sample is collected, and stored on it (`lab_sample.sample_no`): every
 * screen and the printed report show the stored number, never this recomputed.
 */
export function sampleNo(serial: number, on: Date = new Date()): string {
  return `LAB/${on.getFullYear()}/${String(serial).padStart(5, "0")}`;
}

/** "18 min", "3 h 05 m", "2 d 4 h" — how long a queue row has been waiting. */
export function waitedFor(from: Date, now: Date = new Date()): string {
  const mins = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 60_000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const m = mins % 60;
  if (hours < 24) return m ? `${hours} h ${String(m).padStart(2, "0")} m` : `${hours} h`;
  const days = Math.floor(hours / 24);
  const h = hours % 24;
  return h ? `${days} d ${h} h` : `${days} d`;
}
