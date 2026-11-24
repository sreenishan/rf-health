import { inr } from "@/lib/money";

/**
 * The questions the billing screen's two one-way commits ask before they act
 * (owner decision D-43 A: an inline "Confirm · Back" step, src/components/
 * confirm-submit.tsx). Each says what will happen, with the figures the
 * screen already shows beside the button, so the clerk confirms the bill they
 * are looking at. Pure: no database and no server-only import, so the rule
 * specs read it too.
 */

/**
 * Generate Final Bill: the gross, how many lines, and what the counter then
 * collects (or the credit left over), as the rail's settlement stack says it.
 * "Generate the final bill for ₹4,250 (6 lines, balance due ₹1,250)? Its
 * charges are then final."
 */
export function finalBillPrompt(bill: {
  /** The gross of the posted lines. */
  gross: number;
  /** How many lines are posted. */
  lines: number;
  /** The patient's balance as a magnitude (the rail's Balance Due or Credit). */
  balance: number;
  /** True when what the patient paid (receipts, any admission advance) exceeds the patient share (Credit). */
  excess: boolean;
}): string {
  const lines = `${bill.lines} line${bill.lines === 1 ? "" : "s"}`;
  const due = bill.excess ? `credit ${inr(bill.balance)}` : `balance due ${inr(bill.balance)}`;
  return `Generate the final bill for ${inr(bill.gross)} (${lines}, ${due})? Its charges are then final.`;
}

/**
 * Void Bill: which bill, and for how much, and what voiding does (the words of
 * the Void This Bill panel, shortened). "Void bill RFH/B/2026/00012 for
 * ₹4,250? It stays on record and the visit reopens for billing."
 */
export function voidBillPrompt(bill: {
  /** The raised bill's number, as the heading shows it. */
  billNo: string;
  /** Its gross. */
  gross: number;
}): string {
  return `Void bill ${bill.billNo} for ${inr(bill.gross)}? It stays on record and the visit reopens for billing.`;
}
