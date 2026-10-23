/**
 * UI-37: the search on the dispensing worklist, a plain GET filter. The query
 * is the page's `q` parameter (a link, Back and a shared URL keep it); it
 * narrows the encounters the page has already read, over what each row
 * already shows of the patient: the name and the UHID. Nothing is read again
 * from the database and nothing is written, so no patient appears that the
 * worklist did not already list.
 *
 * Every word of the query must appear in the name or the UHID, case and
 * spacing ignored, so "meena 0412" finds Meena with UHID ...000412. Pure: no
 * server import, so the rule spec reads it directly.
 */

/** The facts of one worklist row the search reads. */
export type WorklistSearchFields = {
  patientName: string;
  uhid: string;
};

/** The longest query kept; the field allows no more. */
export const WORKLIST_QUERY_MAX = 100;

/** The query as typed, spacing collapsed and trimmed; "" when there is none. A repeated `q` takes its first value. */
export function worklistQuery(q: string | string[] | undefined): string {
  const first = Array.isArray(q) ? q[0] : q;
  return (first ?? "").replace(/\s+/g, " ").trim().slice(0, WORKLIST_QUERY_MAX).trim();
}

/** True when every word of the query appears in the patient's name or UHID. */
export function worklistMatches(f: WorklistSearchFields, query: string): boolean {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  if (words.length === 0) return true;
  // One line per fact, so a word is only ever found inside one of them.
  const facts = [f.patientName, f.uhid].join("\n").toLowerCase();
  return words.every((w) => facts.includes(w));
}
