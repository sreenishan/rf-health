import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ageSex, fmtDate, fmtDateTime, fmtElapsed, fmtTime, fmtWhen } from "../src/lib/utils";
import { duration } from "../src/app/(app)/dashboard/_lib/format";

/**
 * UI-08: one way to write a date, a stamp and a duration (src/lib/utils.ts).
 *
 *  1. fmtWhen: a stamp is dated unless it is today ("4:35 pm", "Yesterday,
 *     4:35 pm", "13 Oct, 7:15 am", and the year when it is another year), so a
 *     reading six days old never reads as this morning's.
 *  2. fmtElapsed: "18 min", "5 h 05 m", "5 d 19 h"; floors, never negative,
 *     the same words as the dashboard's duration() (#20).
 *  3. A fixed three-letter month table: "Sep", never the locale's "Sept", so
 *     date columns line up; every other month reads as it always did.
 *
 * Pure: no browser, no database. Dates are built in the local time zone, as
 * the screens build theirs.
 */

/** 14 Oct 2026, ten past midnight: "yesterday" is twenty minutes away. */
const NOW = new Date(2026, 9, 14, 0, 10);

test("fmtWhen: the time today, Yesterday with the time, otherwise the date and the time", () => {
  const today = new Date(2026, 9, 14, 0, 5);
  expect(fmtWhen(today, NOW)).toBe(fmtTime(today));
  expect(fmtWhen(today, NOW)).toBe("12:05 am");

  const lateYesterday = new Date(2026, 9, 13, 23, 50);
  expect(fmtWhen(lateYesterday, NOW)).toBe("Yesterday, 11:50 pm");

  expect(fmtWhen(new Date(2026, 9, 8, 7, 15), NOW)).toBe("08 Oct, 7:15 am");
  expect(fmtWhen(new Date(2026, 8, 30, 16, 15), NOW)).toBe("30 Sep, 4:15 pm");
  // Another year carries its year.
  expect(fmtWhen(new Date(2025, 11, 28, 7, 15), NOW)).toBe("28 Dec 2025, 7:15 am");
  // Across a month and a year boundary, the day before is still "Yesterday".
  expect(fmtWhen(new Date(2026, 8, 30, 16, 15), new Date(2026, 9, 1, 9))).toBe("Yesterday, 4:15 pm");
  expect(fmtWhen(new Date(2025, 11, 31, 22, 0), new Date(2026, 0, 1, 9))).toBe("Yesterday, 10:00 pm");
  // A clock a little ahead is dated, never called "Tomorrow".
  expect(fmtWhen(new Date(2026, 9, 15, 9, 0), NOW)).toBe("15 Oct, 9:00 am");
  // Nothing to show: the en dash every empty cell uses.
  expect(fmtWhen(null, NOW)).toBe("–");
  expect(fmtWhen(undefined, NOW)).toBe("–");
});

test("fmtElapsed: two units, floored, never negative", () => {
  expect(fmtElapsed(0)).toBe("0 min");
  expect(fmtElapsed(18)).toBe("18 min");
  expect(fmtElapsed(59.9)).toBe("59 min");
  expect(fmtElapsed(60)).toBe("1 h 00 m");
  expect(fmtElapsed(305)).toBe("5 h 05 m");
  expect(fmtElapsed(1439)).toBe("23 h 59 m");
  expect(fmtElapsed(1440)).toBe("1 d");
  expect(fmtElapsed(1500)).toBe("1 d 1 h");
  expect(fmtElapsed(8380)).toBe("5 d 19 h");
  expect(fmtElapsed(-5)).toBe("0 min");
  expect(fmtElapsed(Number.NaN)).toBe("0 min");
});

test("fmtElapsed says what the dashboard's duration() says", () => {
  for (const m of [0, 1, 35, 59, 60, 61, 365, 1439, 1440, 1441, 1500, 2880, 33998, 100_000]) {
    expect(fmtElapsed(m), `${m} minutes`).toBe(duration(m));
  }
});

test("dates use a fixed three-letter month: Sep, not Sept; the other months unchanged", () => {
  expect(fmtDate(new Date(2026, 8, 30))).toBe("30 Sep 2026");
  expect(fmtDate(new Date(2026, 7, 9))).toBe("09 Aug 2026");
  expect(fmtDateTime(new Date(2026, 5, 3, 13, 5))).toBe("03 Jun 2026, 1:05 pm");
  expect(fmtDate(null)).toBe("–");
  const months = Array.from({ length: 12 }, (_, m) => fmtDate(new Date(2026, m, 9)).split(" ")[1]);
  // The abbreviations en-IN always printed, except September's "Sept".
  expect(months).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
});

test("Wave 3's booked stamps are dated with fmtWhen: the consultation and Record Vitals", () => {
  const read = (rel: string) =>
    fs.readFileSync(path.join(path.resolve(__dirname, ".."), rel), "utf8").replace(/\r\n/g, "\n");
  // UI-08's own evidence screen: a visit carried from 13 Oct read "Booked 5:01 pm".
  const consult = read("src/app/(app)/doctor/consult/[encounterId]/page.tsx");
  expect(consult).toContain("Booked ${fmtWhen(enc.startedAt, now)}");
  expect(consult).not.toMatch(/Booked \$\{fmtTime\(/);
  const vitals = read("src/app/(app)/nurse/vitals/[encounterId]/page.tsx");
  expect(vitals).toContain("booked ${fmtWhen(row.enc.startedAt, now)}");
});

test("D-50 (UI-49): an age under a year reads '<1 y', never '0'; every other age is unchanged", () => {
  // Age is kept in whole years, so a baby under one year old is 0.
  expect(ageSex(0, "M")).toBe("<1 y / M");
  expect(ageSex(0, "F")).toBe("<1 y / F");
  expect(ageSex(1, "F")).toBe("1 / F");
  expect(ageSex(42, "M")).toBe("42 / M");
  expect(ageSex(103, "O")).toBe("103 / O");
});
