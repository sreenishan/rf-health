import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { VITALS_DUE_MS, vitalsOverdue } from "../src/lib/vitals-due";

/**
 * D-44 (owner decision A; UI-08) on the ward chart (/nurse/inpatients/<id>):
 * the existing 8-hour rule, one number on every screen. The chart says
 * "Vitals overdue" exactly when the dashboard and the header bell already
 * raise that alert for the patient:
 *
 *  1. The same facts: the patient is in a bed (the open bed occupancy), the
 *     stay is not discharged, and the time since the last reading on the
 *     visit, or since admission when there is none, is MORE than 8 hours.
 *  2. The same number and comparison as the alerts (insights.ts), through
 *     src/lib/vitals-due.ts.
 *  3. The alert's own words, on a warn StatusPill in the Latest observations
 *     header, and the Readings charted figure's icon in the warn tone.
 *
 * Pure: reads the sources, no browser, no database. The rule's own boundary
 * is held by tests/vitals-due-rules.spec.ts (Wave 3 T2); a short check here
 * keeps this spec meaningful on its own.
 */

const REPO = path.resolve(__dirname, "..");
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), "utf8").replace(/\r\n/g, "\n");
const CHART = "src/app/(app)/nurse/inpatients/[admissionId]/page.tsx";
const INSIGHTS = "src/app/(app)/dashboard/_lib/insights.ts";

test("the rule: more than 8 hours, as the alerts compare", () => {
  const now = new Date(2026, 9, 22, 20, 0);
  expect(vitalsOverdue(new Date(now.getTime() - VITALS_DUE_MS), now)).toBe(false);
  expect(vitalsOverdue(new Date(now.getTime() - VITALS_DUE_MS - 1), now)).toBe(true);
  expect(read(INSIGHTS)).toContain("const VITALS_DUE_MS = 8 * 3_600_000;");
  expect(VITALS_DUE_MS).toBe(8 * 3_600_000);
});

test("the alerts' facts: a patient in a bed, not discharged, last reading or else admission", () => {
  const insights = read(INSIGHTS);
  expect(insights).toContain("since: p.lastVitals ? new Date(p.lastVitals) : p.admittedAt");
  expect(insights).toContain(".filter((p) => now.getTime() - p.since.getTime() > VITALS_DUE_MS)");
  expect(insights).toMatch(/and\(eq\(bedOccupancy\.admissionId, admission\.id\), isNull\(bedOccupancy\.toTs\)\)/);
  expect(insights).toContain(".where(isNull(admission.dischargedAt))");

  const chart = read(CHART);
  expect(chart).toContain('import { vitalsOverdue } from "@/lib/vitals-due";');
  // `place` is the open bed occupancy (toTs IS NULL); `readings` are newest first.
  expect(chart).toMatch(/\.where\(and\(eq\(bedOccupancy\.admissionId, id\), isNull\(bedOccupancy\.toTs\)\)\)/);
  expect(chart).toContain(".orderBy(desc(vitals.recordedAt), desc(vitals.id));");
  expect(chart).toContain("const lastReading = readings[0];");
  expect(chart).toMatch(
    /const vitalsDue =\s*!!place && !row\.adm\.dischargedAt && vitalsOverdue\(lastReading\?\.recordedAt \?\? row\.adm\.admittedAt, now\);/
  );
});

test("the chart says it in the alert's words, in the Latest observations header", () => {
  const chart = read(CHART);
  expect(chart).toContain('actions={vitalsDue ? <StatusPill tone="warn">Vitals overdue</StatusPill> : undefined}');
  expect(chart).toMatch(/title="Latest observations"[\s\S]{0,200}actions=\{vitalsDue \?/);
  expect(chart).toMatch(/label="Readings charted"[\s\S]{0,120}iconClassName=\{vitalsDue \? "text-warn" : undefined\}/);
  expect(read(INSIGHTS)).toContain("title: `Vitals overdue · ${p.patientName}`");
});
