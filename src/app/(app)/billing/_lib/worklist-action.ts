/**
 * The one action on a Billable Encounters row (owner decision D-49 A, 19 Oct
 * 2026; UI-40): a link to the visit's billing screen, named for the next step
 * there, as the insurance lists name theirs ("Raise Claim", "Settle").
 *
 *  - Charges still to post, or nothing posted yet: "Post Charges", in the
 *    secondary look. The screen opens on its Unbilled Items and Add Charge.
 *  - Everything posted and at least one line on the bill: "Generate Final
 *    Bill", in the primary look, the one step left on that visit. The words
 *    are the billing screen's own button; this link only opens the screen,
 *    where that button (and any reason the bill cannot be raised yet) is.
 *
 * So a row whose work is done no longer looks the same as a row with work
 * outstanding, and the list has a primary button only where a bill is ready.
 * Pure: no data is read here.
 */

export type WorklistAction = {
  label: "Post Charges" | "Generate Final Bill";
  /** The primary look (filled teal); otherwise the secondary (white) look. */
  primary: boolean;
};

export function worklistAction(row: { unbilledCount: number; postedTotal: number }): WorklistAction {
  return row.unbilledCount === 0 && row.postedTotal > 0
    ? { label: "Generate Final Bill", primary: true }
    : { label: "Post Charges", primary: false };
}
