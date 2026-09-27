/**
 * Laboratory analyte master for the demo seed.
 *
 * Every panel here is a real panel with real analytes, real units and real
 * adult reference intervals. Nothing is a placeholder: a CBP reports its
 * differential, an LFT reports both bilirubin fractions and all three protein
 * figures, an RFT reports urea with the matching BUN.
 *
 * TWO INVARIANTS HOLD BY CONSTRUCTION, not by hand-checking:
 *
 *  1. `flagFor()` derives the low/normal/high/critical flag from the analyte's
 *     own reference interval. The seed never writes a flag it did not compute,
 *     so the printed report and the screen can never disagree about what was
 *     abnormal.
 *  2. Analytes that are arithmetically tied to one another — the differential
 *     count, the protein fractions, the bilirubin fractions, the lipid
 *     fractions, urea and BUN — are drawn from fixed tuples rather than
 *     independently, so a clinician reading the demo never sees a differential
 *     that adds to 112% or an albumin larger than the total protein.
 *
 * FULLY DETERMINISTIC. Variety comes from index arithmetic over fixed pools.
 */

export type Flag = "low" | "normal" | "high" | "critical";

type Bounds = { low: number; high: number; criticalLow?: number; criticalHigh?: number };

/** Some intervals are sex-specific — haemoglobin, PCV, creatinine, ESR. */
type Interval = Bounds | { M: Bounds; F: Bounds };

type NumericAnalyte = {
  kind: "numeric";
  name: string;
  unit: string;
  interval: Interval;
  /** Fixed pool of printed values. Parsed back out to derive the flag. */
  pool: string[];
};

type TitreAnalyte = {
  kind: "titre";
  name: string;
  /** Significant at more than this — the classic Widal cut-off. */
  cutoff: number;
  pool: string[];
};

type BinaryAnalyte = {
  kind: "binary";
  name: string;
  /** The reference result. Anything else is abnormal. */
  negative: string;
  abnormalFlag: "high" | "critical";
  pool: string[];
};

/** Blood group and Rh — reported, never flagged. */
type TypedAnalyte = { kind: "typed"; name: string };

type Analyte = NumericAnalyte | TitreAnalyte | BinaryAnalyte | TypedAnalyte;

export const REF_NOT_APPLICABLE = "Not applicable";
export const REF_NO_GROWTH = "No growth";

function boundsFor(interval: Interval, sex: string): Bounds {
  if ("low" in interval) return interval;
  return sex === "F" ? interval.F : interval.M;
}

/** Strips the Indian digit grouping a lab report prints counts with. */
export function num(text: string): number {
  return Number(text.replace(/,/g, ""));
}

function fmtBound(n: number): string {
  return n.toLocaleString("en-IN");
}

export function numericRefRange(b: Bounds): string {
  return `${fmtBound(b.low)} – ${fmtBound(b.high)}`;
}

/** The one place a flag is decided. Screens and the printed report read the stored value. */
export function flagForNumeric(value: string, b: Bounds): Flag {
  const v = num(value);
  if (b.criticalLow !== undefined && v <= b.criticalLow) return "critical";
  if (b.criticalHigh !== undefined && v >= b.criticalHigh) return "critical";
  if (v < b.low) return "low";
  if (v > b.high) return "high";
  return "normal";
}

/* ── Tied tuples ─────────────────────────────────────────────────────────────
 * Each row is internally consistent: the differential adds to 100, albumin plus
 * globulin equals the total protein, direct bilirubin never exceeds total,
 * LDL + HDL + VLDL equals the total cholesterol and VLDL is a fifth of the
 * triglycerides, BUN is urea divided by 2.14. */

/** Neutrophils / Lymphocytes / Eosinophils / Monocytes, each row summing to 100. */
const DIFFERENTIAL: string[][] = [
  ["62", "30", "3", "5"],
  ["78", "16", "2", "4"],
  ["55", "36", "4", "5"],
  ["84", "10", "2", "4"],
  ["68", "24", "3", "5"],
  ["48", "42", "6", "4"],
  ["72", "20", "3", "5"],
  ["86", "8", "2", "4"],
  ["58", "34", "4", "4"],
  ["52", "38", "6", "4"],
];

/** Total protein / albumin / globulin. */
const PROTEINS: string[][] = [
  ["7.2", "4.4", "2.8"],
  ["5.9", "2.8", "3.1"],
  ["7.6", "4.6", "3.0"],
  ["6.6", "3.4", "3.2"],
  ["8.0", "4.8", "3.2"],
  ["6.9", "4.1", "2.8"],
  ["6.2", "3.2", "3.0"],
  ["7.4", "4.5", "2.9"],
];

/** Total bilirubin / direct bilirubin. */
const BILIRUBIN: string[][] = [
  ["0.8", "0.2"],
  ["2.4", "1.1"],
  ["0.6", "0.1"],
  ["4.8", "3.2"],
  ["1.1", "0.3"],
  ["1.8", "0.7"],
  ["0.9", "0.2"],
  ["3.2", "1.9"],
];

/** SGOT / SGPT / alkaline phosphatase. */
const ENZYMES: string[][] = [
  ["28", "32", "96"],
  ["124", "168", "148"],
  ["22", "26", "84"],
  ["186", "242", "212"],
  ["34", "38", "110"],
  ["62", "78", "132"],
  ["19", "24", "72"],
  ["96", "114", "156"],
];

/** Total cholesterol / triglycerides / HDL / LDL / VLDL. */
const LIPIDS: string[][] = [
  ["178", "130", "46", "106", "26"],
  ["242", "210", "38", "162", "42"],
  ["164", "95", "52", "93", "19"],
  ["196", "145", "44", "123", "29"],
  ["218", "180", "40", "142", "36"],
  ["152", "85", "48", "87", "17"],
  ["268", "320", "34", "170", "64"],
  ["184", "120", "55", "105", "24"],
];

/** Blood urea / blood urea nitrogen / creatinine / uric acid. */
const RENAL: string[][] = [
  ["28", "13", "0.9", "5.2"],
  ["68", "32", "2.4", "8.1"],
  ["22", "10", "0.8", "4.4"],
  ["112", "52", "4.6", "9.4"],
  ["34", "16", "1.1", "6.0"],
  ["46", "21", "1.6", "7.4"],
  ["18", "8", "0.7", "3.8"],
  ["52", "24", "1.9", "6.8"],
];

/** Sodium / potassium / chloride / bicarbonate. */
const ELECTROLYTES: string[][] = [
  ["139", "4.2", "102", "25"],
  ["128", "3.1", "94", "20"],
  ["142", "4.6", "104", "26"],
  ["132", "5.6", "98", "18"],
  ["137", "3.9", "101", "24"],
  ["147", "4.4", "110", "28"],
  ["141", "3.4", "103", "23"],
  ["135", "4.8", "99", "22"],
];

/** Total T3 / total T4 / TSH. */
const THYROID: string[][] = [
  ["1.2", "8.4", "2.10"],
  ["0.6", "4.2", "12.60"],
  ["1.5", "9.8", "1.45"],
  ["2.4", "16.2", "0.08"],
  ["1.1", "7.6", "3.80"],
  ["0.9", "6.4", "5.90"],
  ["1.3", "10.2", "0.90"],
  ["1.6", "11.4", "2.70"],
];

/** pH / specific gravity / pus cells / RBCs / epithelial cells. */
const URINE: string[][] = [
  ["6.0", "1.015", "2", "0", "3"],
  ["5.5", "1.025", "18", "4", "6"],
  ["6.5", "1.010", "1", "0", "2"],
  ["7.0", "1.020", "9", "1", "4"],
  ["5.0", "1.030", "3", "0", "5"],
  ["6.0", "1.005", "24", "6", "8"],
  ["6.5", "1.018", "4", "1", "3"],
  ["5.5", "1.012", "2", "0", "4"],
];

/* ── Analyte definitions ─────────────────────────────────────────────────── */

const HAEMOGLOBIN: NumericAnalyte = {
  kind: "numeric",
  name: "Haemoglobin",
  unit: "g/dL",
  interval: {
    M: { low: 13.0, high: 17.0, criticalLow: 7.0 },
    F: { low: 12.0, high: 15.0, criticalLow: 7.0 },
  },
  pool: ["13.8", "11.2", "14.6", "9.4", "12.4", "15.2", "10.6", "13.1", "6.8", "12.9"],
};

const TOTAL_COUNT: NumericAnalyte = {
  kind: "numeric",
  name: "Total Leucocyte Count",
  unit: "/cumm",
  interval: { low: 4000, high: 11000, criticalLow: 2000, criticalHigh: 30000 },
  pool: ["7,200", "11,800", "5,400", "14,600", "9,100", "3,400", "8,600", "18,200", "6,300", "10,400"],
};

const PLATELETS: NumericAnalyte = {
  kind: "numeric",
  name: "Platelet Count",
  unit: "/cumm",
  interval: { low: 150000, high: 450000, criticalLow: 50000 },
  pool: [
    "2,44,000", "62,000", "1,86,000", "96,000", "3,10,000",
    "1,42,000", "78,000", "2,68,000", "1,24,000", "4,10,000",
  ],
};

const PCV: NumericAnalyte = {
  kind: "numeric",
  name: "Packed Cell Volume",
  unit: "%",
  interval: { M: { low: 40, high: 50 }, F: { low: 36, high: 46 } },
  pool: ["42", "34", "46", "30", "38", "44", "32", "40", "48", "36"],
};

const RBC_COUNT: NumericAnalyte = {
  kind: "numeric",
  name: "Red Blood Cell Count",
  unit: "millions/cumm",
  interval: { M: { low: 4.5, high: 5.5 }, F: { low: 3.8, high: 4.8 } },
  pool: ["4.8", "3.9", "5.1", "3.4", "4.4", "5.3", "4.1", "4.6", "3.7", "5.0"],
};

const NEUTROPHILS: NumericAnalyte = {
  kind: "numeric", name: "Neutrophils", unit: "%",
  interval: { low: 40, high: 75 }, pool: [],
};
const LYMPHOCYTES: NumericAnalyte = {
  kind: "numeric", name: "Lymphocytes", unit: "%",
  interval: { low: 20, high: 40 }, pool: [],
};
const EOSINOPHILS: NumericAnalyte = {
  kind: "numeric", name: "Eosinophils", unit: "%",
  interval: { low: 1, high: 6 }, pool: [],
};
const MONOCYTES: NumericAnalyte = {
  kind: "numeric", name: "Monocytes", unit: "%",
  interval: { low: 2, high: 10 }, pool: [],
};

const ESR: NumericAnalyte = {
  kind: "numeric",
  name: "Erythrocyte Sedimentation Rate",
  unit: "mm / 1st hour",
  interval: { M: { low: 0, high: 15 }, F: { low: 0, high: 20 } },
  pool: ["12", "38", "8", "54", "22", "16", "44", "6", "28", "18"],
};

const RBS: NumericAnalyte = {
  kind: "numeric",
  name: "Random Blood Sugar",
  unit: "mg/dL",
  interval: { low: 70, high: 140, criticalLow: 50, criticalHigh: 400 },
  pool: ["104", "186", "92", "268", "142", "118", "412", "78", "156", "96"],
};

const HBA1C: NumericAnalyte = {
  kind: "numeric",
  name: "Glycated Haemoglobin (HbA1c)",
  unit: "%",
  interval: { low: 4.0, high: 5.6 },
  pool: ["5.4", "7.8", "6.2", "9.6", "5.1", "8.4", "6.8", "5.6", "11.2", "7.1"],
};

const CRP: NumericAnalyte = {
  kind: "numeric",
  name: "C-Reactive Protein",
  unit: "mg/L",
  interval: { low: 0, high: 6, criticalHigh: 100 },
  pool: ["3", "48", "2", "96", "12", "5", "164", "1", "28", "6"],
};

const TOTAL_BILIRUBIN: NumericAnalyte = {
  kind: "numeric", name: "Total Bilirubin", unit: "mg/dL",
  interval: { low: 0.2, high: 1.2, criticalHigh: 15 }, pool: [],
};
const DIRECT_BILIRUBIN: NumericAnalyte = {
  kind: "numeric", name: "Direct Bilirubin", unit: "mg/dL",
  interval: { low: 0.0, high: 0.3 }, pool: [],
};
const SGOT: NumericAnalyte = {
  kind: "numeric", name: "SGOT (AST)", unit: "U/L", interval: { low: 5, high: 40 }, pool: [],
};
const SGPT: NumericAnalyte = {
  kind: "numeric", name: "SGPT (ALT)", unit: "U/L", interval: { low: 5, high: 41 }, pool: [],
};
const ALP: NumericAnalyte = {
  kind: "numeric", name: "Alkaline Phosphatase", unit: "U/L", interval: { low: 40, high: 129 }, pool: [],
};
const TOTAL_PROTEIN: NumericAnalyte = {
  kind: "numeric", name: "Total Protein", unit: "g/dL", interval: { low: 6.4, high: 8.3 }, pool: [],
};
const ALBUMIN: NumericAnalyte = {
  kind: "numeric", name: "Serum Albumin", unit: "g/dL", interval: { low: 3.5, high: 5.2 }, pool: [],
};
const GLOBULIN: NumericAnalyte = {
  kind: "numeric", name: "Serum Globulin", unit: "g/dL", interval: { low: 2.3, high: 3.5 }, pool: [],
};

const UREA: NumericAnalyte = {
  kind: "numeric", name: "Blood Urea", unit: "mg/dL",
  interval: { low: 15, high: 40, criticalHigh: 150 }, pool: [],
};
const BUN: NumericAnalyte = {
  kind: "numeric", name: "Blood Urea Nitrogen", unit: "mg/dL", interval: { low: 7, high: 18 }, pool: [],
};
const CREATININE: NumericAnalyte = {
  kind: "numeric", name: "Serum Creatinine", unit: "mg/dL",
  interval: { M: { low: 0.7, high: 1.3, criticalHigh: 6.0 }, F: { low: 0.6, high: 1.1, criticalHigh: 6.0 } },
  pool: [],
};
const URIC_ACID: NumericAnalyte = {
  kind: "numeric", name: "Serum Uric Acid", unit: "mg/dL",
  interval: { M: { low: 3.5, high: 7.2 }, F: { low: 2.6, high: 6.0 } }, pool: [],
};

const SODIUM: NumericAnalyte = {
  kind: "numeric", name: "Sodium", unit: "mEq/L",
  interval: { low: 135, high: 145, criticalLow: 120, criticalHigh: 160 }, pool: [],
};
const POTASSIUM: NumericAnalyte = {
  kind: "numeric", name: "Potassium", unit: "mEq/L",
  interval: { low: 3.5, high: 5.1, criticalLow: 2.5, criticalHigh: 6.5 }, pool: [],
};
const CHLORIDE: NumericAnalyte = {
  kind: "numeric", name: "Chloride", unit: "mEq/L", interval: { low: 98, high: 107 }, pool: [],
};
const BICARBONATE: NumericAnalyte = {
  kind: "numeric", name: "Bicarbonate", unit: "mEq/L",
  interval: { low: 22, high: 29, criticalLow: 10 }, pool: [],
};

const CHOLESTEROL: NumericAnalyte = {
  kind: "numeric", name: "Total Cholesterol", unit: "mg/dL", interval: { low: 0, high: 199 }, pool: [],
};
const TRIGLYCERIDES: NumericAnalyte = {
  kind: "numeric", name: "Triglycerides", unit: "mg/dL", interval: { low: 0, high: 149 }, pool: [],
};
const HDL: NumericAnalyte = {
  kind: "numeric", name: "HDL Cholesterol", unit: "mg/dL", interval: { low: 40, high: 60 }, pool: [],
};
const LDL: NumericAnalyte = {
  kind: "numeric", name: "LDL Cholesterol", unit: "mg/dL", interval: { low: 0, high: 99 }, pool: [],
};
const VLDL: NumericAnalyte = {
  kind: "numeric", name: "VLDL Cholesterol", unit: "mg/dL", interval: { low: 10, high: 30 }, pool: [],
};

const T3: NumericAnalyte = {
  kind: "numeric", name: "Total T3", unit: "ng/mL", interval: { low: 0.8, high: 2.0 }, pool: [],
};
const T4: NumericAnalyte = {
  kind: "numeric", name: "Total T4", unit: "µg/dL", interval: { low: 5.1, high: 14.1 }, pool: [],
};
const TSH: NumericAnalyte = {
  kind: "numeric", name: "TSH", unit: "µIU/mL", interval: { low: 0.27, high: 4.2 }, pool: [],
};

const URINE_PH: NumericAnalyte = {
  kind: "numeric", name: "Urine pH", unit: "", interval: { low: 4.6, high: 8.0 }, pool: [],
};
const SPECIFIC_GRAVITY: NumericAnalyte = {
  kind: "numeric", name: "Specific Gravity", unit: "", interval: { low: 1.005, high: 1.03 }, pool: [],
};
const PUS_CELLS: NumericAnalyte = {
  kind: "numeric", name: "Pus Cells", unit: "/hpf", interval: { low: 0, high: 5 }, pool: [],
};
const URINE_RBC: NumericAnalyte = {
  kind: "numeric", name: "Red Blood Cells", unit: "/hpf", interval: { low: 0, high: 2 }, pool: [],
};
const EPITHELIAL: NumericAnalyte = {
  kind: "numeric", name: "Epithelial Cells", unit: "/hpf", interval: { low: 0, high: 5 }, pool: [],
};

const NS1: BinaryAnalyte = {
  kind: "binary",
  name: "Dengue NS1 Antigen",
  negative: "Negative",
  abnormalFlag: "high",
  pool: ["Negative", "Positive", "Negative", "Positive", "Negative", "Negative"],
};

const CULTURE: BinaryAnalyte = {
  kind: "binary",
  name: "Aerobic Blood Culture",
  negative: "No growth after 48 hours of incubation",
  abnormalFlag: "critical",
  pool: [
    "No growth after 48 hours of incubation",
    "No growth after 48 hours of incubation",
    "Escherichia coli isolated, sensitive to Meropenem, Amikacin and Nitrofurantoin",
    "No growth after 48 hours of incubation",
    "Salmonella typhi isolated, sensitive to Ceftriaxone, Azithromycin and Cefixime",
  ],
};

const WIDAL_O: TitreAnalyte = {
  kind: "titre", name: "Salmonella typhi, O agglutinin", cutoff: 80,
  pool: ["1:40", "1:160", "1:80", "1:320", "1:40", "1:160"],
};
const WIDAL_H: TitreAnalyte = {
  kind: "titre", name: "Salmonella typhi, H agglutinin", cutoff: 80,
  pool: ["1:80", "1:320", "1:40", "1:160", "1:80", "1:160"],
};
const WIDAL_AH: TitreAnalyte = {
  kind: "titre", name: "Salmonella paratyphi, AH agglutinin", cutoff: 80,
  pool: ["1:40", "1:80", "1:40", "1:80", "1:40", "1:40"],
};
const WIDAL_BH: TitreAnalyte = {
  kind: "titre", name: "Salmonella paratyphi, BH agglutinin", cutoff: 80,
  pool: ["1:40", "1:40", "1:80", "1:40", "1:80", "1:40"],
};

const ABO: TypedAnalyte = { kind: "typed", name: "ABO Group" };
const RH: TypedAnalyte = { kind: "typed", name: "Rh (D) Typing" };

/* ── Panels, keyed by the exact `lab_order.test_name` the seed writes ─────── */

type Panel = {
  specimen: string;
  /** Analytes in report order. Tied groups are expanded by `resultsFor`. */
  analytes: Analyte[];
  /** Which tied tuple table feeds this panel, if any. */
  group?: "differential" | "proteins" | "bilirubin" | "enzymes" | "lipids" | "renal" | "electrolytes" | "thyroid" | "urine";
};

export const PANELS: Record<string, Panel> = {
  "Complete Blood Picture (CBP)": {
    specimen: "Whole blood (EDTA)",
    analytes: [HAEMOGLOBIN, TOTAL_COUNT, NEUTROPHILS, LYMPHOCYTES, EOSINOPHILS, MONOCYTES, PLATELETS, PCV, RBC_COUNT],
  },
  "Erythrocyte Sedimentation Rate (ESR)": { specimen: "Whole blood (EDTA)", analytes: [ESR] },
  "Random Blood Sugar (RBS)": { specimen: "Plasma (fluoride)", analytes: [RBS] },
  "HbA1c (Glycated Haemoglobin)": { specimen: "Whole blood (EDTA)", analytes: [HBA1C] },
  "Liver Function Test (LFT)": {
    specimen: "Serum",
    analytes: [TOTAL_BILIRUBIN, DIRECT_BILIRUBIN, SGOT, SGPT, ALP, TOTAL_PROTEIN, ALBUMIN, GLOBULIN],
  },
  "Renal Function Test (RFT)": {
    specimen: "Serum",
    analytes: [UREA, BUN, CREATININE, URIC_ACID, SODIUM, POTASSIUM],
  },
  "Serum Electrolytes (Na / K / Cl)": {
    specimen: "Serum",
    analytes: [SODIUM, POTASSIUM, CHLORIDE, BICARBONATE],
  },
  "Lipid Profile": {
    specimen: "Serum",
    analytes: [CHOLESTEROL, TRIGLYCERIDES, HDL, LDL, VLDL],
  },
  "Thyroid Profile (T3, T4, TSH)": { specimen: "Serum", analytes: [T3, T4, TSH] },
  "Urine Routine & Microscopy": {
    specimen: "Urine",
    analytes: [URINE_PH, SPECIFIC_GRAVITY, PUS_CELLS, URINE_RBC, EPITHELIAL],
  },
  "Dengue NS1 Antigen": { specimen: "Serum", analytes: [NS1] },
  "Widal Test": { specimen: "Serum", analytes: [WIDAL_O, WIDAL_H, WIDAL_AH, WIDAL_BH] },
  "C-Reactive Protein (CRP)": { specimen: "Serum", analytes: [CRP] },
  "Blood Grouping & Rh Typing": { specimen: "Whole blood (EDTA)", analytes: [ABO, RH] },
  "Blood Culture & Sensitivity": { specimen: "Whole blood (EDTA)", analytes: [CULTURE] },
};

/** The imaging studies that sit in the Laboratory service category but produce
 *  a radiology report, not an analyte. They never grow a sample or a result. */
export const IMAGING_TESTS = new Set<string>([
  "X-Ray Chest PA View",
  "X-Ray Limb / Joint (AP & Lateral)",
  "Electrocardiogram (ECG)",
  "2D Echocardiography",
  "Ultrasound Abdomen & Pelvis",
  "CT Brain (Plain)",
]);

/** Which tied tuple a grouped analyte reads, and at which position. */
const TIED: Record<string, { table: string[][]; col: number }> = {
  Neutrophils: { table: DIFFERENTIAL, col: 0 },
  Lymphocytes: { table: DIFFERENTIAL, col: 1 },
  Eosinophils: { table: DIFFERENTIAL, col: 2 },
  Monocytes: { table: DIFFERENTIAL, col: 3 },
  "Total Protein": { table: PROTEINS, col: 0 },
  "Serum Albumin": { table: PROTEINS, col: 1 },
  "Serum Globulin": { table: PROTEINS, col: 2 },
  "Total Bilirubin": { table: BILIRUBIN, col: 0 },
  "Direct Bilirubin": { table: BILIRUBIN, col: 1 },
  "SGOT (AST)": { table: ENZYMES, col: 0 },
  "SGPT (ALT)": { table: ENZYMES, col: 1 },
  "Alkaline Phosphatase": { table: ENZYMES, col: 2 },
  "Total Cholesterol": { table: LIPIDS, col: 0 },
  Triglycerides: { table: LIPIDS, col: 1 },
  "HDL Cholesterol": { table: LIPIDS, col: 2 },
  "LDL Cholesterol": { table: LIPIDS, col: 3 },
  "VLDL Cholesterol": { table: LIPIDS, col: 4 },
  "Blood Urea": { table: RENAL, col: 0 },
  "Blood Urea Nitrogen": { table: RENAL, col: 1 },
  "Serum Creatinine": { table: RENAL, col: 2 },
  "Serum Uric Acid": { table: RENAL, col: 3 },
  Sodium: { table: ELECTROLYTES, col: 0 },
  Potassium: { table: ELECTROLYTES, col: 1 },
  Chloride: { table: ELECTROLYTES, col: 2 },
  Bicarbonate: { table: ELECTROLYTES, col: 3 },
  "Total T3": { table: THYROID, col: 0 },
  "Total T4": { table: THYROID, col: 1 },
  TSH: { table: THYROID, col: 2 },
  "Urine pH": { table: URINE, col: 0 },
  "Specific Gravity": { table: URINE, col: 1 },
  "Pus Cells": { table: URINE, col: 2 },
  "Red Blood Cells": { table: URINE, col: 3 },
  "Epithelial Cells": { table: URINE, col: 4 },
};

/**
 * Per-patient clinical overrides, so the headline cases read as one illness
 * rather than as a scatter of unrelated numbers: the dengue patients really are
 * thrombocytopenic, the septic patient really has a neutrophil leucocytosis and
 * a positive blood culture, the ketoacidosis patient really is hyperglycaemic.
 * `values` pins one analyte, `rows` pins a whole tied tuple.
 */
export type ClinicalProfile = { values?: Record<string, string>; rows?: Record<string, number> };

export const CLINICAL_PROFILES: Record<string, ClinicalProfile> = {
  "Ramesh Chandra Reddy": {
    values: {
      "Random Blood Sugar": "268",
      "Glycated Haemoglobin (HbA1c)": "9.6",
      "Total Leucocyte Count": "14,600",
      "C-Reactive Protein": "96",
    },
    rows: { differential: 3, renal: 4 },
  },
  "Padmavathi Rani": {
    values: { "Total Leucocyte Count": "14,600", "C-Reactive Protein": "96" },
    rows: { differential: 1, electrolytes: 1 },
  },
  "Naresh Kumar Yadav": {
    values: {
      "Platelet Count": "62,000",
      "Total Leucocyte Count": "3,400",
      "Packed Cell Volume": "48",
      "Dengue NS1 Antigen": "Positive",
    },
    rows: { differential: 5, bilirubin: 5, enzymes: 5, proteins: 1, urine: 0 },
  },
  "Anil Kumar Reddy": {
    values: {
      "Platelet Count": "96,000",
      "Total Leucocyte Count": "3,400",
      "Dengue NS1 Antigen": "Positive",
    },
    rows: { differential: 5, enzymes: 1, electrolytes: 1 },
  },
  "Karthik Reddy Sangepu": {
    values: { "Platelet Count": "1,42,000", "Dengue NS1 Antigen": "Positive", "C-Reactive Protein": "28" },
    rows: { differential: 5, enzymes: 5, electrolytes: 4 },
  },
  "Shanthi Kumari Adepu": {
    values: { Haemoglobin: "9.4", "Packed Cell Volume": "30", "Potassium": "5.6" },
    rows: { renal: 3, electrolytes: 3 },
  },
  "Mohammed Abdul Rahman": {
    values: { Haemoglobin: "11.2" },
    rows: { renal: 1, electrolytes: 6 },
  },
  "Satyanarayana Murthy Ghanta": {
    values: {
      "Total Leucocyte Count": "18,200",
      "C-Reactive Protein": "164",
      "Aerobic Blood Culture": "Escherichia coli isolated, sensitive to Meropenem, Amikacin and Nitrofurantoin",
    },
    rows: { differential: 7, renal: 1, urine: 5 },
  },
  "Nagarjuna Rao Bollam": {
    values: { "Random Blood Sugar": "412", "Glycated Haemoglobin (HbA1c)": "11.2" },
    rows: { electrolytes: 3, renal: 5 },
  },
  "Krishna Murthy Sarma": {
    values: { "Glycated Haemoglobin (HbA1c)": "8.4" },
    rows: { lipids: 1, renal: 4 },
  },
  "Meenakshi Sundari": {
    values: { "Glycated Haemoglobin (HbA1c)": "7.8" },
    rows: { lipids: 6, electrolytes: 0 },
  },
  "Zainab Khatoon": {
    values: {
      "Salmonella typhi, O agglutinin": "1:320",
      "Salmonella typhi, H agglutinin": "1:160",
      "Total Leucocyte Count": "3,400",
    },
    rows: { differential: 5, enzymes: 5, bilirubin: 4 },
  },
  "Joshua Raj Kommu": {
    values: {
      "Salmonella typhi, O agglutinin": "1:160",
      "Aerobic Blood Culture":
        "Salmonella typhi isolated, sensitive to Ceftriaxone, Azithromycin and Cefixime",
    },
    rows: { differential: 5 },
  },
  "Aarav Reddy Kalluri": {
    values: { "Total Leucocyte Count": "18,200", "C-Reactive Protein": "96", Haemoglobin: "9.4" },
    rows: { differential: 1 },
  },
  "Mirza Aslam Baig": {
    values: { "Total Leucocyte Count": "14,600" },
    rows: { bilirubin: 1, enzymes: 1, proteins: 6, electrolytes: 1 },
  },
  "Rukhsana Begum": {
    values: { "Random Blood Sugar": "186", "Dengue NS1 Antigen": "Positive", "Platelet Count": "1,24,000" },
    rows: { differential: 5, urine: 3 },
  },
  "Venkateswara Rao Peddi": {
    rows: { lipids: 4, renal: 5 },
  },
  "Sailaja Reddy": {
    rows: { urine: 3, bilirubin: 0, enzymes: 0, proteins: 0 },
  },
  "Vijaya Lakshmi Rao": {
    values: { Haemoglobin: "11.2" },
    rows: { renal: 4 },
  },
};

export type SeedResult = {
  analyte: string;
  value: string;
  unit: string | null;
  refRange: string;
  flag: Flag;
};

const GROUP_OF_TABLE = new Map<string[][], string>([
  [DIFFERENTIAL, "differential"],
  [PROTEINS, "proteins"],
  [BILIRUBIN, "bilirubin"],
  [ENZYMES, "enzymes"],
  [LIPIDS, "lipids"],
  [RENAL, "renal"],
  [ELECTROLYTES, "electrolytes"],
  [THYROID, "thyroid"],
  [URINE, "urine"],
]);

/**
 * Every result row for one lab order. Deterministic: the same order id, test,
 * patient sex and profile always produce byte-identical rows.
 */
export function resultsFor(
  testName: string,
  orderId: number,
  sex: string,
  bloodGroup: string | null,
  profile: ClinicalProfile | undefined
): SeedResult[] {
  const panel = PANELS[testName];
  if (!panel) return [];

  const out: SeedResult[] = [];

  panel.analytes.forEach((a, i) => {
    // Spread the pool index with two coprime multipliers so consecutive orders
    // of the same panel do not repeat the same value.
    const spread = orderId * 7 + i * 11 + testName.length * 3;

    if (a.kind === "typed") {
      const group = bloodGroup ?? "O+";
      const value = a.name === "ABO Group" ? group.replace(/[+-]$/, "") : group.endsWith("-") ? "Negative" : "Positive";
      out.push({ analyte: a.name, value, unit: null, refRange: REF_NOT_APPLICABLE, flag: "normal" });
      return;
    }

    if (a.kind === "binary") {
      const forced = profile?.values?.[a.name];
      const value = forced ?? a.pool[spread % a.pool.length];
      out.push({
        analyte: a.name,
        value,
        unit: null,
        refRange: a.negative === "No growth after 48 hours of incubation" ? REF_NO_GROWTH : a.negative,
        flag: value === a.negative ? "normal" : a.abnormalFlag,
      });
      return;
    }

    if (a.kind === "titre") {
      const forced = profile?.values?.[a.name];
      const value = forced ?? a.pool[spread % a.pool.length];
      const titre = Number(value.split(":")[1] ?? "0");
      out.push({
        analyte: a.name,
        value,
        unit: null,
        refRange: `1:${a.cutoff} or less`,
        flag: titre > a.cutoff ? "high" : "normal",
      });
      return;
    }

    const bounds = boundsFor(a.interval, sex);
    const tied = TIED[a.name];
    let value: string;
    const forced = profile?.values?.[a.name];
    if (forced !== undefined) {
      value = forced;
    } else if (tied) {
      const groupName = GROUP_OF_TABLE.get(tied.table)!;
      const pinned = profile?.rows?.[groupName];
      const row = pinned !== undefined ? pinned % tied.table.length : (orderId * 5 + testName.length) % tied.table.length;
      value = tied.table[row][tied.col];
    } else {
      value = a.pool[spread % a.pool.length];
    }

    out.push({
      analyte: a.name,
      value,
      unit: a.unit === "" ? null : a.unit,
      refRange: numericRefRange(bounds),
      flag: flagForNumeric(value, bounds),
    });
  });

  return out;
}
