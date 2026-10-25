/**
 * UI-37: the search over a worklist or an archive, a plain GET filter. The
 * query is the page's `q` parameter (a link, Back and a shared URL keep it);
 * it narrows the rows the page has already read, over what each row already
 * shows (the patient's name, the UHID, what was ordered). Nothing is read
 * again from the database and nothing is written, so no row appears that the
 * list did not already hold.
 *
 * Every word of the query must appear in one of the row's facts, case and
 * spacing ignored, so "meena cbc" finds Meena's complete blood count. One
 * rule for Released Reports, the dispensing worklist and Reported Studies.
 * Pure: no server import, so the rule specs read it directly.
 */

/** The longest query kept; the field allows no more. */
export const LIST_QUERY_MAX = 100;

/** The query as typed, spacing collapsed and trimmed; "" when there is none. A repeated `q` takes its first value. */
export function listQuery(q: string | string[] | undefined): string {
  const first = Array.isArray(q) ? q[0] : q;
  return (first ?? "").replace(/\s+/g, " ").trim().slice(0, LIST_QUERY_MAX).trim();
}

/** True when every word of the query appears in one of the facts (a missing fact is empty). */
export function listMatches(facts: readonly (string | null | undefined)[], query: string): boolean {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  if (words.length === 0) return true;
  // One line per fact, so a word is only ever found inside one of them.
  const text = facts.map((f) => f ?? "").join("\n").toLowerCase();
  return words.every((w) => text.includes(w));
}
