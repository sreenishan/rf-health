/**
 * Postgres aborted the transaction to break a deadlock (SQLSTATE 40P01): two
 * requests each held a row the other needed, such as two clerks reserving and
 * admitting into crossing beds at the same instant. Nothing was written; the
 * request that loses is treated like any other "that bed is no longer free".
 */
export function isDeadlock(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "40P01" || err?.cause?.code === "40P01";
}
