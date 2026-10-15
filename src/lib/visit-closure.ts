import {
  ENCOUNTER_STATUS,
  VISIT_CLOSURE_REASONS,
  type EncounterStatus,
  type VisitClosure,
} from "@/lib/constants";
import type { Role } from "@/lib/access";

/**
 * Closing an OPD or casualty visit without a consultation (owner decision,
 * GAP-004 and GAP-009).
 *
 * Two terminal closures of a visit (an encounter of type "opd": an OPD
 * booking, an appointment arrival or a casualty arrival), each with a reason
 * from a fixed list (VISIT_CLOSURE_REASONS) and an audit row:
 *
 * - Entered in Error: the visit should never have been opened (wrong patient,
 *   wrong consultant or department, duplicate visit). Only before the
 *   consultation is finished and before anything clinical or financial is
 *   recorded on it (RECORD_KINDS: vitals, a note, an order, a prescription, a
 *   charge or posting, an admission...). The triage row a casualty arrival is
 *   created with does not count.
 * - Left Without Being Seen: the patient left. Only while waiting or with
 *   vitals done, and never once a clinical note is signed on the visit.
 *
 * Neither once an appointment on the visit is marked Seen: the patient was seen.
 *
 * Who: the front desk and the nurses record either; a doctor records Left
 * Without Being Seen only; no other role, the administrator included (so pages
 * ask canCloseVisit here, not canAct).
 *
 * A closed visit is terminal and has ended (closeVisit also sets ended_at):
 * it leaves every queue, the casualty board and its carry-over, the alerts,
 * the same-day booking rule, the patient banner's OPD location, the billing
 * and coding worklists and every count of active or seen visits, and nothing
 * new is recorded on it. Its record shows the closure, the reason, who and
 * when.
 *
 * Pure: no database and no server-only imports, so the screens, the server
 * action and a pure spec all decide the same way.
 */

export const ENTERED_IN_ERROR = "entered_in_error" satisfies VisitClosure;
export const LEFT_UNSEEN = "left_unseen" satisfies VisitClosure;

/** The closing statuses. Neither is a stage of ENCOUNTER_STATUS_ORDER. */
export const CLOSED_VISIT_STATUSES: VisitClosure[] = [ENTERED_IN_ERROR, LEFT_UNSEEN];

export function isClosedVisit(status: string): boolean {
  return (CLOSED_VISIT_STATUSES as string[]).includes(status);
}

/**
 * The billing desk and the pharmacy counter refuse a closed visit with this
 * sentence, not with their "the bill is final" one: there is no bill to void.
 */
export const CLOSED_VISIT_NO_CHARGES =
  "This visit was closed without a consultation; nothing can be charged or issued on it.";

/** The stages each closure may be recorded from. */
export const CLOSABLE_FROM: Record<VisitClosure, EncounterStatus[]> = {
  entered_in_error: ["waiting", "vitals_done", "in_consultation"],
  left_unseen: ["waiting", "vitals_done"],
};

/** Who may record each closure. */
const CLOSERS: Record<VisitClosure, Role[]> = {
  entered_in_error: ["front_desk", "nurse"],
  left_unseen: ["front_desk", "nurse", "doctor"],
};

/** May this role record this closure? Never the administrator. */
export function canCloseVisit(role: string | null | undefined, closure: VisitClosure): boolean {
  return !!role && (CLOSERS[closure] as string[]).includes(role);
}

/** The closures this role may record, in the order the form offers them. */
export function closuresFor(role: string | null | undefined): VisitClosure[] {
  return CLOSED_VISIT_STATUSES.filter((c) => canCloseVisit(role, c));
}

/** The closure a reason belongs to (each reason belongs to one), or null for any other text. */
export function closureForReason(reason: string): VisitClosure | null {
  return (
    CLOSED_VISIT_STATUSES.find((c) => (VISIT_CLOSURE_REASONS[c] as readonly string[]).includes(reason)) ?? null
  );
}

/** The optional note's limit. */
export const CLOSURE_NOTE_MAX = 200;

/**
 * What can be recorded on a visit, by the table it lives in, and how a refusal
 * names it. Any one of them on a visit rules out Entered in Error. The casualty
 * triage row is deliberately not here.
 */
export const RECORD_KINDS = {
  vitals: "vitals",
  clinical_note: "a clinical note",
  lab_order: "a laboratory order",
  radiology_order: "an imaging order",
  prescription: "a prescription",
  dispense: "a pharmacy issue",
  bill_line: "a charge",
  bill_posting: "a charge posting",
  bill_void: "a voided bill",
  admission: "an admission",
  preauth: "an insurance pre-authorisation",
  claim: "an insurance claim",
  follow_up: "a follow-up",
  surgery: "a surgery case",
  encounter_diagnosis: "a diagnosis code",
} as const;
export type RecordKind = keyof typeof RECORD_KINDS;

/** "vitals", "vitals and a charge", "vitals, a prescription and a charge". */
function listOf(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function stageLabel(status: string): string {
  return ENCOUNTER_STATUS[status as EncounterStatus] ?? status;
}

/** A visit as the closure rule reads it. `recorded`: what is recorded on it (RECORD_KINDS). */
export type ClosureCase = {
  closure: VisitClosure;
  /** The encounter's type: "opd" for every OPD or casualty visit, "ipd" once admitted. */
  type: string;
  status: string;
  recorded: readonly RecordKind[];
  /**
   * An appointment on this visit is already marked Seen. The server reads it
   * under the visit's row lock (the lock markSeen takes); screens that do not
   * read it leave it out, and the server refuses with the sentence.
   */
  appointmentSeen?: boolean;
};

/**
 * Why this closure cannot be recorded on this visit now, or null when it can.
 * The server action refuses with this sentence (read under the visit's row
 * lock), and the screens offer only the closures for which it is null.
 */
export function closureRefusal(c: ClosureCase): string | null {
  if (isClosedVisit(c.status)) return `Not closed. This visit is already closed as ${stageLabel(c.status)}.`;
  if (c.type !== "opd") {
    return "Not closed. Only an out-patient or casualty visit can be closed here; this patient has been admitted.";
  }
  if (!CLOSABLE_FROM[c.closure].includes(c.status as EncounterStatus)) {
    return c.closure === LEFT_UNSEEN
      ? `Not closed. Left Without Being Seen is recorded only while the patient is waiting or has had vitals taken; this visit's stage is ${stageLabel(c.status)}.`
      : `Not closed. Entered in Error is recorded only before the consultation is finished; this visit's stage is ${stageLabel(c.status)}.`;
  }
  if (c.appointmentSeen) {
    return "Not closed. The appointment on this visit is already marked Seen, so the patient has been seen.";
  }
  if (c.closure === ENTERED_IN_ERROR && c.recorded.length > 0) {
    const what = listOf([...new Set(c.recorded)].map((k) => RECORD_KINDS[k]));
    const instead = CLOSABLE_FROM[LEFT_UNSEEN].includes(c.status as EncounterStatus)
      ? " If the patient left before being seen, close it as Left Without Being Seen."
      : "";
    return `Not closed. This visit already has ${what} recorded, so it cannot be marked Entered in Error.${instead}`;
  }
  if (c.closure === LEFT_UNSEEN && c.recorded.includes("clinical_note")) {
    return "Not closed. A clinical note is signed on this visit, so the patient has been seen.";
  }
  return null;
}

/** The closures this role may record on this visit as it stands: the form offers these and no others. */
export function closuresOffered(
  role: string | null | undefined,
  visit: Omit<ClosureCase, "closure">
): VisitClosure[] {
  return closuresFor(role).filter((closure) => closureRefusal({ ...visit, closure }) === null);
}

/** Why this role may not record this closure (the server's refusal for a role outside the rule). */
export function closerRefusal(role: string | null | undefined, closure: VisitClosure): string {
  return role === "doctor" && closure === ENTERED_IN_ERROR
    ? "Not closed. A doctor records Left Without Being Seen only; the front desk or a nurse marks a visit Entered in Error."
    : "Not closed. A visit is closed by the front desk or a nurse, or by the doctor when the patient left without being seen.";
}
