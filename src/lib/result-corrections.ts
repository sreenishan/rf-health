import { ADDENDUM_REASONS, LAB_CORRECTION_REASONS } from "@/lib/constants";
import { checkEntry, deriveFlag, parseValue, type Analyte, type Flag } from "@/app/(app)/lab/_lib/analytes";

/**
 * Correcting a lab result and adding to a signed radiology report (GAP-008,
 * owner decision 15 Oct 2026): two owner-approved exceptions to forward-only,
 * recorded in docs/CONVENTIONS.md.
 *
 * LABORATORY
 * - Before release, a lab user may CORRECT an entered value, with a reason.
 * - After release, a lab user may AMEND a released value, with a reason: the
 *   order is marked amended, every screen and the printed report say
 *   "Amended" and show the value in force and the value first released, and
 *   the ordering doctor is alerted.
 * The value in force stays on `lab_result` with its flag recomputed; each
 * change writes a `lab_result_revision` row (old and new value and flag,
 * stage, reason, who, when). Nothing is deleted.
 *
 * RADIOLOGY
 * - A signed report's text never changes. The radiology role adds a signed,
 *   dated ADDENDUM with a reason, shown beneath the original wherever the
 *   report is shown; the doctor is alerted.
 *
 * Pure: no database and no server-only imports, so the pure specs use these
 * rules too. The actions (correctLabResult, amendLabResult and
 * addRadiologyAddendum in @/app/actions/diagnostics) enforce them under the
 * order's row lock.
 */

export const BEFORE_RELEASE = "before_release";
export const AFTER_RELEASE = "after_release";
export type RevisionStage = typeof BEFORE_RELEASE | typeof AFTER_RELEASE;
export const REVISION_STAGES = [BEFORE_RELEASE, AFTER_RELEASE] as const;

export const STAGE_LABEL: Record<RevisionStage, string> = {
  before_release: "Corrected before release",
  after_release: "Amended after release",
};

/** The longest note kept with a lab correction. A longer one is refused, never cut. */
export const CORRECTION_NOTE_MAX = 300;
/** The longest addendum kept. A longer one is refused, never cut. */
export const ADDENDUM_TEXT_MAX = 4000;

/**
 * How long an amendment or addendum stays in the doctor's alerts: the same
 * window as a critical value (CRITICAL_WINDOW_HOURS in the lab queries). Who
 * has looked at it is not tracked, so it is neither cleared by viewing nor kept
 * past the window.
 */
export const CORRECTION_ALERT_HOURS = 48;

/* ══ Laboratory ═══════════════════════════════════════════════════════════ */

/** Where a lab order stands: results entered, and whether they are released. */
export type LabOrderState = { entered: boolean; released: boolean };

/**
 * Which change the order allows now: none before results are entered, a
 * correction until the report is released, an amendment after.
 */
export function labRevisionStage(s: LabOrderState): RevisionStage | null {
  if (!s.entered) return null;
  return s.released ? AFTER_RELEASE : BEFORE_RELEASE;
}

/** Why a change of this kind cannot be made on the order as it stands, or null. */
export function labRevisionRefusal(wanted: RevisionStage, s: LabOrderState): string | null {
  if (!s.entered) return "Nothing was saved. No results have been entered on this order yet: enter them first.";
  if (wanted === BEFORE_RELEASE && s.released) {
    return "Nothing was saved. This report has already been released, so its values are no longer corrected: amend the released result instead, with a reason.";
  }
  if (wanted === AFTER_RELEASE && !s.released) {
    return "Nothing was saved. This report has not been released yet: correct the value before release instead.";
  }
  return null;
}

/** The reason and note posted with a lab correction or amendment: refused, or null. */
export function correctionInputRefusal(reason: string, note: string): string | null {
  if (!(LAB_CORRECTION_REASONS as readonly string[]).includes(reason)) {
    return "Nothing was saved. Choose the reason for the change from the list.";
  }
  if (note.length > CORRECTION_NOTE_MAX) {
    return `Nothing was saved. Keep the note to ${CORRECTION_NOTE_MAX} characters.`;
  }
  return null;
}

/** "<", ">", "≤" or "≥" typed before a number ("< 0.1"), or "". */
function comparator(v: string): string {
  return v.trim().match(/^[<>≤≥]/)?.[0] ?? "";
}

/**
 * Is `next` the value already on record? Exactly the same text, or for a
 * number the same number with the same comparator ("5,400" is 5400, "< 0.1"
 * is not 0.1). A text value ignores runs of spaces.
 */
export function sameValue(a: Analyte, onRecord: string | null | undefined, next: string): boolean {
  if (onRecord === null || onRecord === undefined) return false;
  const p = onRecord.trim();
  const q = next.trim();
  if (p === q) return true;
  if (a.kind === "numeric") {
    const m = parseValue(p);
    const n = parseValue(q);
    return m !== null && n !== null && m === n && comparator(p) === comparator(q);
  }
  if (a.kind === "text") return p.replace(/\s+/g, " ") === q.replace(/\s+/g, " ");
  return false;
}

/** One analyte's value on record. */
export type StoredValue = { resultId: number; value: string; flag: Flag };

/** One value to change, with the flag recomputed for the new value. */
export type RevisionChange = {
  analyte: Analyte;
  /** Null: no row on record (an optional text left blank at entry); one is added. */
  resultId: number | null;
  oldValue: string | null;
  oldFlag: Flag | null;
  newValue: string;
  newFlag: Flag;
};

export type RevisionPlan = { ok: true; changes: RevisionChange[] } | { ok: false; error: string };

/**
 * The server's check on a correction or amendment, before anything is written.
 *
 * `newValueOf(i)` is the value posted for the i-th analyte (`c_<i>`); blank
 * means "leave it as it is". At least one value must be posted, and at least
 * one must differ from the value on record. The report as it would then stand
 * passes every rule of first entry (`checkEntry`, P0-1): a choice must be one
 * of its options, a number must be a number, a culture's organism and
 * sensitivity go with "Growth seen" and only with it. Nothing is defaulted.
 *
 * A value on record is never removed: a change that would need one removed (a
 * culture's organism, when the culture is changed to "No growth") is refused.
 *
 * Each change carries the flag derived for its new value against the range for
 * the patient's sex, exactly as at entry.
 */
export function planLabRevision(
  analytes: readonly Analyte[],
  stored: ReadonlyMap<string, StoredValue>,
  newValueOf: (index: number) => string,
  sex: string
): RevisionPlan {
  const posted = analytes.map((_, i) => newValueOf(i).trim());
  if (posted.every((v) => !v)) {
    return { ok: false, error: "Nothing was saved. Enter the corrected value for at least one analyte." };
  }
  const valueOf = (i: number) => posted[i] || (stored.get(analytes[i].name)?.value ?? "");

  // A tied text on record that the new choice would want blank.
  for (const [i, a] of analytes.entries()) {
    if (a.kind !== "text" || !a.requiredWhen || !stored.get(a.name)?.value) continue;
    const rule = a.requiredWhen;
    const c = analytes.findIndex((b) => b.kind === "choice" && b.name === rule.analyte);
    if (c < 0 || !posted[c] || rule.values.includes(valueOf(c))) continue;
    if (posted[i]) continue;
    return {
      ok: false,
      error: `Nothing was saved. ${analytes[c].name} "${posted[c]}" would leave ${a.name} on record, and a value already entered cannot be removed.`,
    };
  }

  const check = checkEntry(analytes, valueOf);
  if (!check.ok) return check;

  const changes: RevisionChange[] = [];
  analytes.forEach((a, i) => {
    const value = posted[i];
    if (!value) return;
    const before = stored.get(a.name);
    if (sameValue(a, before?.value, value)) return;
    changes.push({
      analyte: a,
      resultId: before?.resultId ?? null,
      oldValue: before?.value ?? null,
      oldFlag: before?.flag ?? null,
      newValue: value,
      newFlag: deriveFlag(a, value, sex),
    });
  });
  if (changes.length === 0) {
    return {
      ok: false,
      error: "Nothing was saved. The value entered is the one already on record, so there is nothing to change.",
    };
  }
  return { ok: true, changes };
}

/**
 * Does the report already read as this submission asks? True when every value
 * posted is the one on record: a second press of a form whose first press was
 * saved.
 */
export function alreadyApplied(
  analytes: readonly Analyte[],
  stored: ReadonlyMap<string, StoredValue>,
  newValueOf: (index: number) => string
): boolean {
  let any = false;
  for (const [i, a] of analytes.entries()) {
    const value = newValueOf(i).trim();
    if (!value) continue;
    any = true;
    if (!sameValue(a, stored.get(a.name)?.value, value)) return false;
  }
  return any;
}

/**
 * The count a form was built on (how many revisions, or addenda, the order
 * had when the page was drawn), as posted in `basis`. Null when absent or not
 * a count: such a form is treated as out of date.
 */
export function basisOf(raw: string): number | null {
  if (!/^\d{1,6}$/.test(raw.trim())) return null;
  return Number(raw.trim());
}

/** A revision as the screens read it. */
export type RevisionLike = {
  id: number;
  labResultId: number;
  stage: string;
  oldValue: string | null;
  newValue: string;
  revisedAt: Date;
};

/** One analyte's history, for showing it. */
export type AnalyteHistory = {
  /** Amended after release. */
  amended: boolean;
  /** The value first released (null: none was reported). Meaningful when amended. */
  original: string | null;
  /** Corrected before release (the laboratory's own screens show this). */
  corrected: boolean;
  /** The value first entered (null: none). Meaningful when corrected. */
  entered: string | null;
};

/**
 * Per analyte row: whether it was amended after release and the value first
 * released (the old value of its first amendment), and whether it was
 * corrected before release and the value first entered. A correction before
 * release never makes a value "Amended": nobody outside the laboratory saw it.
 */
export function historyByResult(revisions: readonly RevisionLike[]): Map<number, AnalyteHistory> {
  const ordered = [...revisions].sort((x, y) => x.revisedAt.getTime() - y.revisedAt.getTime() || x.id - y.id);
  const out = new Map<number, AnalyteHistory>();
  for (const r of ordered) {
    const h = out.get(r.labResultId) ?? { amended: false, original: null, corrected: false, entered: null };
    if (r.stage === AFTER_RELEASE && !h.amended) {
      h.amended = true;
      h.original = r.oldValue;
    }
    if (r.stage === BEFORE_RELEASE && !h.corrected) {
      h.corrected = true;
      h.entered = r.oldValue;
    }
    out.set(r.labResultId, h);
  }
  return out;
}

/* ══ Radiology ════════════════════════════════════════════════════════════ */

/** The reason and text posted with an addendum: refused, or null. */
export function addendumInputRefusal(reason: string, text: string): string | null {
  if (!(ADDENDUM_REASONS as readonly string[]).includes(reason)) {
    return "No addendum was added. Choose why the addendum is being added.";
  }
  if (!text) return "No addendum was added. Write the addendum.";
  if (text.length > ADDENDUM_TEXT_MAX) {
    return `No addendum was added. Keep the addendum to ${ADDENDUM_TEXT_MAX} characters.`;
  }
  return null;
}

/** Can an addendum be added to this study now? Only once its report is signed. */
export function addendumRefusal(study: { status: string; reported: boolean }): string | null {
  if (study.status !== "reported" || !study.reported) {
    return "No addendum was added. This study has no signed report yet: an addendum is added only to a signed report.";
  }
  return null;
}
