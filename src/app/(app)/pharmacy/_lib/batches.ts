/**
 * Batch state and first-expiry-first-out: pure maths over batches already read,
 * with no database import, so the counter, the server actions and a pure spec
 * all decide the same way which batch is suggested and which is refused.
 * `./data` re-exports everything here.
 */

/**
 * A batch inside this window is flagged amber. Ninety days is the usual
 * near-expiry review period in a hospital store: long enough to consume the
 * stock or move it, short enough that the flag still means something.
 */
export const EXPIRY_WARNING_DAYS = 90;

const DAY_MS = 86_400_000;

export type BatchState = "ok" | "expiring" | "expired";

export type StockBatch = {
  id: number;
  drugId: number;
  batchNo: string;
  expiryAt: Date;
  qtyOnHand: number;
  state: BatchState;
  /** Negative once the batch is past its expiry. */
  daysToExpiry: number;
};

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

export function batchState(expiryAt: Date, now: Date): BatchState {
  const days = daysBetween(now, expiryAt);
  if (days < 0) return "expired";
  return days <= EXPIRY_WARNING_DAYS ? "expiring" : "ok";
}

export function toStockBatch(
  row: { id: number; drugId: number; batchNo: string; expiryAt: Date; qtyOnHand: number },
  now: Date
): StockBatch {
  return {
    id: row.id,
    drugId: row.drugId,
    batchNo: row.batchNo,
    expiryAt: row.expiryAt,
    qtyOnHand: row.qtyOnHand,
    state: batchState(row.expiryAt, now),
    daysToExpiry: daysBetween(now, row.expiryAt),
  };
}

/**
 * The batch a pharmacist should reach for: nearest expiry among the batches
 * that are still in date and still hold something. Expired stock is never a
 * candidate: it is not stock, it is waste awaiting destruction.
 *
 * One issue comes out of one batch. Where the nearest-expiry batch cannot cover
 * the whole line, the suggestion is what that batch actually holds; the rest
 * stays outstanding and the next issue takes the next batch. That is how a
 * counter works, and it keeps "you cannot take more out of a box than is in it"
 * as a rule with no exceptions.
 */
export function pickBatch(batches: StockBatch[], want: number): { batch: StockBatch; qty: number } | null {
  const candidates = batches
    .filter((b) => b.state !== "expired" && b.qtyOnHand > 0)
    .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id);
  const batch = candidates[0];
  if (!batch) return null;
  return { batch, qty: Math.max(1, Math.min(want, batch.qtyOnHand)) };
}

/** Everything offerable in a batch picker: in-date first, then expired, so the
 *  suggested batch is the default and the refusable ones sit visibly below. */
export function pickerBatches(batches: StockBatch[]): StockBatch[] {
  const withStock = batches.filter((b) => b.qtyOnHand > 0);
  return [
    ...withStock
      .filter((b) => b.state !== "expired")
      .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id),
    ...withStock
      .filter((b) => b.state === "expired")
      .sort((a, b) => b.expiryAt.getTime() - a.expiryAt.getTime() || a.id - b.id),
  ];
}
