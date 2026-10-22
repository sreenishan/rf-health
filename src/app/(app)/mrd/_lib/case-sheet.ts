import type { CaseSheet } from "./data";

/**
 * The case-sheet mark's words (UI-39), pure: no JSX, no database, so the rule
 * is testable on its own (tests/mrd-redesign.spec.ts). The mark draws them in
 * mrd/_lib/ui.tsx with an icon per state.
 *
 * Present and missing never differ by colour alone: each part says its state
 * in its own words ("Note" or "No signed note"), and a screen reader hears the
 * full sentence ("Signed clinical note: still to be obtained").
 */

export type PartState = "done" | "missing" | "na";

export type CaseSheetPart = "note" | "summary" | "coded";

/** Each part's full name, as the rail on a single record writes it out. */
export const CASE_SHEET_PART_NAME: Record<CaseSheetPart, string> = {
  note: "Signed clinical note",
  summary: "Discharge summary",
  coded: "ICD-10 coding",
};

/** The short words the mark shows for each part in each state. */
export const CASE_SHEET_WORDS: Record<CaseSheetPart, Record<PartState, string>> = {
  note: { done: "Note", missing: "No signed note", na: "Note n/a" },
  summary: { done: "Summary", missing: "No summary", na: "Summary n/a" },
  coded: { done: "Coded", missing: "Not coded", na: "Coding n/a" },
};

/** A state in words, after the part's name: what a screen reader hears and the tooltip shows. */
export const PART_STATE_TEXT: Record<PartState, string> = {
  done: "on file",
  missing: "still to be obtained",
  na: "not applicable to this episode",
};

/** Each part's state on one case sheet: a signed note and the coding always apply; a summary only to a stay. */
export function caseSheetParts(sheet: CaseSheet): Record<CaseSheetPart, PartState> {
  return {
    note: sheet.signedNote ? "done" : "missing",
    summary: !sheet.summaryApplicable ? "na" : sheet.dischargeSummary ? "done" : "missing",
    coded: sheet.coded ? "done" : "missing",
  };
}

/** The full sentence for one part: "Discharge summary: not applicable to this episode". */
export function partSentence(part: CaseSheetPart, state: PartState): string {
  return `${CASE_SHEET_PART_NAME[part]}: ${PART_STATE_TEXT[state]}`;
}
