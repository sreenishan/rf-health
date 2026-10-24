import { LAB_ORDER_STATUS } from "@/lib/constants";

/**
 * UI-22: where each laboratory test on the order pad stands, and what its released results flagged, so a
 * released critical value never looks like a normal one on the screen the round is written on. Display only:
 * the stage is derived from what has been recorded, exactly as the laboratory worklist derives it
 * (`stageOf` in lab/_lib/queries.ts), and only released values are counted. Pure, so a pure spec holds it.
 */

export type LabPadStage = keyof typeof LAB_ORDER_STATUS;

/** No sample: ordered. A sample, no result: collected. Results: resulted, or released (validated) once stamped. */
export function labStageFrom(p: { sampled: boolean; results: number; released: number }): LabPadStage {
  if (!p.sampled) return "ordered";
  if (p.results === 0) return "collected";
  return p.released > 0 ? "validated" : "resulted";
}

export type CriticalValue = { analyte: string; value: string; unit: string | null };

/** A test's released out-of-range values: each critical one, and how many others are high or low. */
export type ReleasedFlags = { critical: CriticalValue[]; abnormal: number };

/**
 * From a test's released result rows (any order; critical values keep the order given). A choice analyte's
 * abnormal value is stored as "high", so it counts with the high and low ones.
 */
export function releasedFlagsOf(
  rows: readonly { analyte: string; value: string; unit: string | null; flag: string }[]
): ReleasedFlags {
  return {
    critical: rows
      .filter((r) => r.flag === "critical")
      .map((r) => ({ analyte: r.analyte, value: r.value, unit: r.unit })),
    abnormal: rows.filter((r) => r.flag === "high" || r.flag === "low").length,
  };
}

/** "Critical: Potassium 6.9 mmol/L" (the value in force, as the alerts print it). */
export function criticalWords(v: CriticalValue): string {
  return `Critical: ${v.analyte} ${v.value}${v.unit ? ` ${v.unit}` : ""}`;
}

/** "Abnormal 2": released values outside their range that are not critical. */
export function abnormalWords(n: number): string {
  return `Abnormal ${n}`;
}

export function hasReleasedCritical(r: { releasedFlags: ReleasedFlags | null }): boolean {
  return (r.releasedFlags?.critical.length ?? 0) > 0;
}

/** The pad's order: tests holding a released critical value first, everything else as ordered (stable). */
export function criticalFirst<T extends { releasedFlags: ReleasedFlags | null }>(rows: readonly T[]): T[] {
  return [...rows].sort((a, b) => Number(hasReleasedCritical(b)) - Number(hasReleasedCritical(a)));
}
