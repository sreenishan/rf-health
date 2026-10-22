/**
 * When a vitals set is due again: the existing 8-hour rule (owner decision
 * D-44 A, UI-08: "reuse 8 h for vitals", one number on every screen, not two).
 *
 * The same 8 hours already decide the dashboard's and the header bell's
 * "Vitals overdue" alerts for inpatients (`VITALS_DUE_MS` in
 * src/app/(app)/dashboard/_lib/insights.ts, compared the same way: strictly
 * more than 8 hours since the last reading). No source is cited for the
 * figure (RF_HEALTH_PROJECT_AUDIT.md:205); it is the app's rule, reused.
 *
 * Pure: no database, no clock of its own (the caller passes `now`), so a
 * rule spec can hold the boundary (tests/vitals-due-rules.spec.ts).
 */

/** Eight hours, in milliseconds: the same value as the dashboard's alerts. */
export const VITALS_DUE_MS = 8 * 3_600_000;

/** True once a reading taken at `recordedAt` is more than 8 hours old at `now`. */
export function vitalsOverdue(recordedAt: Date, now: Date): boolean {
  return now.getTime() - recordedAt.getTime() > VITALS_DUE_MS;
}
