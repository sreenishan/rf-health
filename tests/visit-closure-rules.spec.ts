import { expect, test } from "@playwright/test";
import {
  CLOSABLE_FROM,
  CLOSED_VISIT_STATUSES,
  ENTERED_IN_ERROR,
  LEFT_UNSEEN,
  RECORD_KINDS,
  canCloseVisit,
  closerRefusal,
  closureForReason,
  closureRefusal,
  closuresFor,
  closuresOffered,
  isClosedVisit,
  type RecordKind,
} from "../src/lib/visit-closure";
import {
  STILL_TO_BE_SEEN,
  acuityTier,
  carriedOver,
  onCasualtyBoard,
  onOpdQueue,
} from "../src/lib/casualty";
import {
  ENCOUNTER_STATUS,
  ENCOUNTER_STATUS_ORDER,
  STATUS_TONE,
  VISIT_CLOSURE_REASONS,
  type EncounterStatus,
} from "../src/lib/constants";
import { ACTION_ROLES, canAct } from "../src/lib/action-roles";
import type { Role } from "../src/lib/access";

/**
 * Visit closure (GAP-004, GAP-009; owner decision), checked without a browser:
 * which closure may be recorded from which stage, the "nothing clinical or
 * financial yet" rule for Entered in Error, who may close, and that a closed
 * visit is on no queue, board or count of visits still to be seen
 * (src/lib/visit-closure.ts, src/lib/casualty.ts). The screens and the server
 * action are driven in visit-closure.spec.ts.
 *
 * Pure functions only; nothing is read from or written to the demo.
 */

const ALL_ROLES: Role[] = [
  "front_desk",
  "doctor",
  "nurse",
  "billing",
  "lab",
  "radiology",
  "pharmacy",
  "insurance",
  "mrd",
  "admin",
];
const LIFECYCLE = ENCOUNTER_STATUS_ORDER;
const OPD = { type: "opd", recorded: [] as RecordKind[] };

/** 14 Oct 2026, ten past midnight, as casualty-rules.spec.ts reads the day. */
const NOW = new Date(2026, 9, 14, 0, 10);
const TODAY_0005 = new Date(2026, 9, 14, 0, 5);
const YESTERDAY_2350 = new Date(2026, 9, 13, 23, 50);

test.describe("the two closures and their vocabulary", () => {
  test("two terminal statuses with their labels, outside the lifecycle order", () => {
    expect(CLOSED_VISIT_STATUSES).toEqual(["entered_in_error", "left_unseen"]);
    expect(ENCOUNTER_STATUS.entered_in_error).toBe("Entered in Error");
    expect(ENCOUNTER_STATUS.left_unseen).toBe("Left Without Being Seen");
    for (const s of CLOSED_VISIT_STATUSES) {
      expect(LIFECYCLE, `${s} is not a lifecycle stage`).not.toContain(s);
      expect(STATUS_TONE[s], `${s} has a badge tone`).toBeTruthy();
      expect(isClosedVisit(s)).toBe(true);
    }
    for (const s of LIFECYCLE) expect(isClosedVisit(s), s).toBe(false);
  });

  test("every reason names exactly one closure; anything else names none", () => {
    for (const closure of CLOSED_VISIT_STATUSES) {
      expect(VISIT_CLOSURE_REASONS[closure].length).toBeGreaterThan(0);
      for (const reason of VISIT_CLOSURE_REASONS[closure]) expect(closureForReason(reason), reason).toBe(closure);
    }
    const all = [...VISIT_CLOSURE_REASONS.entered_in_error, ...VISIT_CLOSURE_REASONS.left_unseen];
    expect(new Set(all).size, "no reason under both closures").toBe(all.length);
    expect(closureForReason("")).toBeNull();
    expect(closureForReason("wrong patient"), "reasons match exactly").toBeNull();
    expect(closureForReason("Patient felt better")).toBeNull();
  });

  test("Entered in Error covers wrong patient, wrong consultant or department and duplicate visit", () => {
    expect(VISIT_CLOSURE_REASONS.entered_in_error).toEqual([
      "Wrong patient",
      "Wrong consultant or department",
      "Duplicate visit",
    ]);
  });
});

test.describe("which closure from which stage", () => {
  test("Left Without Being Seen only from waiting or vitals done", () => {
    expect(CLOSABLE_FROM.left_unseen).toEqual(["waiting", "vitals_done"]);
    for (const status of LIFECYCLE) {
      const refusal = closureRefusal({ ...OPD, closure: LEFT_UNSEEN, status });
      if (status === "waiting" || status === "vitals_done") expect(refusal, status).toBeNull();
      else expect(refusal, status).toMatch(/^Not closed\. Left Without Being Seen is recorded only while the patient is waiting/);
    }
  });

  test("Entered in Error only before the consultation is finished", () => {
    for (const status of LIFECYCLE) {
      const refusal = closureRefusal({ ...OPD, closure: ENTERED_IN_ERROR, status });
      if (STILL_TO_BE_SEEN.includes(status)) expect(refusal, status).toBeNull();
      else expect(refusal, status).toMatch(/^Not closed\. Entered in Error is recorded only before the consultation is finished/);
    }
    expect(closureRefusal({ ...OPD, closure: ENTERED_IN_ERROR, status: "consulted" })).toContain("stage is Consulted");
  });

  test("a closed visit cannot be closed again, either way", () => {
    for (const status of CLOSED_VISIT_STATUSES)
      for (const closure of CLOSED_VISIT_STATUSES)
        expect(closureRefusal({ ...OPD, closure, status })).toBe(
          `Not closed. This visit is already closed as ${ENCOUNTER_STATUS[status]}.`
        );
  });

  test("only an out-patient or casualty visit is closed: an admission never", () => {
    for (const closure of CLOSED_VISIT_STATUSES)
      expect(closureRefusal({ type: "ipd", recorded: [], closure, status: "admitted" })).toMatch(/has been admitted/);
  });
});

test.describe("Entered in Error needs a visit with nothing recorded on it", () => {
  const kinds = Object.keys(RECORD_KINDS) as RecordKind[];

  test("each kind of clinical or financial record on the visit refuses it, and the refusal names it", () => {
    expect(kinds).toEqual(
      expect.arrayContaining([
        "vitals",
        "clinical_note",
        "lab_order",
        "radiology_order",
        "prescription",
        "bill_line",
        "bill_posting",
        "admission",
      ])
    );
    for (const kind of kinds) {
      const refusal = closureRefusal({ type: "opd", closure: ENTERED_IN_ERROR, status: "waiting", recorded: [kind] });
      expect(refusal, kind).toContain(`already has ${RECORD_KINDS[kind]} recorded`);
      expect(refusal, kind).toContain("cannot be marked Entered in Error");
    }
  });

  test("the casualty triage row is not one of them", () => {
    expect(kinds as string[]).not.toContain("triage");
  });

  test("after vitals: Entered in Error is refused and Left Without Being Seen is suggested", () => {
    const visit = { type: "opd", status: "vitals_done", recorded: ["vitals"] as RecordKind[] };
    expect(closureRefusal({ ...visit, closure: ENTERED_IN_ERROR })).toBe(
      "Not closed. This visit already has vitals recorded, so it cannot be marked Entered in Error. If the patient left before being seen, close it as Left Without Being Seen."
    );
    expect(closureRefusal({ ...visit, closure: LEFT_UNSEEN })).toBeNull();
    expect(closuresOffered("nurse", visit)).toEqual([LEFT_UNSEEN]);
    expect(closuresOffered("front_desk", visit)).toEqual([LEFT_UNSEEN]);
  });

  test("several records are named together", () => {
    expect(
      closureRefusal({
        type: "opd",
        closure: ENTERED_IN_ERROR,
        status: "in_consultation",
        recorded: ["vitals", "prescription", "bill_line", "vitals"],
      })
    ).toBe("Not closed. This visit already has vitals, a prescription and a charge recorded, so it cannot be marked Entered in Error.");
  });

  test("Left Without Being Seen does not depend on vitals or charges, but a signed note means the patient was seen", () => {
    expect(
      closureRefusal({ type: "opd", closure: LEFT_UNSEEN, status: "vitals_done", recorded: ["vitals", "bill_line"] })
    ).toBeNull();
    expect(closureRefusal({ type: "opd", closure: LEFT_UNSEEN, status: "vitals_done", recorded: ["clinical_note"] })).toBe(
      "Not closed. A clinical note is signed on this visit, so the patient has been seen."
    );
  });

  test("an appointment on the visit already marked Seen refuses either closure", () => {
    for (const closure of CLOSED_VISIT_STATUSES) {
      for (const status of ["waiting", "vitals_done"]) {
        expect(closureRefusal({ ...OPD, closure, status, appointmentSeen: true }), `${closure} ${status}`).toBe(
          "Not closed. The appointment on this visit is already marked Seen, so the patient has been seen."
        );
        expect(closureRefusal({ ...OPD, closure, status, appointmentSeen: false }), `${closure} ${status}`).toBeNull();
      }
    }
  });
});

test.describe("who may close a visit", () => {
  test("front desk and nurses record both; a doctor Left Without Being Seen only; nobody else, the administrator included", () => {
    for (const role of ALL_ROLES) {
      const expected =
        role === "front_desk" || role === "nurse"
          ? [ENTERED_IN_ERROR, LEFT_UNSEEN]
          : role === "doctor"
            ? [LEFT_UNSEEN]
            : [];
      expect(closuresFor(role), role).toEqual(expected);
      for (const closure of CLOSED_VISIT_STATUSES)
        expect(canCloseVisit(role, closure), `${role} ${closure}`).toBe(expected.includes(closure));
    }
    expect(closuresFor(null)).toEqual([]);
    expect(closuresFor(undefined)).toEqual([]);
  });

  test("the action admits exactly the closers; neither canAct nor the closure rule lets the administrator through", () => {
    expect([...ACTION_ROLES.closeVisit].sort()).toEqual(["doctor", "front_desk", "nurse"]);
    // D-09: a closure is clinical; the role check itself refuses the administrator.
    expect(canAct("admin", "closeVisit")).toBe(false);
    expect(canCloseVisit("admin", ENTERED_IN_ERROR)).toBe(false);
    expect(canCloseVisit("admin", LEFT_UNSEEN)).toBe(false);
    expect(canAct("pharmacy", "closeVisit")).toBe(false);
    expect(closerRefusal("admin", LEFT_UNSEEN)).toMatch(/^Not closed\. A visit is closed by the front desk or a nurse/);
    expect(closerRefusal("doctor", ENTERED_IN_ERROR)).toMatch(/^Not closed\. A doctor records Left Without Being Seen only/);
  });

  test("a row offers a role only the closures the server would accept", () => {
    const waiting = { type: "opd", status: "waiting", recorded: [] as RecordKind[] };
    expect(closuresOffered("front_desk", waiting)).toEqual([ENTERED_IN_ERROR, LEFT_UNSEEN]);
    expect(closuresOffered("doctor", waiting)).toEqual([LEFT_UNSEEN]);
    expect(closuresOffered("admin", waiting)).toEqual([]);
    expect(closuresOffered("pharmacy", waiting)).toEqual([]);
    const inRoom = { type: "opd", status: "in_consultation", recorded: [] as RecordKind[] };
    expect(closuresOffered("nurse", inRoom)).toEqual([ENTERED_IN_ERROR]);
    expect(closuresOffered("doctor", inRoom)).toEqual([]);
    for (const status of ["consulted", "admission_advised", "billed", ...CLOSED_VISIT_STATUSES])
      expect(closuresOffered("front_desk", { type: "opd", status, recorded: [] }), status).toEqual([]);
  });
});

test.describe("a closed visit leaves every queue, the board and the counts", () => {
  test("never on the casualty board, today's arrivals included, and never carried over", () => {
    for (const status of CLOSED_VISIT_STATUSES) {
      expect(onCasualtyBoard(TODAY_0005, status, NOW), `${status} today`).toBe(false);
      expect(onCasualtyBoard(YESTERDAY_2350, status, NOW), `${status} yesterday`).toBe(false);
      expect(carriedOver(YESTERDAY_2350, status, NOW), `${status} yesterday`).toBe(false);
    }
    // Unchanged for everyone else: every arrival of today is on the board.
    for (const status of LIFECYCLE) expect(onCasualtyBoard(TODAY_0005, status, NOW), status).toBe(true);
  });

  test("never on the doctor's or the nurse's OPD queue, and never ahead for acuity", () => {
    for (const status of CLOSED_VISIT_STATUSES) {
      for (const level of [null, "red", "amber", "green"]) {
        expect(onOpdQueue({ startedAt: TODAY_0005, status, level }, NOW), `${status} ${level}`).toBe(false);
        expect(onOpdQueue({ startedAt: YESTERDAY_2350, status, level }, NOW), `${status} ${level}`).toBe(false);
      }
      expect(acuityTier("red", status), `a red ${status} is not urgent`).toBe(2);
    }
  });

  test("never still to be seen, and never past consulted in an ordering comparison", () => {
    const consulted = LIFECYCLE.indexOf("consulted");
    for (const status of CLOSED_VISIT_STATUSES) {
      expect(STILL_TO_BE_SEEN as string[]).not.toContain(status);
      // The queues' "done" test (doctor) and "seen" count (nurse) read
      // indexOf(status) >= indexOf("consulted"): a closed visit is never seen.
      expect(LIFECYCLE.indexOf(status as EncounterStatus) >= consulted, status).toBe(false);
    }
  });
});
