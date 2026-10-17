/**
 * Row ids in addresses (GAP-154). Every id column is a Postgres `integer`
 * (int4, serial), so a number beyond its range cannot name a row: asked of the
 * database it is an error ("out of range for type integer"), which reached the
 * user as HTTP 500. Routes parse the id first and answer "not found" instead.
 *
 * Pure, with no server imports, so it is unit tested.
 */

/** The largest value of a Postgres integer (int4): the range of every id column. */
export const MAX_ROW_ID = 2_147_483_647;

/**
 * The id a route segment or search parameter names: a whole number from 1 to
 * MAX_ROW_ID written in digits (leading zeros allowed), or null for anything
 * else (empty, signed, decimal, exponent, hex, or out of range). Null means
 * "no such row": answer not found, never ask the database.
 */
export function parseId(raw: string | number | null | undefined): number | null {
  const text = typeof raw === "number" ? String(raw) : String(raw ?? "").trim();
  if (!/^\d{1,12}$/.test(text)) return null;
  const n = Number(text);
  return n >= 1 && n <= MAX_ROW_ID ? n : null;
}
