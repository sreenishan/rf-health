import { expect, test } from "@playwright/test";
import { age, duration } from "../src/app/(app)/dashboard/_lib/format";

/**
 * The dashboard's readable durations (display only). Long waits read in days
 * and hours ("23 d 14 h", not "566 h 38 m"); a wait under a day keeps hours
 * and minutes; nothing is ever rounded up or negative. Pure: no browser, no
 * database.
 */

test("duration() prints the two units that matter, flooring, never negative", () => {
  expect(duration(0)).toBe("0 min");
  expect(duration(59)).toBe("59 min");
  expect(duration(59.9)).toBe("59 min");
  expect(duration(60)).toBe("1 h 00 m");
  expect(duration(365)).toBe("6 h 05 m");
  expect(duration(1439)).toBe("23 h 59 m");
  expect(duration(1440)).toBe("1 d");
  expect(duration(1500)).toBe("1 d 1 h");
  expect(duration(33998)).toBe("23 d 14 h");
  expect(duration(-5)).toBe("0 min");
});

test("age() is the duration between two times, and zero when the time is ahead", () => {
  const now = new Date("2026-10-21T10:00:00Z");
  expect(age(now, new Date("2026-10-21T09:25:00Z"))).toBe("35 min");
  expect(age(now, new Date("2026-10-10T06:00:00Z"))).toBe("11 d 4 h");
  expect(age(now, new Date("2026-10-21T11:00:00Z"))).toBe("0 min");
});
