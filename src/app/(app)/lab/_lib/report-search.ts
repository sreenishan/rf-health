/**
 * UI-37: the search on Released Reports, a plain GET filter. The query is the
 * page's `q` parameter (a link, Back and a shared URL keep it); it narrows the
 * list the page has already read, over what each row already shows: the
 * patient's name, the UHID, the investigation and the sample number. Nothing
 * is read again from the database and nothing is written.
 *
 * Every word of the query must appear somewhere in those facts, case and
 * spacing ignored, so "meena cbc" finds Meena's complete blood count. Pure:
 * no server import, so the rule spec reads it directly.
 */

/** The facts of one released report the search reads. */
export type ReportSearchFields = {
  patientName: string;
  uhid: string;
  testName: string;
  sampleNo: string | null;
};

/** The longest query kept; the field allows no more. */
export const REPORT_QUERY_MAX = 100;

/** The query as typed, spacing collapsed and trimmed; "" when there is none. A repeated `q` takes its first value. */
export function reportQuery(q: string | string[] | undefined): string {
  const first = Array.isArray(q) ? q[0] : q;
  return (first ?? "").replace(/\s+/g, " ").trim().slice(0, REPORT_QUERY_MAX).trim();
}

/** True when every word of the query appears in the report's name, UHID, investigation or sample number. */
export function reportMatches(f: ReportSearchFields, query: string): boolean {
  const words = query.toLowerCase().split(" ").filter(Boolean);
  if (words.length === 0) return true;
  // One line per fact, so a word is only ever found inside one of them.
  const facts = [f.patientName, f.uhid, f.testName, f.sampleNo ?? ""].join("\n").toLowerCase();
  return words.every((w) => facts.includes(w));
}
