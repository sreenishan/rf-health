import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "./constants";
import { isClosedVisit } from "./visit-closure";

/**
 * A voided bill reopens its visit for billing only (owner decision D-06,
 * option A, 19 Oct 2026; CR-D1 and OD-5 in decisions-casualty-rules.md). A
 * void corrects money; it does not reopen care.
 *
 * The final bill stamps the visit's `ended_at` and the void leaves it set, so
 * on a voided visit (status `consulted` for OPD, `discharged` for IPD, with an
 * end time):
 * - billing goes on as before: derived charges, manual lines, reversals and
 *   the revised bill; the pharmacy may still issue prescribed quantities,
 *   which are charged to the revised bill;
 * - clinical work does not: orders, prescriptions, follow-ups and imaging were
 *   already refused on an ended visit, and admission can no longer be advised
 *   on it either (the page offers no Advise Admission and the action refuses
 *   it), nor an ended visit admitted; nor are OPD vitals recorded on it (owner
 *   decision 20 Oct 2026: the nurse's screens offer no Record Vitals or Repeat
 *   Reading and recordOpdVitals refuses it);
 * - the doctor's screens say so (VOIDED_VISIT_NOTE), and so does the nurse's
 *   vitals screen.
 *
 * Pure: no database, so the screens, the actions and a spec share it.
 */

type VisitState = { status: string; endedAt: Date | null };

/** Refused to the doctor (Advise Admission) and to the front desk (admit) on an ended visit. */
export const ENDED_VISIT_NO_ADMISSION = "This visit has ended (billed or voided); advise admission on a new visit.";

/** Refused to the nurse (OPD vitals) on an ended visit (owner decision 20 Oct 2026, completing D-06). */
export const ENDED_VISIT_NO_VITALS = "Not recorded. This visit has ended (billed or voided); record vitals on a new visit.";

/** The doctor's note, in place of the order and prescription forms, on a visit whose bill was voided. */
export const VOIDED_VISIT_NOTE = "This visit's bill was voided for correction; clinical work goes on a new visit.";

/** The visit has ended: billed, or with an end time (a discharge, a closure, or a final bill since voided). */
export function visitEnded(v: VisitState): boolean {
  return v.status === "billed" || v.endedAt != null;
}

/**
 * May admission be advised on this visit now? Only on a visit neither closed
 * (Entered in Error, Left Without Being Seen) nor ended, at a stage before
 * Admission Advised.
 */
export function canAdviseAdmission(v: VisitState): boolean {
  if (isClosedVisit(v.status) || visitEnded(v)) return false;
  const at = ENCOUNTER_STATUS_ORDER.indexOf(v.status as EncounterStatus);
  return at >= 0 && at < ENCOUNTER_STATUS_ORDER.indexOf("admission_advised");
}

/**
 * May OPD vitals be recorded on this visit now? Not on a visit closed without
 * a consultation (Entered in Error, Left Without Being Seen), nor on one that
 * has ended (owner decision 20 Oct 2026, completing D-06): billed, or its bill
 * voided, which reopens it for billing only. Ward vitals on a stay are decided
 * by the stay's discharge (addWardVitals), not here.
 */
export function canRecordOpdVitals(v: VisitState): boolean {
  return !isClosedVisit(v.status) && !visitEnded(v);
}

/**
 * A visit whose final bill was voided and not yet reissued: it has ended, is
 * not billed now and not closed, and has `voids` bill_void rows. Reopened for
 * billing, not for care.
 */
export function reopenedForBilling(v: VisitState, voids: number): boolean {
  return voids > 0 && v.status !== "billed" && v.endedAt != null && !isClosedVisit(v.status);
}
