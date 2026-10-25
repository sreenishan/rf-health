/**
 * The question Release Report asks before it releases (owner decision D-43 A; the wording UI-23 proposed):
 * how many results, how many of them outside their reference range, how many critical, and as whom.
 * "Release 9 results (4 outside range, 0 critical) as Kavitha Suresh?"
 *
 * `outside` counts every flagged result (critical ones too), as the Results panel's "4 of 9 outside the
 * reference range" does. Pure, so tests/lab-result-screen-rules.spec.ts holds the wording.
 */
export function releasePrompt({
  results,
  outside,
  critical,
  by,
}: {
  results: number;
  outside: number;
  critical: number;
  /** The signed-in login's name; the clause is left out when there is none. */
  by?: string | null;
}): string {
  const count = `${results} result${results === 1 ? "" : "s"}`;
  const who = by?.trim() ? ` as ${by.trim()}` : "";
  return `Release ${count} (${outside} outside range, ${critical} critical)${who}?`;
}
