import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { getTableColumns, getTableName } from "drizzle-orm";
import * as schema from "../src/lib/db/schema";
import {
  CLOCK_SKEW_MIN,
  DOSE_OUTCOMES,
  DOSE_STATE_LABEL,
  LINE_STATUS_LABEL,
  MAR_TIMES,
  NOTE_MAX,
  OUTCOME_LABEL,
  OVERDUE_AFTER_MIN,
  OVERDUE_FLAG_HOURS,
  REASON_MAX,
  REASON_MIN,
  RECORD_EARLY_MIN,
  adjacentDueTimes,
  checkDose,
  checkStopReason,
  courseDays,
  courseEnd,
  doseState,
  dueTimes,
  isDueTime,
  istDayKey,
  istDayStart,
  istLocalValue,
  lateRecord,
  lineEnd,
  lineStatus,
  marKind,
  marLine,
  parseIstLocal,
  recordable,
  shiftDayKey,
  type DoseInput,
  type DoseState,
  type MarLineInput,
  type MarStay,
} from "../src/lib/mar";
import { DURATION_OPTIONS, FREQUENCY_OPTIONS } from "../src/lib/prescribing";
import { ACTION_ROLES, ADMIN_REFUSED, CLINICAL_ACTIONS, canAct } from "../src/lib/action-roles";
import { NAV_BY_ROLE, type Role } from "../src/lib/access";

/**
 * The Medication Administration Record's rules (owner decisions, 28 Nov 2026;
 * migration 0032), without a browser or a database: the due times of each
 * frequency (IST, the 24:00 dose included, whatever zone the server runs in:
 * every instant here is written with an explicit +05:30 offset or as UTC), the
 * course length, a stop or a discharge ending the schedule, STAT as one dose
 * at the order, SOS and unknown frequencies with no set times, when a dose is
 * upcoming, due, overdue or not recorded, every refusal checkDose and
 * checkStopReason give, the datetime-local box read as IST, and which lines
 * are on the chart. Then the migration, its rollback and journal entry, Reset
 * Demo's order, who may record and stop, and the conventions' counts, read
 * from the files. The screens and the server are driven in mar.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
/** A repo file as text, CRLF read as LF, so the line-based checks below hold on a Windows checkout (core.autocrlf=true). */
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** An instant written as IST wall-clock time: "2026-11-28T08:00" -> 2026-11-28T02:30:00Z. */
const ist = (local: string) => new Date(`${local}${local.length === 16 ? ":00" : ""}+05:30`);
const isos = (ds: Date[]) => ds.map((d) => d.toISOString());
const istIsos = (locals: string[]) => locals.map((l) => ist(l).toISOString());

const OPEN_STAY: MarStay = { admittedAt: ist("2026-11-27T06:00"), dischargedAt: null };
const line = (frequency: string, orderedAt: Date, duration = "Continue"): MarLineInput => ({ frequency, duration, orderedAt });
/** The due times of a line on one IST day. */
const onDay = (l: MarLineInput, day: string, stay: MarStay = OPEN_STAY, stoppedAt: Date | null = null) =>
  dueTimes(l, stay, stoppedAt, istDayStart(day)!, new Date(istDayStart(day)!.getTime() + DAY));

/* ── Frequencies and kinds ───────────────────────────────────────────────── */

test("the standard due times, in minutes after midnight IST (1440 is 24:00), and each frequency's kind", () => {
  expect(MAR_TIMES).toEqual({
    "1-0-0": [480],
    "0-1-0": [840],
    "0-0-1": [1260],
    "1-0-1": [480, 1200],
    "1-1-1": [480, 840, 1200],
    "1-1-1-1": [360, 720, 1080, 1440],
  });
  for (const f of Object.keys(MAR_TIMES)) expect(marKind(f), f).toBe("scheduled");
  expect(marKind("STAT")).toBe("stat");
  expect(marKind("SOS")).toBe("prn");
  // A frequency not on the pad's list (a line written before the list) has no set times.
  for (const f of ["", "BD", "TDS", "stat", "1-0-1 ", "1-1-1-1-1", "Once"]) expect(marKind(f), JSON.stringify(f)).toBe("prn");
  // Every choice on the prescription pad is scheduled, STAT or SOS: none falls through to "no set times" by accident.
  for (const f of FREQUENCY_OPTIONS.map((o) => o.value)) {
    expect(Object.hasOwn(MAR_TIMES, f) || f === "STAT" || f === "SOS", f).toBe(true);
  }
});

test("a whole IST day of each frequency: the clock times, in order, whatever zone the server runs in", () => {
  const ordered = ist("2026-11-27T22:00");
  const day = "2026-11-28";
  expect(isos(onDay(line("1-0-0", ordered), day))).toEqual(istIsos(["2026-11-28T08:00"]));
  expect(isos(onDay(line("0-1-0", ordered), day))).toEqual(istIsos(["2026-11-28T14:00"]));
  expect(isos(onDay(line("0-0-1", ordered), day))).toEqual(istIsos(["2026-11-28T21:00"]));
  expect(isos(onDay(line("1-0-1", ordered), day))).toEqual(istIsos(["2026-11-28T08:00", "2026-11-28T20:00"]));
  expect(isos(onDay(line("1-1-1", ordered), day))).toEqual(istIsos(["2026-11-28T08:00", "2026-11-28T14:00", "2026-11-28T20:00"]));
  // 1-1-1-1: the 27th's 24:00 dose is 00:00 on the 28th, so it opens the 28th; the 28th's own 24:00 is the 29th's.
  expect(isos(onDay(line("1-1-1-1", ordered), day))).toEqual(
    istIsos(["2026-11-28T00:00", "2026-11-28T06:00", "2026-11-28T12:00", "2026-11-28T18:00"])
  );
  // The same instants in UTC: 08:00 IST is 02:30Z, 21:00 IST is 15:30Z, 00:00 IST is 18:30Z the day before.
  expect(isos(onDay(line("0-0-1", ordered), day))).toEqual(["2026-11-28T15:30:00.000Z"]);
  expect(isos(onDay(line("1-0-0", ordered), day))).toEqual(["2026-11-28T02:30:00.000Z"]);
  expect(onDay(line("1-1-1-1", ordered), day)[0].toISOString()).toBe("2026-11-27T18:30:00.000Z");
});

test("the 24:00 dose and the IST midnight boundary", () => {
  // Ordered in the evening: the first QID dose is that night's 24:00, which falls on the next IST day.
  const evening = line("1-1-1-1", ist("2026-11-28T19:00"));
  const all = dueTimes(evening, OPEN_STAY, null, ist("2026-11-28T00:00"), ist("2026-11-30T00:00"));
  expect(isos(all)).toEqual(
    istIsos(["2026-11-29T00:00", "2026-11-29T06:00", "2026-11-29T12:00", "2026-11-29T18:00"])
  );
  // [from, to) is half-open: the 29th's 24:00 (00:00 on the 30th) is outside a window ending at 00:00 on the 30th ...
  expect(all.map((d) => d.getTime())).not.toContain(ist("2026-11-30T00:00").getTime());
  // ... and opens a window starting there.
  expect(isos(dueTimes(evening, OPEN_STAY, null, ist("2026-11-30T00:00"), ist("2026-11-30T00:01")))).toEqual(istIsos(["2026-11-30T00:00"]));
  expect(istDayKey(all[0])).toBe("2026-11-29");
  // Ordered a breath before midnight: the 24:00 dose is still that night's.
  const late = line("1-1-1-1", ist("2026-11-28T23:59:30"));
  expect(dueTimes(late, OPEN_STAY, null, late.orderedAt, ist("2026-11-29T07:00")).map((d) => d.toISOString())).toEqual(
    istIsos(["2026-11-29T00:00", "2026-11-29T06:00"])
  );
  // Ordered exactly at midnight: the dose at the order counts ("a time at or after it").
  const midnight = line("1-1-1-1", ist("2026-11-29T00:00"));
  expect(dueTimes(midnight, OPEN_STAY, null, ist("2026-11-28T00:00"), ist("2026-11-29T00:00:00.001")).map((d) => d.toISOString())).toEqual(
    istIsos(["2026-11-29T00:00"])
  );
  expect(isDueTime(midnight, OPEN_STAY, null, ist("2026-11-29T00:00"))).toBe(true);

  // istDayKey and istDayStart: the IST day changes at 18:30Z.
  expect(istDayKey(new Date("2026-11-28T18:29:59.999Z"))).toBe("2026-11-28");
  expect(istDayKey(new Date("2026-11-28T18:30:00.000Z"))).toBe("2026-11-29");
  expect(istDayKey(ist("2026-12-31T23:59"))).toBe("2026-12-31");
  expect(istDayKey(ist("2027-01-01T00:00"))).toBe("2027-01-01");
  expect(istDayStart("2026-11-29")!.toISOString()).toBe("2026-11-28T18:30:00.000Z");
  expect(istDayStart("2028-02-29")!.toISOString()).toBe("2028-02-28T18:30:00.000Z");
  for (const bad of ["2026-02-29", "2026-11-31", "2026-13-01", "2026-00-10", "2026-1-5", "26-11-28", "", "2026-11-28T00:00"])
    expect(istDayStart(bad), JSON.stringify(bad)).toBeNull();
  expect(shiftDayKey("2026-11-30", 1)).toBe("2026-12-01");
  expect(shiftDayKey("2026-12-31", 1)).toBe("2027-01-01");
  expect(shiftDayKey("2026-03-01", -1)).toBe("2026-02-28");
  expect(shiftDayKey("2028-03-01", -1)).toBe("2028-02-29");
  expect(shiftDayKey("2026-11-28", 0)).toBe("2026-11-28");
  expect(shiftDayKey("not-a-day", 1), "a key that is not a day comes back as it was").toBe("not-a-day");
});

test("the first dose is the first clock time at or after the order; nothing before the order", () => {
  const at8 = line("1-0-0", ist("2026-11-28T08:00"));
  expect(isos(onDay(at8, "2026-11-28"))).toEqual(istIsos(["2026-11-28T08:00"]));
  const after8 = line("1-0-0", new Date(ist("2026-11-28T08:00").getTime() + 1));
  expect(onDay(after8, "2026-11-28")).toEqual([]);
  expect(isos(onDay(after8, "2026-11-29"))).toEqual(istIsos(["2026-11-29T08:00"]));
  // A window before the order has nothing in it.
  expect(dueTimes(after8, OPEN_STAY, null, ist("2026-11-20T00:00"), ist("2026-11-28T08:00"))).toEqual([]);
  // An empty or inverted window has nothing either.
  expect(dueTimes(at8, OPEN_STAY, null, ist("2026-11-29T00:00"), ist("2026-11-29T00:00"))).toEqual([]);
  expect(dueTimes(at8, OPEN_STAY, null, ist("2026-11-30T00:00"), ist("2026-11-29T00:00"))).toEqual([]);
  // Results are sorted, across days, with no duplicates.
  const many = dueTimes(line("1-1-1-1", ist("2026-11-28T05:00")), OPEN_STAY, null, ist("2026-11-28T00:00"), ist("2026-12-05T00:00"));
  const times = many.map((d) => d.getTime());
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(new Set(times).size).toBe(times.length);
  // Seven days of 06:00, 12:00 and 18:00, and the 24:00 doses that land on 29 Nov to 4 Dec (the 28th's 00:00 is
  // before the order; 5 Dec's is outside the window): 21 + 6.
  expect(times.length).toBe(7 * 3 + 6);
});

/* ── Course length, stop and discharge ───────────────────────────────────── */

test("course length: 'N days' is N x 24 hours from the order, '1 month' is 30 days, 'Continue' has no end", () => {
  expect(courseDays("5 days")).toBe(5);
  expect(courseDays("1 day")).toBe(1);
  expect(courseDays(" 7 days ")).toBe(7);
  expect(courseDays("1 month")).toBe(30);
  for (const open of ["Continue", "", "0 days", "1000 days", "2 months", "5days", "five days", "-3 days"]) expect(courseDays(open), open).toBeNull();
  // Every pad duration but Continue has an end.
  for (const d of DURATION_OPTIONS) expect(courseDays(d) === null, d).toBe(d === "Continue");

  const bd = line("1-0-1", ist("2026-11-28T10:00"), "5 days");
  expect(courseEnd(bd)!.toISOString()).toBe(ist("2026-12-03T10:00").toISOString());
  const all = dueTimes(bd, OPEN_STAY, null, ist("2026-11-01T00:00"), ist("2027-01-01T00:00"));
  // 20:00 on the 28th, then two a day on the 29th to 2 Dec, then 08:00 on 3 Dec (before 10:00, the end): ten.
  expect(all).toHaveLength(10);
  expect(all[0].toISOString()).toBe(ist("2026-11-28T20:00").toISOString());
  expect(all[9].toISOString()).toBe(ist("2026-12-03T08:00").toISOString());
  expect(isDueTime(bd, OPEN_STAY, null, ist("2026-12-03T08:00"))).toBe(true);
  expect(isDueTime(bd, OPEN_STAY, null, ist("2026-12-03T20:00")), "after the course").toBe(false);

  const month = line("1-0-0", ist("2026-11-28T09:00"), "1 month");
  expect(courseEnd(month)!.getTime() - month.orderedAt.getTime()).toBe(30 * DAY);
  const monthly = dueTimes(month, OPEN_STAY, null, ist("2026-11-01T00:00"), ist("2027-02-01T00:00"));
  expect(monthly).toHaveLength(30);
  expect(monthly[0].toISOString()).toBe(ist("2026-11-29T08:00").toISOString());
  expect(monthly[29].toISOString()).toBe(ist("2026-12-28T08:00").toISOString());

  const cont = line("1-0-0", ist("2026-11-28T00:00"));
  expect(courseEnd(cont)).toBeNull();
  expect(lineEnd(cont, OPEN_STAY, null)).toBeNull();
  expect(dueTimes(cont, OPEN_STAY, null, cont.orderedAt, new Date(cont.orderedAt.getTime() + 100 * DAY))).toHaveLength(100);
  expect(lineStatus(cont, OPEN_STAY, null, ist("2027-11-28T00:00")), "a year on, still running").toBe("active");
});

test("a stop or a discharge ends the schedule; the earliest of course end, stop and discharge wins", () => {
  const tds = line("1-1-1", ist("2026-11-28T07:00"));
  const stop = ist("2026-11-29T14:00");
  const window = [ist("2026-11-28T00:00"), ist("2026-12-10T00:00")] as const;
  // The dose at the very moment of the stop is off the chart (the end is exclusive).
  expect(isos(dueTimes(tds, OPEN_STAY, stop, ...window))).toEqual(
    istIsos(["2026-11-28T08:00", "2026-11-28T14:00", "2026-11-28T20:00", "2026-11-29T08:00"])
  );
  expect(lineEnd(tds, OPEN_STAY, stop)!.toISOString()).toBe(stop.toISOString());
  expect(isDueTime(tds, OPEN_STAY, stop, ist("2026-11-29T08:00"))).toBe(true);
  expect(isDueTime(tds, OPEN_STAY, stop, ist("2026-11-29T14:00"))).toBe(false);
  expect(lineStatus(tds, OPEN_STAY, stop, new Date(stop.getTime() - 1))).toBe("active");
  expect(lineStatus(tds, OPEN_STAY, stop, stop)).toBe("stopped");

  // Discharge a second after 14:00: the 14:00 dose stays, nothing after it.
  const discharged: MarStay = { admittedAt: OPEN_STAY.admittedAt, dischargedAt: ist("2026-11-29T14:00:01") };
  expect(dueTimes(tds, discharged, null, ...window)).toHaveLength(5);
  expect(lineEnd(tds, discharged, null)!.toISOString()).toBe(discharged.dischargedAt!.toISOString());
  expect(lineStatus(tds, discharged, null, ist("2026-11-29T14:00"))).toBe("active");
  expect(lineStatus(tds, discharged, null, discharged.dischargedAt!)).toBe("discharged");
  // Stopped and then discharged: the stop is what the line says.
  expect(lineStatus(tds, discharged, stop, ist("2026-12-01T00:00"))).toBe("stopped");
  expect(lineEnd(tds, discharged, stop)!.toISOString()).toBe(stop.toISOString());

  // A course that ends before a later stop or discharge ends there.
  const short = line("1-0-0", ist("2026-11-28T07:00"), "3 days");
  const lateStop = ist("2026-12-05T00:00");
  expect(lineEnd(short, discharged, lateStop)!.toISOString()).toBe(discharged.dischargedAt!.toISOString());
  expect(lineEnd(short, OPEN_STAY, lateStop)!.toISOString()).toBe(ist("2026-12-01T07:00").toISOString());
  expect(lineStatus(short, OPEN_STAY, lateStop, ist("2026-12-01T07:00"))).toBe("completed");
  expect(lineStatus(short, OPEN_STAY, lateStop, ist("2026-12-01T06:59:59"))).toBe("active");
  // A stop in the future does not yet read as stopped.
  expect(lineStatus(tds, OPEN_STAY, lateStop, ist("2026-12-01T00:00"))).toBe("active");
  expect(LINE_STATUS_LABEL).toEqual({ active: "Active", stopped: "Stopped", completed: "Course complete", discharged: "Discharged" });
});

test("STAT is one dose, due at the order itself, whatever the duration; SOS and unknown frequencies have no set times", () => {
  const ordered = ist("2026-11-28T15:17:23.456");
  for (const duration of ["3 days", "1 month", "Continue"]) {
    const stat = line("STAT", ordered, duration);
    expect(courseEnd(stat)!.getTime(), duration).toBe(ordered.getTime() + 1);
    expect(isos(onDay(stat, "2026-11-28")), duration).toEqual([ordered.toISOString()]);
    expect(dueTimes(stat, OPEN_STAY, null, ist("2026-11-01T00:00"), ist("2027-01-01T00:00"))).toHaveLength(1);
  }
  const stat = line("STAT", ordered, "3 days");
  expect(onDay(stat, "2026-11-29")).toEqual([]);
  expect(dueTimes(stat, OPEN_STAY, null, new Date(ordered.getTime() + 1), ist("2026-11-29T00:00"))).toEqual([]);
  expect(isDueTime(stat, OPEN_STAY, null, ordered)).toBe(true);
  expect(isDueTime(stat, OPEN_STAY, null, new Date(ordered.getTime() + 1))).toBe(false);
  expect(isDueTime(stat, OPEN_STAY, null, new Date(ordered.getTime() - 1))).toBe(false);
  expect(isDueTime(stat, OPEN_STAY, null, new Date(Math.floor(ordered.getTime() / 1000) * 1000)), "to the millisecond").toBe(false);
  expect(lineStatus(stat, OPEN_STAY, null, ordered)).toBe("active");
  expect(lineStatus(stat, OPEN_STAY, null, new Date(ordered.getTime() + 1)), "its one dose is its course").toBe("completed");

  for (const f of ["SOS", "BD", ""]) {
    const prn = line(f, ordered, "3 days");
    expect(dueTimes(prn, OPEN_STAY, null, ist("2026-11-01T00:00"), ist("2027-01-01T00:00")), f).toEqual([]);
    expect(isDueTime(prn, OPEN_STAY, null, ist("2026-11-28T20:00")), f).toBe(false);
    expect(courseEnd(prn)!.getTime(), f).toBe(ordered.getTime() + 3 * DAY);
    expect(lineStatus(prn, OPEN_STAY, null, ist("2026-11-30T00:00")), f).toBe("active");
    expect(lineStatus(prn, OPEN_STAY, null, new Date(ordered.getTime() + 3 * DAY)), f).toBe("completed");
  }
  expect(courseEnd(line("SOS", ordered, "Continue"))).toBeNull();
});

/* ── Dose state ──────────────────────────────────────────────────────────── */

test("a dose is upcoming more than 60 minutes before it is due, due until 60 minutes after, overdue for 24 hours, then not recorded", () => {
  expect([OVERDUE_AFTER_MIN, RECORD_EARLY_MIN, OVERDUE_FLAG_HOURS, CLOCK_SKEW_MIN]).toEqual([60, 60, 24, 5]);
  expect([REASON_MIN, REASON_MAX, NOTE_MAX]).toEqual([3, 500, 500]);
  const due = ist("2026-11-28T08:00");
  const at = (ms: number) => new Date(due.getTime() + ms);
  const cases: [number, DoseState][] = [
    [-DAY, "upcoming"],
    [-60 * MIN - 1, "upcoming"],
    [-60 * MIN, "due"],
    [-1, "due"],
    [0, "due"],
    [60 * MIN - 1, "due"],
    [60 * MIN, "overdue"],
    [24 * HOUR - 1, "overdue"],
    [24 * HOUR, "not_recorded"],
    [30 * DAY, "not_recorded"],
  ];
  for (const [offset, state] of cases) {
    expect(doseState(due, null, at(offset)), `${offset / MIN} min`).toBe(state);
    expect(doseState(due, undefined, at(offset)), `${offset / MIN} min`).toBe(state);
  }
  // A recorded dose reads its outcome, at any time.
  for (const o of DOSE_OUTCOMES) for (const [offset] of cases) expect(doseState(due, o, at(offset))).toBe(o);

  const recordableStates: DoseState[] = ["due", "overdue", "not_recorded"];
  for (const s of Object.keys(DOSE_STATE_LABEL) as DoseState[]) expect(recordable(s), s).toBe(recordableStates.includes(s));
  expect(DOSE_OUTCOMES).toEqual(["given", "held", "refused", "missed"]);
  expect(OUTCOME_LABEL).toEqual({ given: "Given", held: "Held", refused: "Refused", missed: "Missed" });
  expect(DOSE_STATE_LABEL).toEqual({
    given: "Given",
    held: "Held",
    refused: "Refused",
    missed: "Missed",
    upcoming: "Upcoming",
    due: "Due",
    overdue: "Overdue",
    not_recorded: "Not recorded",
  });
});

/* ── checkDose ───────────────────────────────────────────────────────────── */

const NOT_ON_CHART = "That dose is not on this medicine's chart. Reload the chart and record it again.";
const NOT_YET = "That dose is not due yet. It can be recorded from 60 minutes before its time.";
const NO_TIME = "Enter the date and time the dose was given.";
const FUTURE = "The time given cannot be in the future.";
const TOO_EARLY = "The time given is too early for this dose (from 60 minutes before it was due).";
const BEFORE_ORDER = "The time given is before the medicine was ordered.";
const ENDED = "This medicine had ended or been stopped by then.";
const CHOOSE = "Choose what happened: given, held, refused or missed.";
const NOTE_LONG = "Keep the note to 500 characters.";
const PRN_DUE = "This medicine has no set times. Record the dose when it is given.";
const PRN_GIVEN_ONLY = "A dose given when required is recorded once it is given.";
const why = (o: string) => `Say why the dose was ${o} (3 to 500 characters).`;

const dose = (over: Partial<DoseInput>): DoseInput => ({ dueAt: "", outcome: "given", administeredAt: "", reason: "", note: "", ...over });
const errorOf = (r: ReturnType<typeof checkDose>) => (r.ok ? `ok` : r.error);

test("checkDose: a scheduled dose given, held, refused or missed is accepted, trimmed, with only what its outcome carries", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const bd = line("1-0-1", ist("2026-11-28T07:00"), "5 days");
  const due8 = ist("2026-11-28T08:00");
  const now = ist("2026-11-28T08:10");

  const given = checkDose(dose({ dueAt: due8.toISOString(), administeredAt: "2026-11-28T08:05", note: "   " }), bd, stay, null, now);
  expect(given).toEqual({ ok: true, value: { dueAt: due8, outcome: "given", administeredAt: ist("2026-11-28T08:05"), reason: null, note: null } });
  // A reason typed on a dose given is not kept (the CHECK: given carries no reason).
  const withReason = checkDose(
    dose({ dueAt: due8.toISOString(), administeredAt: "2026-11-28T08:05", reason: "Patient asked for it later", note: "  With water  " }),
    bd,
    stay,
    null,
    now
  );
  expect(withReason.ok && withReason.value).toEqual({ dueAt: due8, outcome: "given", administeredAt: ist("2026-11-28T08:05"), reason: null, note: "With water" });

  for (const outcome of ["held", "refused", "missed"] as const) {
    // A time typed on a dose not given is not kept, and a malformed one is no reason to refuse.
    const r = checkDose(dose({ dueAt: due8.toISOString(), outcome, administeredAt: "garbage", reason: "  Nil by mouth for endoscopy  " }), bd, stay, null, now);
    expect(r, outcome).toEqual({ ok: true, value: { dueAt: due8, outcome, administeredAt: null, reason: "Nil by mouth for endoscopy", note: null } });
  }
  // A due time sent as the chart sends it (ISO) or in any other exact form of the same instant.
  expect(checkDose(dose({ dueAt: "2026-11-28T08:00:00+05:30", administeredAt: "2026-11-28T08:05" }), bd, stay, null, now).ok).toBe(true);
});

test("checkDose: the outcome, the note and the reason are checked, in that order, with their messages", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const bd = line("1-0-1", ist("2026-11-28T07:00"), "5 days");
  const due = ist("2026-11-28T08:00").toISOString();
  const now = ist("2026-11-28T08:10");
  const check = (over: Partial<DoseInput>) => errorOf(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T08:05", ...over }), bd, stay, null, now));

  for (const outcome of ["", "Given", "GIVEN", "skipped", "given ", "late"]) expect(check({ outcome }), JSON.stringify(outcome)).toBe(CHOOSE);
  // The outcome comes first: a bad outcome with a long note and a bad due time is still asked for its outcome.
  expect(check({ outcome: "x", note: "n".repeat(501), dueAt: "nonsense" })).toBe(CHOOSE);

  expect(check({ note: "n".repeat(500) })).toBe("ok");
  expect(check({ note: ` ${"n".repeat(500)} ` }), "trimmed before it is counted").toBe("ok");
  expect(check({ note: "n".repeat(501) })).toBe(NOTE_LONG);
  // The note before the schedule.
  expect(check({ note: "n".repeat(501), dueAt: "nonsense" })).toBe(NOTE_LONG);

  for (const outcome of ["held", "refused", "missed"]) {
    expect(check({ outcome, reason: "" }), outcome).toBe(why(outcome));
    expect(check({ outcome, reason: "ab" }), outcome).toBe(why(outcome));
    expect(check({ outcome, reason: "   ab   " }), `${outcome}: trimmed`).toBe(why(outcome));
    expect(check({ outcome, reason: "abc" }), outcome).toBe("ok");
    expect(check({ outcome, reason: "r".repeat(500) }), outcome).toBe("ok");
    expect(check({ outcome, reason: "r".repeat(501) }), outcome).toBe(why(outcome));
  }
  // The schedule before the reason: a dose not on the chart is refused as such, reason or not.
  expect(check({ outcome: "held", reason: "", dueAt: ist("2026-11-28T09:00").toISOString() })).toBe(NOT_ON_CHART);
});

test("checkDose: a scheduled dose must be one of the line's due times, and due (from 60 minutes before)", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const bd = line("1-0-1", ist("2026-11-28T07:00"), "5 days");
  const now = ist("2026-11-28T08:10");
  const check = (dueAt: string, at = now, stoppedAt: Date | null = null, administeredAt = istLocalValue(at)) =>
    errorOf(checkDose(dose({ dueAt, administeredAt }), bd, stay, stoppedAt, at));

  for (const dueAt of [
    "",
    "nonsense",
    ist("2026-11-28T08:01").toISOString(),
    ist("2026-11-28T08:00:00.001").toISOString(),
    ist("2026-11-27T20:00").toISOString(), // before the order
    ist("2026-11-28T14:00").toISOString(), // not a 1-0-1 time
    ist("2026-12-03T20:00").toISOString(), // after the course (5 days from 07:00 on the 28th)
  ])
    expect(check(dueAt, ist("2026-12-04T00:00")), dueAt).toBe(NOT_ON_CHART);
  // After a stop, a later dose is off the chart; one before it can still be recorded.
  const stop = ist("2026-11-28T12:00");
  expect(check(ist("2026-11-28T20:00").toISOString(), ist("2026-11-28T20:05"), stop)).toBe(NOT_ON_CHART);
  expect(check(ist("2026-11-28T08:00").toISOString(), ist("2026-11-28T20:05"), stop, "2026-11-28T08:10")).toBe("ok");
  // After a discharge, too.
  const left: MarStay = { admittedAt: stay.admittedAt, dischargedAt: ist("2026-11-28T12:00") };
  expect(errorOf(checkDose(dose({ dueAt: ist("2026-11-28T20:00").toISOString(), administeredAt: "2026-11-28T20:00" }), bd, left, null, ist("2026-11-28T20:05")))).toBe(NOT_ON_CHART);

  // 20:00 at 08:10 is not due yet; from 19:00 it is.
  const due20 = ist("2026-11-28T20:00").toISOString();
  expect(check(due20)).toBe(NOT_YET);
  expect(check(due20, new Date(ist("2026-11-28T19:00").getTime() - 1), null, "2026-11-28T18:59")).toBe(NOT_YET);
  expect(check(due20, ist("2026-11-28T19:00"), null, "2026-11-28T19:00")).toBe("ok");
  // Overdue and long past (not recorded) doses can still be recorded, with the time they were given.
  expect(check(due20, ist("2026-11-28T23:00"), null, "2026-11-28T20:30")).toBe("ok");
  // Long past (over 24 hours): still recordable, with a note saying why (owner, 29 Nov 2026).
  expect(check(due20, ist("2026-11-30T10:00"), null, "2026-11-28T20:30")).toMatch(/more than 24 hours ago/);
  expect(errorOf(checkDose(dose({ dueAt: due20, administeredAt: "2026-11-28T20:30", note: "Charted late" }), bd, stay, null, ist("2026-11-30T10:00")))).toBe("ok");
  // Not yet due wins over a reason left out.
  expect(errorOf(checkDose(dose({ dueAt: due20, outcome: "missed", reason: "" }), bd, stay, null, now))).toBe(NOT_YET);
});

test("checkDose: the time a dose was given is a real IST time, not in the future (5 minutes' grace), not too early", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const bd = line("1-0-1", ist("2026-11-28T07:00"), "5 days");
  const due = ist("2026-11-28T08:00").toISOString();
  const now = ist("2026-11-28T08:10");
  const at = (administeredAt: string, n = now, s = stay, l = bd, d = due) => errorOf(checkDose(dose({ dueAt: d, administeredAt }), l, s, null, n));

  for (const bad of ["", "   ", "2026-11-28", "2026-11-28 08:05", "2026-11-28T08:05:00", "2026-11-28T8:05", "2026-02-30T08:00", "2026-11-28T24:00", "2026-11-28T08:60", "28-11-2026T08:05"])
    expect(at(bad), JSON.stringify(bad)).toBe(NO_TIME);
  // Five minutes ahead of the server's clock is a watch running fast; more is the future.
  expect(at("2026-11-28T08:15")).toBe("ok");
  expect(at("2026-11-28T08:16")).toBe(FUTURE);
  expect(at("2026-11-29T08:05")).toBe(FUTURE);
  // From 60 minutes before the due time (07:00), and never before the admission.
  expect(at("2026-11-28T07:00")).toBe("ok");
  expect(at("2026-11-28T06:59")).toBe(TOO_EARLY);
  const lateStay: MarStay = { admittedAt: ist("2026-11-28T07:40:30"), dischargedAt: null };
  // Ordered at the admission itself: the order is the later bound, so an earlier time is before the order.
  const lateLine = line("1-0-1", ist("2026-11-28T07:40:30"), "5 days");
  // Compared to the minute: 07:40 is the order's minute.
  expect(at("2026-11-28T07:40", now, lateStay, lateLine)).toBe("ok");
  expect(at("2026-11-28T07:39", now, lateStay, lateLine)).toBe(BEFORE_ORDER);
  // Never before the order: an 08:00 dose on a line ordered at 07:45 is not given at 07:05 ...
  const late = line("1-0-1", ist("2026-11-28T07:45"), "5 days");
  expect(at("2026-11-28T07:05", now, stay, late)).toBe(BEFORE_ORDER);
  expect(at("2026-11-28T07:45", now, stay, late)).toBe("ok");
  // ... and a STAT dose (due at its order) is never given before the doctor ordered it.
  const stat = line("STAT", ist("2026-11-28T08:05"), "1 day");
  const statDue = ist("2026-11-28T08:05").toISOString();
  expect(at("2026-11-28T07:20", now, stay, stat, statDue)).toBe(BEFORE_ORDER);
  expect(at("2026-11-28T08:05", now, stay, stat, statDue)).toBe("ok");
});

test("checkDose: a STAT dose is its order's one due time; recorded given, held, refused or missed like any scheduled dose", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const ordered = ist("2026-11-28T15:17:23.456");
  const stat = line("STAT", ordered, "3 days");
  const due = ordered.toISOString();
  const now = ist("2026-11-28T15:20");
  const r = checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T15:18" }), stat, stay, null, now);
  expect(r).toEqual({ ok: true, value: { dueAt: ordered, outcome: "given", administeredAt: ist("2026-11-28T15:18"), reason: null, note: null } });
  expect(errorOf(checkDose(dose({ dueAt: new Date(ordered.getTime() + 1).toISOString(), administeredAt: "2026-11-28T15:18" }), stat, stay, null, now))).toBe(NOT_ON_CHART);
  expect(errorOf(checkDose(dose({ dueAt: "", administeredAt: "2026-11-28T15:18" }), stat, stay, null, now)), "a STAT dose is not given 'when required'").toBe(NOT_ON_CHART);
  expect(errorOf(checkDose(dose({ dueAt: due, outcome: "held" }), stat, stay, null, now))).toBe(why("held"));
  expect(errorOf(checkDose(dose({ dueAt: due, outcome: "refused", reason: "Patient declined the injection" }), stat, stay, null, now))).toBe("ok");
  // Given in the order's minute (15:17, though it was ordered at 15:17:23) is fine; more than an hour before the order is not.
  // (Between the two, before the order but within the hour, is deliberately not pinned here: see the report on checkDose.)
  expect(errorOf(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T15:17" }), stat, stay, null, now))).toBe("ok");
  expect(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T14:16" }), stat, stay, null, now).ok).toBe(false);
  // Still recordable when overdue, and days later.
  expect(errorOf(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T15:30" }), stat, stay, null, ist("2026-11-28T18:00")))).toBe("ok");
  expect(errorOf(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T15:30" }), stat, stay, null, ist("2026-11-30T18:00")))).toMatch(/more than 24 hours ago/);
  expect(errorOf(checkDose(dose({ dueAt: due, administeredAt: "2026-11-28T15:30", note: "Charted late" }), stat, stay, null, ist("2026-11-30T18:00")))).toBe("ok");
});

test("checkDose: a dose given when required (SOS) has no due time, is only ever given, from the order until the line ends", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const ordered = ist("2026-11-28T09:30:45");
  const sos = line("SOS", ordered, "3 days");
  const now = ist("2026-11-28T10:00");
  const prn = (over: Partial<DoseInput>, n = now, s = stay, stop: Date | null = null) => checkDose(dose({ administeredAt: "2026-11-28T09:45", ...over }), sos, s, stop, n);

  expect(prn({ note: " After the dressing " })).toEqual({
    ok: true,
    value: { dueAt: null, outcome: "given", administeredAt: ist("2026-11-28T09:45"), reason: null, note: "After the dressing" },
  });
  expect(prn({ dueAt: "   " }).ok, "a blank due time is none").toBe(true);
  expect(errorOf(prn({ dueAt: ist("2026-11-28T09:30:45").toISOString() }))).toBe(PRN_DUE);
  expect(errorOf(prn({ dueAt: "x" }))).toBe(PRN_DUE);
  for (const outcome of ["held", "refused", "missed"]) expect(errorOf(prn({ outcome, reason: "Pain settled without it" })), outcome).toBe(PRN_GIVEN_ONLY);
  // A frequency not on the list behaves the same.
  expect(errorOf(checkDose(dose({ outcome: "held", reason: "Not needed" }), line("BD", ordered), stay, null, now))).toBe(PRN_GIVEN_ONLY);

  // From the order's minute (09:30, though it was ordered at 09:30:45), never before.
  expect(errorOf(prn({ administeredAt: "2026-11-28T09:30" }))).toBe("ok");
  expect(errorOf(prn({ administeredAt: "2026-11-28T09:29" }))).toBe(BEFORE_ORDER);
  expect(errorOf(prn({ administeredAt: "2026-11-28T10:05" }))).toBe("ok");
  expect(errorOf(prn({ administeredAt: "2026-11-28T10:06" }))).toBe(FUTURE);
  expect(errorOf(prn({ administeredAt: "" }))).toBe(NO_TIME);

  // Not at or after a stop ...
  const stop = ist("2026-11-29T12:00");
  expect(errorOf(prn({ administeredAt: "2026-11-29T12:00" }, ist("2026-11-29T13:00"), stay, stop))).toBe(ENDED);
  expect(errorOf(prn({ administeredAt: "2026-11-29T11:59" }, ist("2026-11-29T13:00"), stay, stop))).toBe("ok");
  // ... the end of the course (3 days from 09:30:45 on the 28th) ...
  expect(errorOf(prn({ administeredAt: "2026-12-01T09:31" }, ist("2026-12-01T10:00")))).toBe(ENDED);
  expect(errorOf(prn({ administeredAt: "2026-12-01T09:30" }, ist("2026-12-01T10:00")))).toBe("ok");
  // ... or the discharge.
  const left: MarStay = { admittedAt: stay.admittedAt, dischargedAt: ist("2026-11-28T18:00") };
  expect(errorOf(prn({ administeredAt: "2026-11-28T18:00" }, ist("2026-11-28T18:30"), left))).toBe(ENDED);
  expect(errorOf(prn({ administeredAt: "2026-11-28T17:59" }, ist("2026-11-28T18:30"), left))).toBe("ok");
  // An SOS line on "Continue" never ends by itself.
  expect(errorOf(checkDose(dose({ administeredAt: "2027-06-01T10:00" }), line("SOS", ordered), stay, null, ist("2027-06-01T10:00")))).toBe("ok");
});

test("checkStopReason: 3 to 500 characters once trimmed", () => {
  const msg = "Give the reason for stopping (3 to 500 characters).";
  for (const bad of ["", "  ", "ab", "  ab  ", "r".repeat(501)]) expect(checkStopReason(bad), JSON.stringify(bad.slice(0, 10))).toEqual({ ok: false, error: msg });
  expect(checkStopReason("  Rash after the second dose  ")).toEqual({ ok: true, value: "Rash after the second dose" });
  expect(checkStopReason("abc")).toEqual({ ok: true, value: "abc" });
  expect(checkStopReason("r".repeat(500))).toEqual({ ok: true, value: "r".repeat(500) });
  expect(checkStopReason(` ${"r".repeat(500)} `).ok).toBe(true);
});

/* ── The datetime-local box, read as IST ─────────────────────────────────── */

test("parseIstLocal and istLocalValue: the box's value is IST wall-clock time, both ways, to the minute", () => {
  expect(parseIstLocal("2026-11-28T14:05")!.toISOString()).toBe("2026-11-28T08:35:00.000Z");
  expect(parseIstLocal("2026-11-28T00:00")!.toISOString()).toBe("2026-11-27T18:30:00.000Z");
  expect(parseIstLocal("2026-11-28T23:59")!.toISOString()).toBe("2026-11-28T18:29:00.000Z");
  expect(parseIstLocal("  2026-11-28T14:05  ")!.toISOString()).toBe("2026-11-28T08:35:00.000Z");
  expect(parseIstLocal("2028-02-29T10:00")!.toISOString()).toBe("2028-02-29T04:30:00.000Z");
  for (const bad of [
    "",
    "2026-11-28",
    "2026-11-28T14:05:00",
    "2026-11-28 14:05",
    "2026-11-28T14:5",
    "2026-13-01T10:00",
    "2026-02-29T10:00",
    "2026-11-31T10:00",
    "2026-11-28T24:00",
    "2026-11-28T23:60",
    "28-11-2026T10:00",
    "2026-11-28T14:05Z",
    "2026-11-28T14:05+05:30",
  ])
    expect(parseIstLocal(bad), JSON.stringify(bad)).toBeNull();

  expect(istLocalValue(new Date("2026-11-28T18:29:00Z"))).toBe("2026-11-28T23:59");
  expect(istLocalValue(new Date("2026-11-28T18:30:00Z"))).toBe("2026-11-29T00:00");
  expect(istLocalValue(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01-01T00:00");
  expect(istLocalValue(ist("2026-11-28T08:05:59.999")), "seconds are dropped, not rounded").toBe("2026-11-28T08:05");
  // Round trip, every 7 minutes over three days across a month and a year end.
  for (let t = ist("2026-12-30T00:00").getTime(); t < ist("2027-01-02T00:00").getTime(); t += 7 * MIN + 13_000) {
    const d = new Date(t);
    const v = istLocalValue(d);
    expect(v).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
    expect(parseIstLocal(v)!.getTime(), v).toBe(Math.floor(t / MIN) * MIN);
    expect(istDayKey(d)).toBe(v.slice(0, 10));
  }
});

/* ── Which lines are on the chart ────────────────────────────────────────── */

test("marLine: only prescriptions ordered at or after the admission (the OPD consultation's take-home lines stay off)", () => {
  const stay = { admittedAt: ist("2026-11-28T11:00") };
  expect(marLine({ orderedAt: ist("2026-11-28T10:59:59.999") }, stay)).toBe(false);
  expect(marLine({ orderedAt: ist("2026-11-28T09:00") }, stay)).toBe(false);
  expect(marLine({ orderedAt: ist("2026-11-27T11:00") }, stay)).toBe(false);
  expect(marLine({ orderedAt: ist("2026-11-28T11:00") }, stay)).toBe(true);
  expect(marLine({ orderedAt: ist("2026-11-28T11:00:00.001") }, stay)).toBe(true);
  expect(marLine({ orderedAt: ist("2026-12-05T08:00") }, stay)).toBe(true);
  // The chart's own reading uses the same rule, and the actions check marLine with the consultation time.
  expect(read("src/lib/mar-data.ts")).toMatch(/gte\(prescription\.orderedAt, adm\.admittedAt\)/);
  expect(read("src/lib/mar-data.ts")).toMatch(/\.filter\(\(rx\) => marLine\(rx, stay, consulted\)\)/);
  expect(read("src/app/actions/mar.ts")).toMatch(/!marLine\(rx, adm, await consultedAt\(tx, adm\.encounterId\)\)/);
});

test("marLine: a take-home line written in the admission's minute, or before a backdated admission, stays off; rounds do not count", () => {
  // The admit form types whole minutes: admitted 11:00 while the OPD note was signed at 11:00:40.
  const stay = { admittedAt: ist("2026-11-28T11:00") };
  const signed = ist("2026-11-28T11:00:40");
  expect(marLine({ orderedAt: ist("2026-11-28T11:00:20") }, stay, signed)).toBe(false);
  expect(marLine({ orderedAt: signed }, stay, signed)).toBe(false);
  expect(marLine({ orderedAt: ist("2026-11-28T11:00:41") }, stay, signed)).toBe(true);
  // Backdated to 09:00, the consultation signed at 10:30: the 10:15 take-home line stays off.
  const backdated = { admittedAt: ist("2026-11-28T09:00") };
  expect(marLine({ orderedAt: ist("2026-11-28T10:15") }, backdated, ist("2026-11-28T10:30"))).toBe(false);
  expect(marLine({ orderedAt: ist("2026-11-28T10:45") }, backdated, ist("2026-11-28T10:30"))).toBe(true);
  // No consultation note (a direct admission): the admission alone bounds it.
  expect(marLine({ orderedAt: ist("2026-11-28T09:00") }, backdated, null)).toBe(true);
  // The consultation time is the last note that is not a ward round.
  expect(read("src/lib/mar-data.ts")).toMatch(/->> '_mode'\) is distinct from 'round'/);
});

/* ── Who may record and stop ─────────────────────────────────────────────── */

test("nurses and doctors record doses; only a doctor stops a medicine; the administrator does neither (clinical)", () => {
  expect([...ACTION_ROLES.recordDose].sort()).toEqual(["doctor", "nurse"]);
  expect(ACTION_ROLES.stopMedication).toEqual(["doctor"]);
  for (const a of ["recordDose", "stopMedication"] as const) {
    expect((CLINICAL_ACTIONS as readonly string[]).includes(a), `${a} is clinical`).toBe(true);
    expect(ADMIN_REFUSED.has(a), `${a} is refused to the administrator`).toBe(true);
    expect(canAct("admin", a), a).toBe(false);
  }
  expect(canAct("nurse", "recordDose")).toBe(true);
  expect(canAct("doctor", "recordDose")).toBe(true);
  expect(canAct("doctor", "stopMedication")).toBe(true);
  expect(canAct("nurse", "stopMedication")).toBe(false);
  const others = (Object.keys(NAV_BY_ROLE) as Role[]).filter((r) => !["nurse", "doctor", "admin"].includes(r));
  expect(others.length, "the other roles").toBeGreaterThan(5);
  for (const role of others) {
    expect(canAct(role, "recordDose"), role).toBe(false);
    expect(canAct(role, "stopMedication"), role).toBe(false);
  }

  // The actions as written: each names itself to the role check, works under the admission's row lock,
  // claims the form's token, inserts with ON CONFLICT DO NOTHING, and a stop writes its audit row.
  const src = read("src/app/actions/mar.ts");
  expect(src).toContain('authorize(["nurse", "doctor"], "recordDose")');
  expect(src).toContain('authorize(["doctor"], "stopMedication")');
  expect(src).toMatch(/\.from\(admission\)[\s\S]*?\.for\("update"\)/);
  expect(src.match(/claimSubmission\(tx, sent\)/g)).toHaveLength(2);
  expect(src.match(/\.onConflictDoNothing\(\)/g)).toHaveLength(2);
  expect(src.match(/sentOnce\(chart,/g)).toHaveLength(2);
  expect(src).toMatch(/entity: "prescription",[\s\S]*?action: "discontinued"/);
  // Neither charges anything nor moves stock.
  expect(src).not.toMatch(/billLine|bill_line|stockBatch|wardStock|dispense/);
});

/* ── Migration 0032, its rollback, the journal, Reset Demo, the conventions ─ */

test("migration 0032: two tables, exactly six named CHECKs and two indexes, RLS on and the API roles revoked, additive", () => {
  const sql = read("drizzle/0032_medication_administration.sql");
  const header = sql.split(/\r?\n/).filter((l) => l.startsWith("--")).join("\n");
  const body = sql.split(/\r?\n/).filter((l) => !l.startsWith("--")).join("\n");

  expect(body.match(/CREATE TABLE IF NOT EXISTS "(\w+)"/g)).toEqual([
    'CREATE TABLE IF NOT EXISTS "medication_administration"',
    'CREATE TABLE IF NOT EXISTS "medication_stop"',
  ]);
  const checks = [...body.matchAll(/CONSTRAINT "(\w+)" CHECK \(/g)].map((m) => m[1]);
  expect(checks).toEqual([
    "medication_administration_outcome_check",
    "medication_administration_given_check",
    "medication_administration_reason_check",
    "medication_administration_note_check",
    "medication_administration_due_check",
    "medication_stop_reason_check",
  ]);
  expect(body.match(/\bCHECK\s*\(/g), "no unnamed CHECK").toHaveLength(6);
  const indexes = [...body.matchAll(/CREATE (UNIQUE )?INDEX IF NOT EXISTS "(\w+)"/g)].map((m) => m[2]);
  expect(indexes).toEqual(["medication_administration_scheduled_unique", "medication_administration_admission_idx"]);
  expect(body.match(/CREATE (UNIQUE )?INDEX/g)).toHaveLength(2);
  expect(body).toContain(
    'CREATE UNIQUE INDEX IF NOT EXISTS "medication_administration_scheduled_unique" ON "medication_administration" ("prescription_id", "due_at") WHERE "due_at" IS NOT NULL;'
  );
  expect(body).toContain('CONSTRAINT "medication_stop_prescription_id_unique" UNIQUE("prescription_id")');
  for (const c of [...checks, ...indexes]) expect(header, `${c} in the header`).toContain(c);
  // The CHECKs say what the rules say.
  expect(body).toContain(`"outcome" IN ('given', 'held', 'refused', 'missed')`);
  expect(body).toMatch(/medication_administration_reason_check" CHECK \("reason" IS NULL OR char_length\(btrim\("reason"\)\) BETWEEN 3 AND 500\)/);
  expect(body).toMatch(/medication_administration_note_check" CHECK \("note" IS NULL OR char_length\(btrim\("note"\)\) BETWEEN 1 AND 500\)/);
  expect(body).toMatch(/medication_administration_due_check" CHECK \("due_at" IS NOT NULL OR "outcome" = 'given'\)/);
  expect(body).toMatch(/medication_stop_reason_check" CHECK \(char_length\(btrim\("reason"\)\) BETWEEN 3 AND 500\)/);

  for (const t of ["medication_administration", "medication_stop"]) {
    expect(body, t).toContain(`ALTER TABLE "${t}" ENABLE ROW LEVEL SECURITY;`);
    expect(body, t).toContain(`REVOKE ALL ON TABLE "${t}" FROM anon, authenticated;`);
    expect(body, t).toContain(`REVOKE ALL ON SEQUENCE "${t}_id_seq" FROM anon, authenticated;`);
  }
  expect(body).not.toMatch(/\bGRANT\b|DISABLE ROW LEVEL|\bDROP\b|^\s*(UPDATE|DELETE|INSERT)\b/im);
  expect(body.match(/^ALTER TABLE/gm)).toHaveLength(2);
  for (const st of body.split("--> statement-breakpoint").map((x) => x.trim()).filter(Boolean)) {
    expect(st, "additive: nothing altered or dropped").toMatch(
      /^(CREATE TABLE IF NOT EXISTS "|CREATE (UNIQUE )?INDEX IF NOT EXISTS "|ALTER TABLE "(medication_administration|medication_stop)" ENABLE ROW LEVEL SECURITY;|REVOKE ALL ON (TABLE|SEQUENCE) ")/
    );
  }
  for (const m of body.matchAll(/CONSTRAINT "(\w+)"/g)) expect(m[1].length, m[1]).toBeLessThan(63);

  // schema.ts declares the same two tables and columns.
  expect(getTableName(schema.medicationAdministration)).toBe("medication_administration");
  expect(getTableName(schema.medicationStop)).toBe("medication_stop");
  expect(Object.values(getTableColumns(schema.medicationAdministration)).map((c) => c.name).sort()).toEqual(
    ["id", "prescription_id", "admission_id", "due_at", "outcome", "administered_at", "reason", "note", "recorded_by", "recorded_at"].sort()
  );
  expect(Object.values(getTableColumns(schema.medicationStop)).map((c) => c.name).sort()).toEqual(
    ["id", "prescription_id", "reason", "stopped_by", "stopped_at"].sort()
  );
});

test("migration 0032: the rollback drops both tables and nothing else; the journal lists it after 0031; a snapshot after it", () => {
  const down = read("drizzle/rollback/0032_medication_administration.down.sql");
  const statements = down.split(/\r?\n/).filter((l) => !l.startsWith("--") && l.trim());
  expect(statements).toEqual(['DROP TABLE IF EXISTS "medication_administration";', 'DROP TABLE IF EXISTS "medication_stop";']);

  const journal = JSON.parse(read("drizzle/meta/_journal.json")) as { entries: { idx: number; tag: string; when: number; breakpoints: boolean }[] };
  // Listed right after 0031 (0033, operations modules, follows it since 29 Nov 2026).
  const at = journal.entries.findIndex((e) => e.tag === "0032_medication_administration");
  expect(at, "0032 in the journal").toBeGreaterThan(-1);
  const last = journal.entries[at];
  expect(last.idx).toBe(32);
  expect(last.breakpoints).toBe(true);
  const prev = journal.entries[at - 1];
  expect(prev.tag).toBe("0031_patient_identity");
  expect(last.when, "dated after 0031, so the migrator does not skip it").toBeGreaterThan(prev.when);
  expect(fs.existsSync(path.join(REPO, "drizzle/meta/0032_snapshot.json"))).toBe(true);
  const snap = JSON.parse(read("drizzle/meta/0032_snapshot.json")) as { tables: Record<string, unknown> };
  expect(Object.keys(snap.tables)).toEqual(expect.arrayContaining(["public.medication_administration", "public.medication_stop"]));
});

test("Reset Demo clears both tables before prescription, admission and app_user; the conventions count 249 CHECKs and 138 indexes as of 0032", () => {
  const boot = read("src/lib/db/bootstrap.ts");
  const start = boot.indexOf("export const WIPE_ORDER = [");
  expect(start, "WIPE_ORDER is declared").toBeGreaterThan(-1);
  const list = boot.slice(start, boot.indexOf("] as const;", start)).replace(/\/\/.*$/gm, "");
  const order = [...list.matchAll(/\bs\.(\w+),/g)].map((m) => m[1]);
  const at = (t: string) => order.indexOf(t);
  for (const t of ["medicationAdministration", "medicationStop", "prescription", "admission", "appUser"]) expect(at(t), `${t} in WIPE_ORDER`).toBeGreaterThan(-1);
  for (const t of ["medicationAdministration", "medicationStop"]) {
    expect(order.filter((x) => x === t), `${t} once`).toHaveLength(1);
    expect(at(t), `${t} before prescription`).toBeLessThan(at("prescription"));
    expect(at(t), `${t} before admission`).toBeLessThan(at("admission"));
    expect(at(t), `${t} before app_user`).toBeLessThan(at("appUser"));
  }

  const conventions = read("docs/CONVENTIONS.md");
  expect(conventions).toContain("249 as of 0032");
  expect(conventions).toContain("138 as of 0032");
  expect(conventions).toContain("0032 `medication_administration`, `medication_stop`");
});

test("checkDose: a scheduled dose left unrecorded before a stop is recorded as given before the stop, never after it (review, 28 Nov 2026)", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-28T06:00"), dischargedAt: null };
  const tds = line("1-1-1", ist("2026-11-28T07:00"), "5 days");
  const stoppedAt = ist("2026-11-28T13:30");
  const now = ist("2026-11-28T15:00");
  const at = (administeredAt: string) =>
    errorOf(checkDose(dose({ dueAt: ist("2026-11-28T08:00").toISOString(), administeredAt }), tds, stay, stoppedAt, now));
  // The 08:00 dose (before the stop) is still on the chart and recordable ...
  expect(at("2026-11-28T08:10")).toBe("ok");
  expect(at("2026-11-28T13:29")).toBe("ok");
  // ... but not as given at or after the stop.
  expect(at("2026-11-28T13:30")).toBe("This medicine had ended or been stopped by then.");
  expect(at("2026-11-28T14:50")).toBe("This medicine had ended or been stopped by then.");
});

/* ── Owner follow-up, 29 Nov 2026 ────────────────────────────────────────── */

test("a dose recorded more than 24 hours after it was due needs a note; up to then the note stays optional", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-27T06:00"), dischargedAt: null };
  const bd = line("1-0-1", ist("2026-11-27T07:00"), "5 days");
  const due = ist("2026-11-27T08:00");
  const atLimit = new Date(due.getTime() + OVERDUE_FLAG_HOURS * HOUR);
  expect(lateRecord(due, new Date(atLimit.getTime() - 1))).toBe(false);
  expect(lateRecord(due, atLimit)).toBe(true);
  expect(lateRecord(null, atLimit)).toBe(false);

  // 23 h 59 min late: no note needed.
  const early = new Date(atLimit.getTime() - MIN);
  expect(checkDose(dose({ dueAt: due.toISOString(), administeredAt: "2026-11-27T08:10" }), bd, stay, null, early).ok).toBe(true);
  // 24 h late: refused without a note (blank or under 3 characters), for every outcome.
  const late = ist("2026-11-28T09:00");
  for (const note of ["", "  ", "ok"]) {
    const r = checkDose(dose({ dueAt: due.toISOString(), administeredAt: "2026-11-27T08:10", note }), bd, stay, null, late);
    expect(r.ok, `note ${JSON.stringify(note)}`).toBe(false);
    expect(!r.ok && r.error).toMatch(/more than 24 hours ago\. Add a note saying why it is recorded now/);
  }
  const missed = checkDose(dose({ dueAt: due.toISOString(), outcome: "missed", reason: "Patient off the ward" }), bd, stay, null, late);
  expect(missed.ok).toBe(false);
  // With a note it is recorded, the note kept.
  const ok = checkDose(dose({ dueAt: due.toISOString(), administeredAt: "2026-11-27T08:10", note: " Charted late after a code " }), bd, stay, null, late);
  expect(ok.ok && ok.value.note).toBe("Charted late after a code");
  // A dose given when required (no due time) is never "late".
  const sos = line("SOS", ist("2026-11-27T07:00"), "5 days");
  expect(checkDose(dose({ dueAt: "", administeredAt: "2026-11-28T08:55" }), sos, stay, null, late).ok).toBe(true);
  // The form asks for it: the note box is labelled required and is required on a late dose.
  const chart = read("src/components/mar-chart.tsx");
  expect(chart).toMatch(/required=\{lateRecord\(d\.dueAt, now\)\}/);
  expect(chart).toMatch(/Note \(required: why it is recorded more than \$\{OVERDUE_FLAG_HOURS\} hours late\)/);
});

test("today's chart lists the doses due now from the day before or after it; no other day does", () => {
  const stay: MarStay = { admittedAt: ist("2026-11-27T06:00"), dischargedAt: null };
  const stat = line("STAT", ist("2026-11-28T23:30"));
  const qid = line("1-1-1-1", ist("2026-11-27T07:00"));
  // 12:20 am on the 29th: the 11:30 pm STAT is 50 minutes past due, on today's chart; at 12:31 am it has left it (the overdue list has it).
  expect(isos(adjacentDueTimes(stat, stay, null, "2026-11-29", ist("2026-11-29T00:20")))).toEqual(istIsos(["2026-11-28T23:30"]));
  expect(adjacentDueTimes(stat, stay, null, "2026-11-29", ist("2026-11-29T00:31"))).toEqual([]);
  // Not on a day that is not today (the 28th's own chart has it anyway).
  expect(adjacentDueTimes(stat, stay, null, "2026-11-28", ist("2026-11-29T00:20"))).toEqual([]);
  expect(adjacentDueTimes(stat, stay, null, "2026-11-27", ist("2026-11-29T00:20"))).toEqual([]);
  // 11:10 pm on the 28th: the QID 24:00 dose (12:00 am on the 29th) shows on the 28th's chart; at 10:59 pm it does not yet.
  expect(isos(adjacentDueTimes(qid, stay, null, "2026-11-28", ist("2026-11-28T23:10")))).toEqual(istIsos(["2026-11-29T00:00"]));
  expect(adjacentDueTimes(qid, stay, null, "2026-11-28", ist("2026-11-28T22:59"))).toEqual([]);
  // Same-day doses are never repeated: at 12:20 am the 12:00 am dose is the 29th's own.
  expect(adjacentDueTimes(qid, stay, null, "2026-11-29", ist("2026-11-29T00:20"))).toEqual([]);
  // A stop or discharge ends it as everywhere else.
  expect(adjacentDueTimes(qid, stay, ist("2026-11-28T22:00"), "2026-11-28", ist("2026-11-28T23:10"))).toEqual([]);
  // The chart reads it, and shows such a dose with its date.
  expect(read("src/lib/mar-data.ts")).toMatch(/adjacentDueTimes\(rx, stay, stoppedAt, day, now\)/);
  expect(read("src/components/mar-chart.tsx")).toMatch(/\{stamp\(d\.dueAt, chart\.day\)\}/);
});
