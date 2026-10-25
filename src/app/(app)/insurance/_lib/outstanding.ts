/**
 * D-17 (owner decision A, GAP-071; D3-4 in the UI Batch 2/3 report): the claim
 * screen's live "Outstanding after this" line, under the settlement's two
 * amounts, which start empty. It says what the claim will still be owed if the
 * settlement is recorded with the amounts as typed.
 *
 * It reads the two fields exactly as the server will (recordClaimOutcome in
 * src/app/actions/insurance.ts): whole rupees, never negative, the settled
 * amount capped at the claim and the disallowed amount at what the settled
 * amount leaves, an empty field read as 0. The outstanding is what neither
 * covers, as `recovery()` in ./data.ts works it out once the claim is closed.
 * tests/claim-outstanding-rules.spec.ts holds the two to the same reading.
 *
 * Pure: no imports, nothing written. The line only shows; nothing is sent.
 */

/** Whole rupees, never negative, optionally capped at a ceiling: the server's `rupees()`. */
export function wholeRupees(value: string | null | undefined, cap?: number): number {
  const n = Math.max(0, Math.round(Number(value)) || 0);
  return cap === undefined ? n : Math.min(n, cap);
}

export type SettlementPreview = {
  /** The settled amount as it would be recorded. */
  settled: number;
  /** The disallowed amount as it would be recorded. */
  disallowed: number;
  /** What would still be owed on the claim afterwards. */
  outstanding: number;
};

/** The settlement the server would record from these two typed values, and what it leaves outstanding. */
export function outstandingAfter(
  claimed: number,
  settledInput: string | null | undefined,
  disallowedInput: string | null | undefined
): SettlementPreview {
  const settled = wholeRupees(settledInput, claimed);
  const disallowed = wholeRupees(disallowedInput, claimed - settled);
  return { settled, disallowed, outstanding: Math.max(0, claimed - settled - disallowed) };
}
