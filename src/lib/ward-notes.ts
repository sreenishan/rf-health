import { fmtDateTime } from "@/lib/utils";

/**
 * The ward round and nursing notes list's pure rules (hospital feedback round
 * 1, 1.4), shared by src/components/ward-notes.tsx and its spec.
 */

/** A round note is confirmed only while the patient is admitted (owner, 13 Nov 2026); nothing was written. */
export const ROUND_NOTE_STAY_ENDED = "Not confirmed. This stay has ended, so its round notes can no longer be confirmed.";

/**
 * A round note a nurse entered that no doctor has confirmed yet: unsigned, with
 * no author. Nothing that quotes a note as the doctor's (the prescription's
 * diagnosis and advice, a pre-auth's diagnosis) reads it until it is confirmed.
 * A doctor's own notes (entered_by null) are not affected.
 */
export function awaitingConfirmation(n: { enteredBy: number | null; confirmedAt: Date | null }): boolean {
  return n.enteredBy != null && n.confirmedAt == null;
}

/** Which notes the list shows: `?notes=` on the chart (plain links, so it works without JavaScript). */
export type WardNotesFilter = "all" | "round" | "nursing";

export function wardNotesFilter(raw: string | string[] | undefined): WardNotesFilter {
  return raw === "round" || raw === "nursing" ? raw : "all";
}

/**
 * A round note's state: signed by its author, or still an unsigned draft (a
 * doctor's own note, never called signed until it is); entered by a nurse and
 * awaiting a doctor, or confirmed by one.
 */
export function roundNoteState(n: {
  signed: boolean;
  enteredBy: number | null;
  confirmedAt: Date | null;
}): "signed" | "draft" | "awaiting" | "confirmed" {
  if (n.enteredBy == null) return n.signed ? "signed" : "draft";
  return n.confirmedAt ? "confirmed" : "awaiting";
}

/**
 * "Entered by Staff Nurse Revathi, on behalf of Dr. Ramesh Varma · Awaiting
 * confirmation", or "· Confirmed by Dr. Anitha Reddy, 13 Nov 2026, 10:42".
 */
export function enteredOnBehalfText(p: {
  nurse: string | null;
  consultant: string | null;
  confirmedBy: string | null;
  confirmedAt: Date | null;
}): string {
  const head = `Entered by ${p.nurse ?? "a nurse (name not recorded)"}, on behalf of ${p.consultant ?? "a doctor (name not recorded)"}`;
  return p.confirmedAt
    ? `${head} · Confirmed by ${p.confirmedBy ?? "a doctor (name not recorded)"}, ${fmtDateTime(p.confirmedAt)}`
    : `${head} · Awaiting confirmation`;
}

