/**
 * Who recorded a vitals set or a nursing note, as every chart and print says
 * it. Pure, so a pure spec can hold the wording.
 *
 * `vitals.recorded_by` and `nursing_note.recorded_by` hold the signed-in login
 * that wrote the row (migration 0010). Rows written before that hold nothing
 * and say so plainly; nothing is ever attributed to a nurse who is not on the
 * row.
 */

export const RECORDER_NOT_RECORDED = "Recorder not recorded";

/** "Recorded by Sr. Mary Thomas", or "Recorder not recorded". */
export function recordedByText(name: string | null | undefined): string {
  const n = name?.trim();
  return n ? `Recorded by ${n}` : RECORDER_NOT_RECORDED;
}

/** The recorder's name for a row, from a map of login names by id. */
export function recorderName(
  names: ReadonlyMap<number, string>,
  recordedBy: number | null | undefined
): string | null {
  return typeof recordedBy === "number" ? (names.get(recordedBy) ?? null) : null;
}
