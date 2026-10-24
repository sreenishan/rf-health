import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { VITALS_DUE_MS, vitalsOverdue } from "../src/lib/vitals-due";

/**
 * D-44 (owner decision A, UI-08): the vitals age warning reuses the existing
 * 8-hour rule, one number on every screen. Checked without a browser:
 *
 *  1. The rule itself: a reading is overdue only when it is MORE than 8 hours
 *     old (the boundary the dashboard's alerts use), never when it is newer.
 *  2. It is the dashboard's number: insights.ts still holds 8 hours and the
 *     same strict comparison, so the alerts and the nurse's screens agree.
 *  3. The nurse's OPD queue and Record Vitals screen show "Vitals overdue"
 *     (the alerts' own words) through vitalsOverdue, only for a visit still in
 *     clinic that still takes readings; the queue keeps its existing action
 *     labels (D-48's wording is not decided: Record Vitals and Repeat Reading
 *     stay as they were).
 *
 * Source files are read as text (CRLF or LF), as void-reopen-rules.spec.ts does.
 */

const REPO = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(REPO, p), "utf8").replace(/\r\n/g, "\n");
const HOUR = 3_600_000;
const NOW = new Date("2026-10-22T14:00:00+05:30");
const ago = (ms: number) => new Date(NOW.getTime() - ms);

test("a reading is overdue only once it is more than 8 hours old", () => {
  expect(VITALS_DUE_MS).toBe(8 * HOUR);
  expect(vitalsOverdue(ago(0), NOW)).toBe(false);
  expect(vitalsOverdue(ago(7 * HOUR + 59 * 60_000), NOW)).toBe(false);
  // Exactly 8 hours is not yet overdue: the alerts compare with ">" too.
  expect(vitalsOverdue(ago(8 * HOUR), NOW)).toBe(false);
  expect(vitalsOverdue(ago(8 * HOUR + 1), NOW)).toBe(true);
  expect(vitalsOverdue(ago(30 * HOUR), NOW)).toBe(true);
  // A clock a little ahead on the recording side never reads as overdue.
  expect(vitalsOverdue(new Date(NOW.getTime() + 5 * 60_000), NOW)).toBe(false);
});

test("the dashboard's overdue-vitals alerts use the same 8 hours and the same comparison", () => {
  const insights = read("src/app/(app)/dashboard/_lib/insights.ts");
  expect(insights).toContain("const VITALS_DUE_MS = 8 * 3_600_000;");
  expect(insights).toMatch(/now\.getTime\(\) - p\.since\.getTime\(\) > VITALS_DUE_MS/);
  const rule = read("src/lib/vitals-due.ts");
  expect(rule).toContain("export const VITALS_DUE_MS = 8 * 3_600_000;");
  expect(rule).toContain("return now.getTime() - recordedAt.getTime() > VITALS_DUE_MS;");
});

test("the nurse's queue shows Vitals overdue through the rule, only for a visit still in clinic", () => {
  const queue = read("src/app/(app)/nurse/page.tsx");
  expect(queue).toContain('import { vitalsOverdue } from "@/lib/vitals-due";');
  expect(queue).toMatch(
    /const overdue =\s*reading !== undefined &&\s*stillInClinic &&\s*canRecordOpdVitals\(r\) &&\s*vitalsOverdue\(reading\.recordedAt, now\);/
  );
  expect(queue).toMatch(/\{overdue && \(\s*<StatusPill tone="warn"[^>]*>\s*Vitals overdue\s*<\/StatusPill>/);
  // D-48 waits: the action labels are the ones the queue always had.
  expect(queue).toContain("Record Vitals");
  expect(queue).toContain("Repeat Reading");
});

test("the Record Vitals screen marks an overdue last reading with the same rule", () => {
  const screen = read("src/app/(app)/nurse/vitals/[encounterId]/page.tsx");
  expect(screen).toContain('import { vitalsOverdue } from "@/lib/vitals-due";');
  expect(screen).toContain(
    "const overdue = last !== undefined && !closed && !ended && stillInClinic && vitalsOverdue(last.recordedAt, now);"
  );
  expect(screen).toContain('actions={overdue ? <StatusPill tone="warn">Vitals overdue</StatusPill> : undefined}');
});
