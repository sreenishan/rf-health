import { inr } from "@/lib/money";

/**
 * The question Submit Claim asks before it acts (owner decision D-43 A: an
 * inline "Confirm · Back" step, src/components/confirm-submit.tsx). It says
 * what will happen, with the figures the Raise Claim panel already shows
 * beside the button, and the one consequence that cannot be undone from the
 * billing desk: a bill with a claim filed against it can no longer be voided
 * (voidBill in src/app/actions/billing.ts refuses it). Pure: no database and
 * no server-only import, so the rule specs read it too.
 *
 * "Submit claim RFH/CL/2026/00012 to Arogya TPA Services for ₹4,250? Once it
 * is filed, bill RFH/B/2026/00012 can no longer be voided."
 */
export function submitClaimPrompt(claim: {
  /** The number the claim gets if submitted now, as the panel shows it. */
  claimNo: string;
  /** The payer's name. */
  payer: string;
  /** The claimed amount: the payer's share of the final bill. */
  amount: number;
  /** The final bill's number. */
  billNo: string;
}): string {
  return `Submit claim ${claim.claimNo} to ${claim.payer} for ${inr(claim.amount)}? Once it is filed, bill ${claim.billNo} can no longer be voided.`;
}
