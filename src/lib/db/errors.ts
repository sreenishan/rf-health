import { DrizzleQueryError } from "drizzle-orm";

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

/**
 * Postgres refused a duplicate value in a unique column or index (SQLSTATE
 * 23505): a second request wrote what the first already had, such as two
 * reversals of one bill line racing. Nothing was written by the request that
 * loses.
 */
export function isUniqueViolation(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "23505" || err?.cause?.code === "23505";
}

/**
 * The statement named a table that does not exist (SQLSTATE 42P01): a
 * deployment that reached the database before the migration creating it.
 */
export function isUndefinedTable(e: unknown): boolean {
  const err = e as { code?: string; cause?: { code?: string } } | null;
  return err?.code === "42P01" || err?.cause?.code === "42P01";
}

/**
 * What a script prints when it fails. Drizzle wraps a failed query in a
 * DrizzleQueryError whose message is the statement and every parameter
 * ("Failed query: ... params: ..."), with Postgres's own error as its cause.
 * The cause says what went wrong (a constraint, a refused connection), and the
 * parameters can be patient records (a restore passes a whole table as one),
 * so the cause's message is printed instead.
 */
export function failureMessage(e: unknown): unknown {
  if (e instanceof DrizzleQueryError && e.cause instanceof Error) return e.cause.message;
  return e instanceof Error ? e.message : e;
}
