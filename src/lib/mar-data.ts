import { and, asc, eq, gte, inArray, max, sql } from "drizzle-orm";
import { clinicalNote, db, medicationAdministration, medicationStop, prescription } from "@/lib/db";
import type { MedicationAdministration, MedicationStop, Prescription } from "@/lib/db/schema";
import { recorderNames } from "@/lib/signers";
import {
  OVERDUE_AFTER_MIN,
  OVERDUE_FLAG_HOURS,
  adjacentDueTimes,
  doseState,
  dueTimes,
  istDayKey,
  istDayStart,
  lineStatus,
  marKind,
  marLine,
  type DoseState,
  type LineStatus,
  type MarKind,
  type MarStay,
} from "@/lib/mar";

/**
 * The stay's Medication Administration Record (0032), read for one IST day:
 * the shared reading behind the ward chart's and the inpatient chart's
 * Medication Chart. The rules are @/lib/mar's.
 */

const MIN = 60_000;
const DAY = 24 * 60 * MIN;

export type MarDose = { dueAt: Date; state: DoseState; record: MedicationAdministration | null };

export type MarChartLine = {
  rx: Prescription;
  kind: MarKind;
  status: LineStatus;
  stop: MedicationStop | null;
  /** The day's scheduled doses (scheduled and STAT lines). */
  doses: MarDose[];
  /** Doses given when required on the day (SOS and lines with no set times). */
  prnGiven: MedicationAdministration[];
};

export type MarOverdue = { rx: Prescription; dueAt: Date };

export type MarChart = {
  day: string;
  lines: MarChartLine[];
  /** Doses due between OVERDUE_FLAG_HOURS ago and OVERDUE_AFTER_MIN ago with no record, oldest first. */
  overdue: MarOverdue[];
  /** Who recorded each dose and stopped each line, by login id. */
  names: Map<number, string>;
  /** Doses recorded on the stay, all days. */
  recordedCount: number;
};

/** The day shown: the one asked for while it is within the stay, else today (or the discharge day). */
export function marDay(asked: string | undefined, stay: MarStay, now: Date): string {
  const last = istDayKey(stay.dischargedAt ?? now);
  const first = istDayKey(stay.admittedAt);
  if (asked && istDayStart(asked) && asked >= first && asked <= last) return asked;
  return last;
}

/**
 * When the visit's OPD consultation was signed: its last consultation note
 * (ward-round notes, marked `_mode: round`, do not count), or null. Prescription
 * lines up to then are the take-home prescription and stay off the chart.
 */
export async function consultedAt(exec: Pick<typeof db, "select">, encounterId: number): Promise<Date | null> {
  const row = await exec
    .select({ at: max(clinicalNote.createdAt) })
    .from(clinicalNote)
    .where(and(eq(clinicalNote.encounterId, encounterId), sql`(${clinicalNote.payload} ->> '_mode') is distinct from 'round'`));
  return row[0]?.at ?? null;
}

export async function marChart(
  adm: { id: number; admittedAt: Date; dischargedAt: Date | null },
  encounterId: number,
  now: Date,
  day: string,
): Promise<MarChart> {
  const stay: MarStay = { admittedAt: adm.admittedAt, dischargedAt: adm.dischargedAt };
  const consulted = await consultedAt(db, encounterId);
  const rxs = (
    await db
      .select()
      .from(prescription)
      .where(and(eq(prescription.encounterId, encounterId), gte(prescription.orderedAt, adm.admittedAt)))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id))
  ).filter((rx) => marLine(rx, stay, consulted));
  const ids = rxs.map((r) => r.id);
  const stops = ids.length ? await db.select().from(medicationStop).where(inArray(medicationStop.prescriptionId, ids)) : [];
  const records = await db
    .select()
    .from(medicationAdministration)
    .where(eq(medicationAdministration.admissionId, adm.id))
    .orderBy(asc(medicationAdministration.recordedAt), asc(medicationAdministration.id));
  const names = await recorderNames([...records.map((r) => r.recordedBy), ...stops.map((s) => s.stoppedBy)]);

  const stopOf = new Map(stops.map((s) => [s.prescriptionId, s]));
  const scheduled = new Map(records.filter((r) => r.dueAt).map((r) => [`${r.prescriptionId}@${r.dueAt!.getTime()}`, r]));
  const start = istDayStart(day)!;
  const end = new Date(start.getTime() + DAY);
  const flagFrom = new Date(now.getTime() - OVERDUE_FLAG_HOURS * 60 * MIN);
  const flagTo = new Date(now.getTime() - OVERDUE_AFTER_MIN * MIN + 1);

  const lines: MarChartLine[] = [];
  const overdue: MarOverdue[] = [];
  for (const rx of rxs) {
    const stop = stopOf.get(rx.id) ?? null;
    const stoppedAt = stop?.stoppedAt ?? null;
    const kind = marKind(rx.frequency);
    const doses: MarDose[] = dueTimes(rx, stay, stoppedAt, start, end).map((dueAt) => {
      const record = scheduled.get(`${rx.id}@${dueAt.getTime()}`) ?? null;
      return { dueAt, record, state: doseState(dueAt, record?.outcome, now) };
    });
    // A dose recorded ahead of its time (up to an hour early) stays on the chart when the
    // line is stopped, or the patient discharged, before the time it was due.
    const listed = new Set(doses.map((d) => d.dueAt.getTime()));
    for (const r of records)
      if (r.prescriptionId === rx.id && r.dueAt && r.dueAt >= start && r.dueAt < end && !listed.has(r.dueAt.getTime()))
        doses.push({ dueAt: r.dueAt, record: r, state: r.outcome });
    // Today's chart also lists the doses due now from the day before or after it (adjacentDueTimes).
    for (const dueAt of adjacentDueTimes(rx, stay, stoppedAt, day, now)) {
      const record = scheduled.get(`${rx.id}@${dueAt.getTime()}`) ?? null;
      doses.push({ dueAt, record, state: doseState(dueAt, record?.outcome, now) });
    }
    doses.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
    const prnGiven = records.filter(
      (r) => r.prescriptionId === rx.id && !r.dueAt && r.administeredAt && r.administeredAt >= start && r.administeredAt < end,
    );
    lines.push({ rx, kind, status: lineStatus(rx, stay, stoppedAt, now), stop, doses, prnGiven });
    for (const dueAt of dueTimes(rx, stay, stoppedAt, flagFrom, flagTo))
      if (!scheduled.has(`${rx.id}@${dueAt.getTime()}`)) overdue.push({ rx, dueAt });
  }
  overdue.sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  return { day, lines, overdue, names, recordedCount: records.length };
}
