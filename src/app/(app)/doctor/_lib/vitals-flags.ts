/**
 * The two vitals flags, as words (D-45, approved A with the owner's clinical confirmation, 22 Oct 2026). One
 * rule for the gauge (`vitalsReadings`), the queue line and every vitals history table (`HistoryReading` in
 * ./vitals), so a reading never flags in one place and not in another. Pure: no imports, so a pure spec holds
 * the thresholds.
 *
 *   Fever      temperature at or above 100.4 °F
 *   Low SpO₂   oxygen saturation below 94 %
 *
 * Only these two: they mean the same at any age. A pulse of 118 is a red flag in an adult and unremarkable in
 * a small child, so the rate is never flagged. Readings are free text ("148/92 (left arm)", "92% on air"); a
 * flag reads the leading number only, exactly as the gauge does, and a reading with no leading number is
 * never flagged.
 */

/** Fever at or above this temperature, in °F (the field's unit). */
export const FEVER_AT_F = 100.4;
/** Low below this saturation, in %. */
export const LOW_SPO2_BELOW = 94;

/** The word a history table shows beside a flagged temperature. */
export const FEVER = "Fever";
/** The word a history table shows beside a flagged saturation. */
export const LOW_SPO2 = "Low SpO₂";

export type HistoryFlag = typeof FEVER | typeof LOW_SPO2;

/** The leading number of a free-text reading ("101.2", "101.2 F", "92% on air"), or null when there is none. */
export function leadingNumber(raw: string | null | undefined): number | null {
  const m = /^([\d./]+)/.exec(raw?.trim() ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** A temperature (°F) at which the patient is febrile. */
export function isFever(temperatureF: number): boolean {
  return temperatureF >= FEVER_AT_F;
}

/** A saturation (%) below the threshold. */
export function isLowSpo2(saturation: number): boolean {
  return saturation < LOW_SPO2_BELOW;
}

/** "Fever" for a recorded temperature at or above 100.4 °F, else null. */
export function tempFlag(raw: string | null | undefined): typeof FEVER | null {
  const n = leadingNumber(raw);
  return n !== null && isFever(n) ? FEVER : null;
}

/** "Low SpO₂" for a recorded saturation below 94 %, else null. */
export function spo2Flag(raw: string | null | undefined): typeof LOW_SPO2 | null {
  const n = leadingNumber(raw);
  return n !== null && isLowSpo2(n) ? LOW_SPO2 : null;
}
