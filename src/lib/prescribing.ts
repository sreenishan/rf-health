import { unitNoun } from "./drug-identity";

/**
 * The prescribing vocabulary and the server's check on one prescription line.
 *
 * Pure (no database), so the pad (a client component) offers exactly the
 * values `addPrescription` accepts, and a pure spec can hold both to it. The
 * pad starts every one of these empty: the prescriber chooses each value, and
 * the server refuses anything that is not on these lists (a crafted or stale
 * form included), so what reaches the printed prescription and the pharmacy
 * counter is always readable.
 */

export const DOSE_OPTIONS = [
  "1 tab",
  "2 tabs",
  "1/2 tab",
  "1 cap",
  "5 ml",
  "10 ml",
  "1 sachet",
  "1 vial",
  "Apply locally",
] as const;

/** Indian prescribing shorthand: morning-afternoon-night. */
export const FREQUENCY_OPTIONS = [
  { value: "1-0-0", label: "1-0-0 · once daily, morning" },
  { value: "0-0-1", label: "0-0-1 · once daily, night" },
  { value: "1-0-1", label: "1-0-1 · twice daily (BD)" },
  { value: "1-1-1", label: "1-1-1 · thrice daily (TDS)" },
  { value: "1-1-1-1", label: "1-1-1-1 · four times daily (QID)" },
  { value: "0-1-0", label: "0-1-0 · once daily, afternoon" },
  { value: "SOS", label: "SOS · when required" },
  { value: "STAT", label: "STAT · immediately, single dose" },
] as const;

export const DURATION_OPTIONS = [
  "3 days",
  "5 days",
  "7 days",
  "10 days",
  "15 days",
  "1 month",
  "Continue",
] as const;

/** The pad's Drug choice for a drug the hospital pharmacy does not stock (written as free text). */
export const NOT_STOCKED = "not-stocked";

/** Longest free-text drug name the pad takes. */
export const DRUG_NAME_MAX = 120;

/**
 * The most one prescription line may ask for, in the drug's dispensing unit.
 * A plausibility ceiling, not a clinical rule: it stops a slipped key (99999
 * tablets) reaching the counter and the bill, and sits well above a three-month
 * course at four a day. Keyed by the drug-master form; a drug the pharmacy does
 * not stock has no known unit and takes the tablet ceiling.
 */
export const MAX_QUANTITY_BY_FORM: Record<string, number> = {
  Tablet: 360,
  Capsule: 360,
  Sachet: 120,
  Injection: 120,
  "IV Fluid": 60,
  Syrup: 20,
  Drops: 10,
  Ointment: 10,
};

export const MAX_QUANTITY_NOT_STOCKED = 360;

export function maxQuantity(form: string | null | undefined): number {
  return (form && MAX_QUANTITY_BY_FORM[form]) || MAX_QUANTITY_NOT_STOCKED;
}

/**
 * Why a pharmacist may not choose `item` (its drug-master form and label) as
 * the stock item for a line written without one (an older line, or a drug
 * written as not stocked), or null when they may. Such a line's quantity was written in no stated unit, so a quantity
 * above what one line of that form takes (20 bottles of syrup, 10 tubes) is not
 * read as that many of the item: the prescriber is asked to write the line
 * again with the drug chosen from the pad.
 */
export function mappedQuantityError(quantity: number, item: { form: string; label: string }): string | null {
  const cap = maxQuantity(item.form);
  if (quantity <= cap) return null;
  return `This line asks for ${quantity} in a unit the prescriber did not state, and one line of ${item.label} takes at most ${cap} ${unitNoun(item.form)}. Ask the prescriber to prescribe it again from the drug list. No stock item was recorded.`;
}

/** "Quantity (tablets)": the pad's quantity caption, in the unit the pharmacy will issue. */
export function quantityLabel(form: string | null | undefined, chosen: boolean): string {
  if (!chosen) return "Quantity";
  return form ? `Quantity (${unitNoun(form)})` : "Quantity (units)";
}

const DOSES: readonly string[] = DOSE_OPTIONS;
const FREQUENCIES: readonly string[] = FREQUENCY_OPTIONS.map((f) => f.value);
const DURATIONS: readonly string[] = DURATION_OPTIONS;

export type RxLineInput = {
  dose: string;
  frequency: string;
  duration: string;
  quantity: number;
  /** The drug-master form of the chosen item; null for a drug written as free text. */
  form: string | null;
};

/**
 * Why this line cannot be prescribed as sent, or null when it can. The same
 * wording reaches the doctor as the pad's error.
 */
export function prescriptionLineError(line: RxLineInput): string | null {
  if (!DOSES.includes(line.dose)) return "Choose the dose from the list.";
  if (!FREQUENCIES.includes(line.frequency)) return "Choose the frequency from the list.";
  if (!DURATIONS.includes(line.duration)) return "Choose the duration from the list.";
  if (!Number.isInteger(line.quantity) || line.quantity < 1) {
    return "Enter the quantity as a whole number, at least 1.";
  }
  const cap = maxQuantity(line.form);
  if (line.quantity > cap) {
    const unit = line.form ? unitNoun(line.form) : "units";
    return `${line.quantity} ${unit} is more than one prescription line takes (at most ${cap} ${unit}). Check the quantity.`;
  }
  return null;
}
