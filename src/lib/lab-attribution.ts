/**
 * Who a laboratory report names, as the result screen and the printed report
 * say it (owner decision D-03, option A, 19 Oct 2026; DG-03, DG-P2, CD-3).
 * Pure, so a pure spec can hold the wording.
 *
 * Captioned by fact. The login that released the report is named under its
 * signature line with "Released by · Laboratory". "Reporting Pathologist" is
 * printed only for a releaser linked to a consultant, which no laboratory or
 * administrator login can be today (`saveUser` keeps a consultant link for
 * doctor logins only), so that path waits for D-03 B (a lab login linked to a
 * pathology consultant). The login that entered the results
 * (`lab_result.entered_by`) is named on the result screen and on the print.
 * Nothing here changes who may release.
 *
 * The caption wording is for the owner's advisers to confirm (UI-41 P13, Q10):
 * it is `RELEASED_BY_CAPTION`, one line.
 */

/** The caption under a releaser who is not linked to a consultant. */
export const RELEASED_BY_CAPTION = "Released by · Laboratory";

/** The caption under a releaser linked to a consultant (D-03 B; no such login today). */
export const PATHOLOGIST_CAPTION = "Reporting Pathologist";

/** The caption for the releasing login: by its consultant link, never by its role. */
export function releaseCaption(releaser: { consultant: object | null } | null | undefined): string {
  return releaser?.consultant ? PATHOLOGIST_CAPTION : RELEASED_BY_CAPTION;
}

export const ENTERED_BY = "Entered by";
export const ENTERER_NOT_RECORDED = "Entered by: not recorded";

/**
 * The logins that entered an order's results: the `entered_by` of the rows
 * written at its first entry (the earliest `entered_at`), each once, in row
 * order. A row added later by a correction or an amendment (a value left blank
 * at entry, given then) is not part of the entry: the change that added it
 * names its author on the result screen. The print lists only amendments
 * after release, so a correction before release (and any row it adds) is not
 * attributed there. Rows that record no login are left out.
 */
export function enteredByIds(
  rows: readonly { id: number; enteredAt: Date; enteredBy: number | null }[]
): number[] {
  if (rows.length === 0) return [];
  const first = Math.min(...rows.map((r) => r.enteredAt.getTime()));
  const ids: number[] = [];
  for (const r of [...rows].sort((a, b) => a.id - b.id)) {
    if (r.enteredAt.getTime() !== first || r.enteredBy === null) continue;
    if (!ids.includes(r.enteredBy)) ids.push(r.enteredBy);
  }
  return ids;
}

/** "Kavitha Suresh", or null when no login is recorded. */
export function enterersName(names: readonly string[]): string | null {
  const known = names.map((n) => n.trim()).filter(Boolean);
  return known.length > 0 ? known.join(", ") : null;
}

/** "Entered by Kavitha Suresh", or "Entered by: not recorded". */
export function enteredByText(names: readonly string[]): string {
  const who = enterersName(names);
  return who ? `${ENTERED_BY} ${who}` : ENTERER_NOT_RECORDED;
}
