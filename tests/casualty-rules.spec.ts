import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  STILL_TO_BE_SEEN,
  acuityFirst,
  acuityLabel,
  acuityTier,
  boardOrder,
  carriedOver,
  cueTime,
  fromEarlierDay,
  nextToCallIn,
  onCasualtyBoard,
  onOpdQueue,
  onePerVisit,
} from "../src/lib/casualty";
import { fmtDate, fmtTime } from "../src/lib/utils";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "../src/lib/constants";
import { NAV_BY_ROLE, canAccess, type Role } from "../src/lib/access";
import { ACTION_ROLES, canAct } from "../src/lib/action-roles";

/**
 * Casualty acuity and the midnight carry-over (P0-4: HMIS-004, HMIS-005),
 * checked without a browser against a fixed clock. These are the rules the
 * casualty board, the dashboard's red count, the casualty-red alerts and the
 * doctor's and nurse's queues all apply (src/lib/casualty.ts).
 *
 * The browser spec (casualty-acuity.spec.ts) cannot create an arrival dated
 * yesterday: the app stamps every arrival with the server's clock. So the date
 * rule is held here: an arrival at 23:50 that is still waiting at 00:10 stays
 * on the board, the queues and the red count until the doctor has seen it.
 *
 * Dates are built with local-time constructors, the way the server reads its
 * day (TZ pinned to Asia/Kolkata), so the rules hold in any time zone.
 * Pure functions only; nothing is read from or written to the demo.
 */

/** 14 Oct 2026, ten past midnight. */
const NOW = new Date(2026, 9, 14, 0, 10);
const YESTERDAY_2350 = new Date(2026, 9, 13, 23, 50);
const TODAY_0005 = new Date(2026, 9, 14, 0, 5);
const THREE_DAYS_AGO = new Date(2026, 9, 11, 9, 0);
const at = (h: number, m: number) => new Date(2026, 9, 14, h, m);

const BEFORE_CONSULTED: EncounterStatus[] = ["waiting", "vitals_done", "in_consultation"];
const CONSULTED_OR_LATER: EncounterStatus[] = ["consulted", "admission_advised", "admitted", "discharged", "billed"];

test.describe("the casualty board across midnight (HMIS-005)", () => {
  test("still to be seen means before the consultation is finished", () => {
    expect(STILL_TO_BE_SEEN).toEqual(BEFORE_CONSULTED);
    expect([...STILL_TO_BE_SEEN, ...CONSULTED_OR_LATER]).toEqual(ENCOUNTER_STATUS_ORDER);
  });

  test("an arrival from 23:50 yesterday stays on the board after midnight until it is consulted", () => {
    for (const status of BEFORE_CONSULTED) {
      expect(onCasualtyBoard(YESTERDAY_2350, status, NOW), `${status} from yesterday`).toBe(true);
      expect(carriedOver(YESTERDAY_2350, status, NOW), `${status} from yesterday is carried over`).toBe(true);
    }
    for (const status of CONSULTED_OR_LATER) {
      expect(onCasualtyBoard(YESTERDAY_2350, status, NOW), `${status} from yesterday`).toBe(false);
      expect(carriedOver(YESTERDAY_2350, status, NOW), `${status} from yesterday`).toBe(false);
    }
  });

  test("an arrival never seen stays however many days ago it came in", () => {
    expect(onCasualtyBoard(THREE_DAYS_AGO, "waiting", NOW)).toBe(true);
    expect(carriedOver(THREE_DAYS_AGO, "vitals_done", NOW)).toBe(true);
  });

  test("every arrival of today is on the board, whatever its stage, and none is carried over", () => {
    for (const status of [...BEFORE_CONSULTED, ...CONSULTED_OR_LATER]) {
      expect(onCasualtyBoard(TODAY_0005, status, NOW), `${status} from today`).toBe(true);
      expect(carriedOver(TODAY_0005, status, NOW), `${status} from today`).toBe(false);
    }
  });

  test("before midnight the same arrival is simply one of today's", () => {
    const beforeMidnight = new Date(2026, 9, 13, 23, 55);
    expect(onCasualtyBoard(YESTERDAY_2350, "waiting", beforeMidnight)).toBe(true);
    expect(carriedOver(YESTERDAY_2350, "waiting", beforeMidnight)).toBe(false);
  });

  test("a red case carried over from yesterday heads the board", () => {
    const board = [
      { name: "green today", level: "green", arrivedAt: at(0, 1) },
      { name: "amber today", level: "amber", arrivedAt: TODAY_0005 },
      { name: "red today", level: "red", arrivedAt: at(0, 8) },
      { name: "amber yesterday", level: "amber", arrivedAt: YESTERDAY_2350 },
      { name: "red yesterday", level: "red", arrivedAt: YESTERDAY_2350 },
    ].sort(boardOrder);
    expect(board.map((r) => r.name)).toEqual([
      "red yesterday",
      "red today",
      "amber yesterday",
      "amber today",
      "green today",
    ]);
  });
});

test.describe("the doctor's and the nurse's queues (HMIS-004, HMIS-005)", () => {
  test("carry over casualty arrivals still to be seen, never a booked OPD visit", () => {
    // A booked OPD visit keeps today's rule (HMIS-055 is a separate decision).
    expect(onOpdQueue({ startedAt: YESTERDAY_2350, status: "waiting", level: null }, NOW)).toBe(false);
    expect(onOpdQueue({ startedAt: YESTERDAY_2350, status: "vitals_done", level: null }, NOW)).toBe(false);
    // A casualty arrival from yesterday stays while the doctor has still to see it.
    for (const level of ["red", "amber", "green"]) {
      for (const status of BEFORE_CONSULTED) {
        expect(onOpdQueue({ startedAt: YESTERDAY_2350, status, level }, NOW), `${level} ${status}`).toBe(true);
      }
      for (const status of CONSULTED_OR_LATER) {
        expect(onOpdQueue({ startedAt: YESTERDAY_2350, status, level }, NOW), `${level} ${status}`).toBe(false);
      }
    }
    // Today's visits are all there, booked or casualty, seen or not.
    expect(onOpdQueue({ startedAt: TODAY_0005, status: "billed", level: null }, NOW)).toBe(true);
    expect(onOpdQueue({ startedAt: TODAY_0005, status: "consulted", level: "red" }, NOW)).toBe(true);
    expect(fromEarlierDay(YESTERDAY_2350, NOW)).toBe(true);
    expect(fromEarlierDay(TODAY_0005, NOW)).toBe(false);
  });

  test("only red and amber cases still to be seen are lifted", () => {
    expect(acuityTier("red", "waiting")).toBe(0);
    expect(acuityTier("red", "in_consultation")).toBe(0);
    expect(acuityTier("amber", "vitals_done")).toBe(1);
    expect(acuityTier("green", "waiting")).toBe(2);
    expect(acuityTier(null, "waiting")).toBe(2);
    expect(acuityTier("red", "consulted")).toBe(2);
    expect(acuityTier("amber", "admitted")).toBe(2);
  });

  type Row = { name: string; startedAt: Date; status: string; level: string | null };
  const ROWS: Row[] = [
    { name: "opd waiting 09:00", startedAt: at(9, 0), status: "waiting", level: null },
    { name: "opd vitals 09:15", startedAt: at(9, 15), status: "vitals_done", level: null },
    { name: "green waiting 09:20", startedAt: at(9, 20), status: "waiting", level: "green" },
    { name: "amber waiting 10:00", startedAt: at(10, 0), status: "waiting", level: "amber" },
    { name: "red vitals 10:30", startedAt: at(10, 30), status: "vitals_done", level: "red" },
    { name: "red consulted 08:00", startedAt: at(8, 0), status: "consulted", level: "red" },
    { name: "red waiting yesterday", startedAt: YESTERDAY_2350, status: "waiting", level: "red" },
    { name: "opd consulted 08:30", startedAt: at(8, 30), status: "consulted", level: null },
  ];

  /** The doctor's queue order before acuity: stage, then booking time. */
  const doctorOrder = (a: Row, b: Row) =>
    ENCOUNTER_STATUS_ORDER.indexOf(a.status as EncounterStatus) -
      ENCOUNTER_STATUS_ORDER.indexOf(b.status as EncounterStatus) ||
    a.startedAt.getTime() - b.startedAt.getTime();
  /** The nurse's queue order before acuity: booking time. */
  const nurseOrder = (a: Row, b: Row) => a.startedAt.getTime() - b.startedAt.getTime();

  test("the doctor's queue: red, then amber, cases first; Next up is the red case", () => {
    const queue = [...ROWS].sort(acuityFirst(doctorOrder));
    expect(queue.map((r) => r.name)).toEqual([
      "red waiting yesterday",
      "red vitals 10:30",
      "amber waiting 10:00",
      "opd waiting 09:00",
      "green waiting 09:20",
      "opd vitals 09:15",
      "red consulted 08:00",
      "opd consulted 08:30",
    ]);
    expect(nextToCallIn(queue)?.name, "Next up").toBe("red waiting yesterday");
  });

  test("Next up skips a red case already in consultation and names the next patient not yet called in", () => {
    // The only red case is in the room; an amber case and an OPD visit are waiting.
    const rows: Row[] = [
      { name: "opd vitals 09:30", startedAt: at(9, 30), status: "vitals_done", level: null },
      { name: "amber waiting 10:05", startedAt: at(10, 5), status: "waiting", level: "amber" },
      { name: "red in consultation 10:00", startedAt: at(10, 0), status: "in_consultation", level: "red" },
    ];
    const queue = [...rows].sort(acuityFirst(doctorOrder));
    // The row order is unchanged: the red case being seen still heads the rows.
    expect(queue.map((r) => r.name)).toEqual([
      "red in consultation 10:00",
      "amber waiting 10:05",
      "opd vitals 09:30",
    ]);
    expect(nextToCallIn(queue)?.name, "Next up").toBe("amber waiting 10:05");
    // Nobody else waiting: the patient in consultation is the one still to finish.
    expect(nextToCallIn(queue.filter((r) => r.level === "red"))?.name).toBe("red in consultation 10:00");
    // Nobody left to see: no Next up.
    expect(nextToCallIn(ROWS.filter((r) => r.status === "consulted"))).toBeUndefined();
  });

  test("Next up on an OPD-only queue is what it was before acuity: waiting, then vitals done, then in consultation", () => {
    const rows: Row[] = [
      { name: "opd in consultation 08:00", startedAt: at(8, 0), status: "in_consultation", level: null },
      { name: "opd vitals 09:30", startedAt: at(9, 30), status: "vitals_done", level: null },
      { name: "opd waiting 10:00", startedAt: at(10, 0), status: "waiting", level: null },
    ];
    const queue = [...rows].sort(acuityFirst(doctorOrder));
    const pending = ["waiting", "vitals_done", "in_consultation"];
    expect(nextToCallIn(queue)?.name).toBe(queue.find((r) => pending.includes(r.status))?.name);
    expect(nextToCallIn(queue)?.name).toBe("opd waiting 10:00");
  });

  test("a cue for an arrival from an earlier day carries its date; today's shows the time only", () => {
    expect(cueTime(TODAY_0005, NOW)).toBe(fmtTime(TODAY_0005));
    expect(cueTime(YESTERDAY_2350, NOW)).toBe(`${fmtDate(YESTERDAY_2350)}, ${fmtTime(YESTERDAY_2350)}`);
    expect(cueTime(YESTERDAY_2350, NOW)).toContain("13 Oct 2026");
    expect(cueTime(at(9, 0), at(10, 0))).not.toContain("Oct");
  });

  test("the nurse's queue: red, then amber, cases first; Next to triage is the red case", () => {
    const queue = [...ROWS].sort(acuityFirst(nurseOrder));
    expect(queue.map((r) => r.name)).toEqual([
      "red waiting yesterday",
      "red vitals 10:30",
      "amber waiting 10:00",
      "red consulted 08:00",
      "opd consulted 08:30",
      "opd waiting 09:00",
      "opd vitals 09:15",
      "green waiting 09:20",
    ]);
    expect(queue.find((r) => r.status === "waiting")?.name, "Next to triage").toBe("red waiting yesterday");
  });

  test("a queue with no red or amber case keeps exactly its old order", () => {
    const plain = ROWS.filter((r) => r.level === null || r.level === "green" || r.status === "consulted");
    expect([...plain].sort(acuityFirst(doctorOrder))).toEqual([...plain].sort(doctorOrder));
    expect([...plain].sort(acuityFirst(nurseOrder))).toEqual([...plain].sort(nurseOrder));
  });

  test("the badge reads the acuity in full", () => {
    expect(acuityLabel("red")).toBe("Red: immediate");
    expect(acuityLabel("amber")).toBe("Amber: urgent");
    expect(acuityLabel("green")).toBe("Green: standard");
  });

  test("a visit with two triage rows is shown once, at its most acute", () => {
    const rows = onePerVisit(
      [
        { id: 1, level: "green" as string | null },
        { id: 2, level: null },
        { id: 1, level: "red" },
        { id: 1, level: "amber" },
      ],
      (r) => r.id
    );
    expect(rows).toEqual([
      { id: 1, level: "red" },
      { id: 2, level: null },
    ]);
  });
});

test.describe("who may open the casualty board (HMIS-004)", () => {
  const ROLES: Role[] = ["front_desk", "doctor", "nurse", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd", "admin"];

  test("the doctor reads the board but is not offered the intake", () => {
    expect(NAV_BY_ROLE.doctor.map((i) => i.href)).toContain("/emergency");
    expect(canAccess("doctor", "/emergency")).toBe(true);
    expect(canAccess("doctor", "/emergency/new")).toBe(false);
    expect(canAct("doctor", "registerCasualtyArrival")).toBe(false);
    // No new action: registering an arrival stays with the front desk and the nurses.
    expect([...ACTION_ROLES.registerCasualtyArrival]).toEqual(["front_desk", "nurse"]);
  });

  test("the rest of the access matrix is unchanged, but for the administrator's intake", () => {
    const board: Role[] = ["front_desk", "doctor", "nurse", "admin"];
    // D-09: registering an arrival (with its triage) is clinical, refused to the
    // administrator, who reads the board only, as the doctor does.
    const intake: Role[] = ["front_desk", "nurse"];
    for (const role of ROLES) {
      expect(canAccess(role, "/emergency"), `${role} on the board`).toBe(board.includes(role));
      expect(canAccess(role, "/emergency/new"), `${role} on the intake`).toBe(intake.includes(role));
    }
  });
});

/* ── Casualty intake: the picker's Register link (CD-1) and the complaint (D-21) ── */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8");

test.describe("casualty intake", () => {
  test("Register Patient is offered on the intake only to roles that can open it; a nurse is told to ask the front desk (CD-1)", () => {
    // Every role that opens the intake, and whether it may register. (The
    // administrator registers patients but no longer opens the intake, D-09.)
    expect(canAccess("front_desk", "/patients/new")).toBe(true);
    expect(canAccess("admin", "/patients/new")).toBe(true);
    expect(canAccess("admin", "/emergency/new")).toBe(false);
    expect(canAccess("nurse", "/patients/new")).toBe(false);
    expect(canAccess("nurse", "/emergency/new")).toBe(true);

    const picker = read("src/components/scheduling-ui.tsx");
    expect(picker).toContain('export const ASK_FRONT_DESK = "Ask the front desk to register the patient.";');
    // The link goes to registerHref: Register Patient by default; the casualty
    // intake passes its own quick registration (Aadhaar optional there).
    expect(picker).toContain('registerHref = "/patients/new",');
    expect(picker).toMatch(/canRegister \? \(\s*<Link href=\{registerHref\}/);
    // (Book Appointment, the picker's other page, was retired with patient appointments: feedback Step 2.)
    for (const page of ["src/app/(app)/emergency/new/page.tsx"]) {
      expect(read(page), page).toContain('const canRegister = canAccess(user.role, "/patients/new");');
      expect(read(page), page).toContain('const CASUALTY_REGISTER = "/patients/new?casualty=1";');
      expect(read(page).match(/registerHref=\{CASUALTY_REGISTER\}/g), page).toHaveLength(2);
    }
  });

  test("D-46: the picker offers Register Patient whatever the search finds, once, and only behind canRegister (UI-45)", () => {
    const source = read("src/components/scheduling-ui.tsx");
    const picker = source.slice(source.indexOf("export async function PatientPicker("));
    // While the search lists patients: in the panel header.
    expect(picker).toMatch(/canRegister && results\.length > 0 && \(\s*<Link href=\{registerHref\}/);
    // When it finds nobody: the empty state's action (the CD-1 branch above).
    expect(picker).toMatch(/results\.length === 0 \?/);
    expect(picker).toMatch(/canRegister \? \(\s*<Link href=\{registerHref\}/);
    // No other way to the form from the picker: a nurse is never offered it.
    expect(picker.match(/href=\{registerHref\}/g)).toHaveLength(2);
    expect(picker).not.toMatch(/href="\/patients\/new/);
  });

  test("a refused arrival carries its complaint in a short-lived http-only cookie, never in a URL (D-21)", () => {
    const actions = read("src/app/actions/scheduling.ts");
    const action = actions.slice(actions.indexOf("export async function registerCasualtyArrival("));
    expect(action).toContain('const back = withParams("/emergency/new", { refused: 1, patientId, consultantId, level });');
    expect(action).toContain("await keepCasualtyComplaint(complaint, patientId);");
    expect(action).not.toMatch(/withParams\([^)]*complaint/);
    // Every refusal back to the intake goes through backToIntake: its redirect(back) is the only one.
    expect(action.split("redirect(back)")).toHaveLength(2);
    expect(action).toMatch(/const backToIntake = async \(\): Promise<never> => \{\s*await keepCasualtyComplaint\(complaint, patientId\);\s*redirect\(back\);/);
    expect(action).toContain("if (e.to === back) return backToIntake();");
    expect(action).toContain('await keepCasualtyComplaint("");');

    const page = read("src/app/(app)/emergency/new/page.tsx");
    expect(page).toContain("sp.refused ? await readCasualtyComplaint(parseId(sp.patientId) ?? 0)");
    expect(page).not.toContain("sp.complaint");
    const carry = page.slice(page.indexOf("const carry = {"), page.indexOf("};", page.indexOf("const carry = {")));
    expect(carry).not.toMatch(/^\s*complaint\b/m);

    const draft = read("src/lib/casualty-draft.ts");
    expect(draft).toContain('const INTAKE = "/emergency/new";');
    expect(draft).toMatch(/maxAge: 300,\s*httpOnly: true,\s*sameSite: "lax",/);
    // Tied to the patient it was typed for.
    expect(draft).toContain("v.p === patientId");
  });
});
