import { and, asc, eq, gte, inArray, isNull, lt, notInArray, sql, type SQLWrapper } from "drizzle-orm";
import {
  admission,
  bed,
  bedOccupancy,
  billLine,
  consultant,
  db,
  encounter,
  encounterDiagnosis,
  encounterPayer,
  icdCode,
  labOrder,
  labResult,
  labSample,
  patient,
  payer,
  radiologyOrder,
  radiologyReport,
  ward, first } from "@/lib/db";
import { BILL_CATEGORIES, ENCOUNTER_STATUS_ORDER, WARDS, type EncounterStatus } from "@/lib/constants";
import { bedDays, dayOfStay } from "@/lib/money";
import { addDays, dayKey, eachDay, startOfDay, type DateRange } from "./range";
import { getBillTotals, STATUS_BILLED } from "@/lib/billing";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";

/**
 * Every figure the management screen shows, derived from the database and
 * nowhere else.
 *
 * Two kinds of reading live here and the distinction is deliberate:
 *
 *   • **Stock** — how many patients are on the floor, how many beds are full.
 *     True as of now, independent of the reporting period.
 *   • **Flow** — admissions, footfall, revenue, orders. Counted inside the
 *     period the reader chose.
 *
 * Nothing is estimated, extrapolated or defaulted to a plausible-looking
 * number: where the underlying table is empty the count is 0 and the screen
 * says so. Every average returns `null` rather than NaN when it has nothing to
 * average, so a panel can render "–" instead of inventing a mean.
 */

/* ── small helpers ───────────────────────────────────────────────────────── */

function pct(n: number, total: number): number {
  return total === 0 ? 0 : (n / total) * 100;
}

/** Mean, or null when there is nothing to take a mean of. Never NaN. */
function mean(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

/** Buckets timestamps into one count per day of the period. */
function seriesOf(range: DateRange, stamps: (Date | null)[]): DaySeries {
  const buckets = new Map<string, number>();
  for (const d of eachDay(range)) buckets.set(dayKey(d), 0);
  for (const t of stamps) {
    if (!t) continue;
    const k = dayKey(t);
    if (buckets.has(k)) buckets.set(k, (buckets.get(k) ?? 0) + 1);
  }
  const points = [...buckets.entries()].map(([key, value]) => ({ key, value }));
  return { points, total: points.reduce((n, p) => n + p.value, 0) };
}

export type DaySeries = { points: { key: string; value: number }[]; total: number };

/** Sums an already-loaded set of amounts into one bar per day. */
function amountSeries(range: DateRange, rows: { at: Date; amount: number }[]): DaySeries {
  const buckets = new Map<string, number>();
  for (const d of eachDay(range)) buckets.set(dayKey(d), 0);
  for (const r of rows) {
    const k = dayKey(r.at);
    if (buckets.has(k)) buckets.set(k, (buckets.get(k) ?? 0) + r.amount);
  }
  const points = [...buckets.entries()].map(([key, value]) => ({ key, value }));
  return { points, total: points.reduce((n, p) => n + p.value, 0) };
}

/** `col` falls inside the period — half-open, so no event is counted twice. */
const inPeriod = (col: SQLWrapper, range: DateRange) =>
  and(gte(col, range.from), lt(col, range.end));

/* ════════════════════════════════════════════════════════════════════════════
 * CENSUS AND OCCUPANCY
 * ════════════════════════════════════════════════════════════════════════════ */

export type WardOccupancy = {
  id: number;
  name: string;
  roomType: string;
  dailyRate: number;
  total: number;
  occupied: number;
  /** Occupied beds whose patient is discharged but not yet physically out. */
  pending: number;
  vacant: number;
  percent: number;
};

export type Census = {
  admissionsToday: number;
  dischargesToday: number;
  admissionsInPeriod: number;
  dischargesInPeriod: number;
  /** Admissions with no discharge recorded — the patients on the floor now. */
  inpatientsNow: number;
  beds: { total: number; occupied: number; vacant: number; pending: number; percent: number };
  wards: WardOccupancy[];
  /** Mean bed-days of the stays that ENDED inside the period. Null if none did. */
  alos: number | null;
  alosBasis: number;
  /** Mean day-of-stay of everyone currently admitted. Null if the floor is empty. */
  meanStaySoFar: number | null;
  admissionSeries: DaySeries;
  dischargeSeries: DaySeries;
};

/** Display order follows WARDS in constants — General, Semi-Private, Private, ICU. */
const WARD_ORDER = new Map<string, number>(WARDS.map((w, i) => [w.name as string, i]));

/** Every stay on record: the one read admissions and discharges are counted from. */
function loadStays() {
  return db
    .select({
      admittedAt: admission.admittedAt,
      dischargedAt: admission.dischargedAt,
    })
    .from(admission);
}

type Stay = Awaited<ReturnType<typeof loadStays>>[number];

const within = (t: Date | null, from: Date, end: Date) =>
  !!t && t.getTime() >= from.getTime() && t.getTime() < end.getTime();

/** Admissions and discharges inside the period, and the mean stay of those discharged. */
export type Movement = Pick<Census, "admissionsInPeriod" | "dischargesInPeriod" | "alos" | "alosBasis">;

function movementOf(stays: Stay[], range: DateRange): Movement {
  const endedInPeriod = stays.filter((s) => within(s.dischargedAt, range.from, range.end));
  return {
    admissionsInPeriod: stays.filter((s) => within(s.admittedAt, range.from, range.end)).length,
    dischargesInPeriod: endedInPeriod.length,
    alos: mean(endedInPeriod.map((s) => bedDays(s.admittedAt, s.dischargedAt as Date))),
    alosBasis: endedInPeriod.length,
  };
}

/**
 * The period movement of the census on its own, computed by the same code as
 * getCensus, for a screen that needs these figures without the bed read.
 */
export async function getMovement(range: DateRange): Promise<Movement> {
  return movementOf(await loadStays(), range);
}

export async function getCensus(range: DateRange): Promise<Census> {
  const today = startOfDay(new Date());
  const tomorrow = addDays(today, 1);

  const stays = await loadStays();
  const movement = movementOf(stays, range);

  const admissionsToday = stays.filter((s) => within(s.admittedAt, today, tomorrow)).length;
  const dischargesToday = stays.filter((s) => within(s.dischargedAt, today, tomorrow)).length;
  const open = stays.filter((s) => s.dischargedAt === null);

  // ── Beds, from the occupancy ledger rather than bed.status, so this agrees
  //    with the bed board: a bed is held until its occupancy row is closed.
  const wards = await db.select().from(ward);
  const allBeds = await db.select({ id: bed.id, wardId: bed.wardId, status: bed.status }).from(bed);
  const openOccupancies = await db
      .select({ bedId: bedOccupancy.bedId, dischargedAt: admission.dischargedAt })
      .from(bedOccupancy)
      .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
      .where(isNull(bedOccupancy.toTs));

  const heldBy = new Map<number, boolean>(); // bedId → discharge pending?
  for (const o of openOccupancies) heldBy.set(o.bedId, o.dischargedAt !== null);

  const wardRows: WardOccupancy[] = wards
    .map((w) => {
      const inWard = allBeds.filter((b) => b.wardId === w.id);
      const ids = inWard.map((b) => b.id);
      const occupied = ids.filter((id) => heldBy.has(id)).length;
      // Free means allocatable now: not held, and not reserved, being cleaned
      // or under maintenance.
      const vacant = inWard.filter((b) => !heldBy.has(b.id) && b.status === "vacant").length;
      const pending = ids.filter((id) => heldBy.get(id) === true).length;
      return {
        id: w.id,
        name: w.name,
        roomType: w.roomType,
        dailyRate: w.dailyRate,
        total: ids.length,
        occupied,
        pending,
        vacant,
        percent: Math.round(pct(occupied, ids.length)),
      };
    })
    .sort((a, b) => (WARD_ORDER.get(a.name) ?? 99) - (WARD_ORDER.get(b.name) ?? 99) || a.id - b.id);

  const total = wardRows.reduce((n, w) => n + w.total, 0);
  const occupied = wardRows.reduce((n, w) => n + w.occupied, 0);
  const pending = wardRows.reduce((n, w) => n + w.pending, 0);
  const vacant = wardRows.reduce((n, w) => n + w.vacant, 0);

  return {
    admissionsToday,
    dischargesToday,
    admissionsInPeriod: movement.admissionsInPeriod,
    dischargesInPeriod: movement.dischargesInPeriod,
    inpatientsNow: open.length,
    beds: {
      total,
      occupied,
      vacant,
      pending,
      percent: Math.round(pct(occupied, total)),
    },
    wards: wardRows,
    alos: movement.alos,
    alosBasis: movement.alosBasis,
    meanStaySoFar: mean(open.map((s) => dayOfStay(s.admittedAt))),
    admissionSeries: seriesOf(
      range,
      stays.map((s) => s.admittedAt)
    ),
    dischargeSeries: seriesOf(
      range,
      stays.map((s) => s.dischargedAt)
    ),
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * OPD ACTIVITY
 * ════════════════════════════════════════════════════════════════════════════ */

/**
 * The encounters that count as OPD visits: every one that began as an
 * outpatient visit, including those admitted since.
 *
 * Every encounter is opened as type "opd" (an OPD booking, an appointment
 * arrival, a casualty arrival: see actions/patients.ts and
 * actions/scheduling.ts). The only write that changes the type is
 * `admitPatient`, which turns it to "ipd", and only from `admission_advised`,
 * the status an OPD consultation leaves. So an "ipd" encounter is an OPD visit
 * that was later admitted, and its `startedAt` is still the visit's arrival.
 * Filtering on type "opd" alone dropped a visit from the day's figures the
 * moment its patient was admitted.
 *
 * Casualty arrivals open the same kind of OPD encounter and were already
 * counted this way; this neither adds nor removes them.
 *
 * A visit closed as Entered in Error or Left Without Being Seen is not counted:
 * it was opened by mistake, or the patient was never seen.
 */
export function beganAsOpdVisit() {
  return and(inArray(encounter.type, ["opd", "ipd"]), notInArray(encounter.status, CLOSED_VISIT_STATUSES))!;
}

export type OpdSlice = { label: string; sub?: string; count: number };

export type OpdActivity = {
  total: number;
  departments: OpdSlice[];
  consultants: OpdSlice[];
  statuses: { status: EncounterStatus; count: number }[];
  /** Visits still short of `consulted` — the queue that has not cleared. */
  openQueue: number;
  series: DaySeries;
};

/**
 * The consultant who saw the visit in OPD: the one it was booked with. An
 * admitted visit handed to another treating consultant (GAP-005) keeps its
 * first consultant in its earliest consultant_transfer row; any other visit
 * still has it in encounter.consultant_id. Spelled out with full table names,
 * as drizzle drops them in a single-table select.
 */
export const SEEN_BY = sql`coalesce((select ct."from_consultant_id" from "consultant_transfer" ct where ct."encounter_id" = "encounter"."id" order by ct."changed_at", ct."id" limit 1), "encounter"."consultant_id")`;

export async function getOpdActivity(range: DateRange): Promise<OpdActivity> {
  const rows = await db
      .select({
        id: encounter.id,
        department: encounter.department,
        status: encounter.status,
        startedAt: encounter.startedAt,
        consultantName: consultant.name,
      })
      .from(encounter)
      .innerJoin(consultant, sql`${consultant.id} = ${SEEN_BY}`)
      .where(and(beganAsOpdVisit(), inPeriod(encounter.startedAt, range)))
      .orderBy(asc(encounter.startedAt));

  const tally = (key: (r: (typeof rows)[number]) => string) => {
    const m = new Map<string, number>();
    for (const r of rows) m.set(key(r), (m.get(key(r)) ?? 0) + 1);
    return [...m.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  };

  const deptOf = new Map<string, string>();
  for (const r of rows) deptOf.set(r.consultantName, r.department);

  const statusCounts = new Map<string, number>();
  for (const r of rows) statusCounts.set(r.status, (statusCounts.get(r.status) ?? 0) + 1);

  const consultedIndex = ENCOUNTER_STATUS_ORDER.indexOf("consulted");
  const openQueue = rows.filter(
    (r) => ENCOUNTER_STATUS_ORDER.indexOf(r.status as EncounterStatus) < consultedIndex
  ).length;

  return {
    total: rows.length,
    departments: tally((r) => r.department),
    consultants: tally((r) => r.consultantName).map((s) => ({
      ...s,
      sub: deptOf.get(s.label),
    })),
    statuses: ENCOUNTER_STATUS_ORDER.filter((s) => statusCounts.has(s)).map((status) => ({
      status,
      count: statusCounts.get(status) ?? 0,
    })),
    openQueue,
    series: seriesOf(
      range,
      rows.map((r) => r.startedAt)
    ),
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * REVENUE
 * ════════════════════════════════════════════════════════════════════════════ */

export type RevenueSlice = {
  label: string;
  sub?: string;
  lines: number;
  gross: number;
  payerShare: number;
  patientShare: number;
};

export type Revenue = {
  gross: number;
  payerShare: number;
  patientShare: number;
  lineCount: number;
  encounters: number;
  /**
   * Patient share still to collect on the encounters whose final bill falls in
   * this period, net of the advance held against each. Never negative.
   */
  outstanding: number;
  /** Advances held against the encounters whose final bill falls in this period. */
  advances: number;
  categories: RevenueSlice[];
  payers: RevenueSlice[];
  series: DaySeries;
};

/** Bill lines are grouped in the order the printed bill prints them. */
const CATEGORY_ORDER = new Map<string, number>(BILL_CATEGORIES.map((c, i) => [c as string, i]));

export async function getRevenue(range: DateRange): Promise<Revenue> {
  // Every line posted in the period, reversal entries included: an entry
  // carries the reversed charge's amount and shares negated, so the sums below
  // are net of it (in the period the entry was made) and nothing is counted twice.
  const lines = await db
      .select({
        encounterId: billLine.encounterId,
        category: billLine.category,
        amount: billLine.amount,
        payerShare: billLine.payerShare,
        patientShare: billLine.patientShare,
        createdAt: billLine.createdAt,
      })
      .from(billLine)
      .where(inPeriod(billLine.createdAt, range));

  const encounterIds = [...new Set(lines.map((l) => l.encounterId))];

  // Payer per encounter, read through encounter_payer exactly as billing does.
  const payerRows = encounterIds.length
    ? (await db
              .select({
                encounterId: encounterPayer.encounterId,
                name: payer.name,
                type: payer.type,
              })
              .from(encounterPayer)
              .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
              .where(inArray(encounterPayer.encounterId, encounterIds)))
    : [];
  const payerOf = new Map(payerRows.map((r) => [r.encounterId, r]));

  const blank = (label: string, sub?: string): RevenueSlice => ({
    label,
    sub,
    lines: 0,
    gross: 0,
    payerShare: 0,
    patientShare: 0,
  });

  const byCategory = new Map<string, RevenueSlice>();
  const byPayer = new Map<string, RevenueSlice>();

  for (const l of lines) {
    const c = byCategory.get(l.category) ?? blank(l.category);
    c.lines += 1;
    c.gross += l.amount;
    c.payerShare += l.payerShare;
    c.patientShare += l.patientShare;
    byCategory.set(l.category, c);

    const p = payerOf.get(l.encounterId);
    const key = p?.name ?? "Payer not assigned";
    const slice = byPayer.get(key) ?? blank(key, p?.type);
    slice.lines += 1;
    slice.gross += l.amount;
    slice.payerShare += l.payerShare;
    slice.patientShare += l.patientShare;
    byPayer.set(key, slice);
  }

  // ── Outstanding: the patient's part of every encounter billed in this
  //    period, less the advance already held against it. Clamped at zero per
  //    encounter — an over-paid advance is not a debt the hospital can chase,
  //    and letting it net off another patient's balance would flatter the total.
  //
  //    "Billed in this period" means the final bill is: the encounter is at
  //    `billed` and its bill date falls in the period. The bill date is the one
  //    the printed bill and Bill History show (`getBillSummary`: the last
  //    posted line's `created_at`). Each of those bills is taken whole, every
  //    line whenever it was posted, against its whole advance, exactly as the
  //    bill's own balance is worked out (`getBillTotals`). A visit not yet
  //    billed owes nothing final yet and holds its advance against a bill not
  //    yet raised, so it is in neither figure.
  const billDate = sql`(array_agg(${billLine.createdAt} order by ${billLine.id} desc))[1]`;
  const billedInPeriod = (
    await db
      .select({ encounterId: billLine.encounterId })
      .from(billLine)
      .innerJoin(encounter, eq(encounter.id, billLine.encounterId))
      .where(eq(encounter.status, STATUS_BILLED))
      .groupBy(billLine.encounterId)
      .having(and(gte(billDate, range.from), lt(billDate, range.end)))
  ).map((r) => r.encounterId);
  const bills = await getBillTotals(billedInPeriod);

  let outstanding = 0;
  let advances = 0;
  for (const b of bills.values()) {
    advances += b.advance;
    outstanding += Math.max(0, b.balance);
  }

  const sortSlices = (xs: RevenueSlice[]) => xs.sort((a, b) => b.gross - a.gross);

  return {
    gross: lines.reduce((n, l) => n + l.amount, 0),
    payerShare: lines.reduce((n, l) => n + l.payerShare, 0),
    patientShare: lines.reduce((n, l) => n + l.patientShare, 0),
    lineCount: lines.length,
    encounters: encounterIds.length,
    outstanding,
    advances,
    categories: [...byCategory.values()].sort(
      (a, b) =>
        (CATEGORY_ORDER.get(a.label) ?? 99) - (CATEGORY_ORDER.get(b.label) ?? 99) ||
        a.label.localeCompare(b.label)
    ),
    payers: sortSlices([...byPayer.values()]),
    series: amountSeries(
      range,
      lines.map((l) => ({ at: l.createdAt, amount: l.amount }))
    ),
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * DIAGNOSTICS
 * ════════════════════════════════════════════════════════════════════════════ */

export type VolumeRow = { label: string; sub?: string; count: number; pending: number };

export type LabStats = {
  ordered: number;
  collected: number;
  resulted: number;
  validated: number;
  /** Ordered, no sample drawn yet. */
  awaitingCollection: number;
  /** Sample in the lab, no result entered. */
  awaitingResult: number;
  /** Result entered, no pathologist release. */
  awaitingValidation: number;
  tests: VolumeRow[];
  series: DaySeries;
};

export type RadiologyStats = {
  ordered: number;
  performed: number;
  reported: number;
  awaitingStudy: number;
  awaitingReport: number;
  modalities: VolumeRow[];
  series: DaySeries;
};

export type Diagnostics = { lab: LabStats; radiology: RadiologyStats };

export async function getDiagnostics(range: DateRange): Promise<Diagnostics> {
  /* ── Laboratory ───────────────────────────────────────────────────────── */
  const orders = await db
      .select({ id: labOrder.id, testName: labOrder.testName, orderedAt: labOrder.orderedAt })
      .from(labOrder)
      .where(inPeriod(labOrder.orderedAt, range));

  const orderIds = orders.map((o) => o.id);

  const sampled = new Set(
    orderIds.length
      ? (await db
                    .select({ labOrderId: labSample.labOrderId })
                    .from(labSample)
                    .where(inArray(labSample.labOrderId, orderIds)))
          .map((r) => r.labOrderId)
      : []
  );

  const resultRows = orderIds.length
    ? (await db
              .select({ labOrderId: labResult.labOrderId, validatedAt: labResult.validatedAt })
              .from(labResult)
              .where(inArray(labResult.labOrderId, orderIds)))
    : [];
  const resulted = new Set(resultRows.map((r) => r.labOrderId));
  const validated = new Set(resultRows.filter((r) => r.validatedAt !== null).map((r) => r.labOrderId));

  const testTally = new Map<string, { count: number; pending: number }>();
  for (const o of orders) {
    const t = testTally.get(o.testName) ?? { count: 0, pending: 0 };
    t.count += 1;
    if (!validated.has(o.id)) t.pending += 1;
    testTally.set(o.testName, t);
  }

  const lab: LabStats = {
    ordered: orders.length,
    collected: orders.filter((o) => sampled.has(o.id)).length,
    resulted: orders.filter((o) => resulted.has(o.id)).length,
    validated: orders.filter((o) => validated.has(o.id)).length,
    awaitingCollection: orders.filter((o) => !sampled.has(o.id)).length,
    awaitingResult: orders.filter((o) => sampled.has(o.id) && !resulted.has(o.id)).length,
    awaitingValidation: orders.filter((o) => resulted.has(o.id) && !validated.has(o.id)).length,
    tests: [...testTally.entries()]
      .map(([label, t]) => ({ label, count: t.count, pending: t.pending }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    series: seriesOf(
      range,
      orders.map((o) => o.orderedAt)
    ),
  };

  /* ── Radiology ────────────────────────────────────────────────────────── */
  const studies = await db
      .select({
        id: radiologyOrder.id,
        studyName: radiologyOrder.studyName,
        modality: radiologyOrder.modality,
        orderedAt: radiologyOrder.orderedAt,
        performedAt: radiologyOrder.performedAt,
      })
      .from(radiologyOrder)
      .where(inPeriod(radiologyOrder.orderedAt, range));

  const studyIds = studies.map((s) => s.id);
  const reportedIds = new Set(
    studyIds.length
      ? (await db
                    .select({ radiologyOrderId: radiologyReport.radiologyOrderId })
                    .from(radiologyReport)
                    .where(inArray(radiologyReport.radiologyOrderId, studyIds)))
          .map((r) => r.radiologyOrderId)
      : []
  );

  const modalityTally = new Map<string, { count: number; pending: number }>();
  for (const s of studies) {
    const t = modalityTally.get(s.modality) ?? { count: 0, pending: 0 };
    t.count += 1;
    if (!reportedIds.has(s.id)) t.pending += 1;
    modalityTally.set(s.modality, t);
  }

  const radiology: RadiologyStats = {
    ordered: studies.length,
    performed: studies.filter((s) => s.performedAt !== null).length,
    reported: studies.filter((s) => reportedIds.has(s.id)).length,
    awaitingStudy: studies.filter((s) => s.performedAt === null).length,
    awaitingReport: studies.filter((s) => !reportedIds.has(s.id)).length,
    modalities: [...modalityTally.entries()]
      .map(([label, t]) => ({ label, count: t.count, pending: t.pending }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    series: seriesOf(
      range,
      studies.map((s) => s.orderedAt)
    ),
  };

  return { lab, radiology };
}

/* ════════════════════════════════════════════════════════════════════════════
 * CLINICAL MIX
 * ════════════════════════════════════════════════════════════════════════════ */

export type DiagnosisRow = {
  code: string;
  title: string;
  chapter: string;
  count: number;
  primary: number;
};

export type ClinicalMix = {
  /** Whether the ICD master has been loaded at all. */
  codeMasterSize: number;
  /** Encounters in the period that have finished and are eligible for coding. */
  codeable: number;
  coded: number;
  diagnoses: DiagnosisRow[];
  chapters: { label: string; count: number }[];
};

/** An encounter can be coded once the clinical record is closed. */
const CLOSED_STATUSES: EncounterStatus[] = ["discharged", "billed", "consulted"];

export async function getClinicalMix(range: DateRange): Promise<ClinicalMix> {
  const codeMasterSize =
    (await db.select({ n: sql<number>`count(*)::int` }).from(icdCode).then(first))!?.n ?? 0;

  const periodEncounters = await db
      .select({ id: encounter.id, status: encounter.status })
      .from(encounter)
      .where(inPeriod(encounter.startedAt, range));

  const codeable = periodEncounters.filter((e) =>
    CLOSED_STATUSES.includes(e.status as EncounterStatus)
  ).length;

  const rows = await db
      .select({
        encounterId: encounterDiagnosis.encounterId,
        diagnosisType: encounterDiagnosis.diagnosisType,
        code: icdCode.code,
        title: icdCode.title,
        chapter: icdCode.chapter,
      })
      .from(encounterDiagnosis)
      .innerJoin(icdCode, eq(icdCode.id, encounterDiagnosis.icdCodeId))
      .innerJoin(encounter, eq(encounter.id, encounterDiagnosis.encounterId))
      .where(inPeriod(encounter.startedAt, range));

  const byCode = new Map<string, DiagnosisRow>();
  const byChapter = new Map<string, number>();
  for (const r of rows) {
    const d = byCode.get(r.code) ?? {
      code: r.code,
      title: r.title,
      chapter: r.chapter,
      count: 0,
      primary: 0,
    };
    d.count += 1;
    if (r.diagnosisType === "primary") d.primary += 1;
    byCode.set(r.code, d);
    byChapter.set(r.chapter, (byChapter.get(r.chapter) ?? 0) + 1);
  }

  return {
    codeMasterSize,
    codeable,
    coded: new Set(rows.map((r) => r.encounterId)).size,
    diagnoses: [...byCode.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code)),
    chapters: [...byChapter.entries()]
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
  };
}

/* ════════════════════════════════════════════════════════════════════════════
 * REGISTRATIONS — the one footfall figure that is not an encounter
 * ════════════════════════════════════════════════════════════════════════════ */

export async function getNewRegistrations(range: DateRange): Promise<number> {
  return (
    (await db
            .select({ n: sql<number>`count(*)::int` })
            .from(patient)
            .where(inPeriod(patient.createdAt, range)).then(first))!?.n ?? 0
  );
}
