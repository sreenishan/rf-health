import { and, asc, desc, eq, getTableName, gte, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db,
  appUser,
  consultant,
  encounter,
  labOrder,
  labResult,
  labResultRevision,
  labSample,
  patient,
  radiologyOrder,
  type Consultant,
  type Encounter,
  type LabOrder,
  type LabResult,
  type LabResultRevision,
  type LabSample,
  type Patient,
} from "@/lib/db";
import { LAB_ORDER_STATUS } from "@/lib/constants";
import type { Tone } from "@/components/ui/badge";
import { CLOSED_VISIT_STATUSES, isClosedVisit } from "@/lib/visit-closure";
import { consultantAsOf } from "@/lib/stay-movements";
import { AFTER_RELEASE, historyByResult } from "@/lib/result-corrections";
import { enteredByIds } from "@/lib/lab-attribution";
import { isImaging, parseValue, sampleNo, templateFor, type Flag } from "./analytes";

/**
 * Reading the laboratory worklist.
 *
 * `lab_order` carries no status column — and needs none. Where an order stands
 * is a fact about what has been recorded against it: a sample row means it has
 * been collected, result rows mean it has been resulted, a validation stamp on
 * those rows means it has been released. Deriving the stage from the evidence
 * is what makes the lifecycle forward-only by construction — there is no status
 * field for anyone to write backwards.
 */

export type LabStage = keyof typeof LAB_ORDER_STATUS;

export const LAB_STAGE_TONE: Record<LabStage, Tone> = {
  ordered: "neutral",
  collected: "info",
  resulted: "warn",
  validated: "ok",
};

export type LabRow = {
  order: LabOrder;
  patient: Patient;
  encounter: Encounter;
  consultant: Consultant;
  sample: LabSample | null;
  stage: LabStage;
  /** Analyte rows recorded so far, and how many fell outside their range. */
  resultCount: number;
  abnormalCount: number;
  /** The out-of-range rows by flag, so a list can tell a critical value from a merely abnormal one (UI-04). */
  flags: FlagCounts;
  enteredAt: Date | null;
  validatedAt: Date | null;
  collectedByName: string | null;
  validatedByName: string | null;
  /** The ordering doctor's login (lab_order.ordered_by, from 0018); null on an older order. */
  orderedByName: string | null;
};

/**
 * An order's out-of-range values by flag (display only, UI-04): `critical`
 * past a panic limit, `high` and `low` for a number outside its range, and
 * `abnormal` for a choice outside its normal set (stored as "high", shown
 * "A"). Each value counts once, in its own flag.
 */
export type FlagCounts = { critical: number; high: number; low: number; abnormal: number };

export const NO_FLAGS: FlagCounts = { critical: 0, high: 0, low: 0, abnormal: 0 };

/**
 * Counts the flags of an order's result rows, reading each analyte's kind off
 * the test's template. A row the template does not name (recorded under
 * another name) is a number when its value reads as one, else a choice.
 */
export function countFlags(
  testName: string,
  rows: readonly { analyte: string; flag: string; value: string }[]
): FlagCounts {
  const kinds = new Map(templateFor(testName).analytes.map((a) => [a.name, a.kind]));
  const c = { ...NO_FLAGS };
  for (const r of rows) {
    if (r.flag === "critical") c.critical++;
    else if (r.flag === "high" || r.flag === "low") {
      const kind = kinds.get(r.analyte) ?? (parseValue(r.value) === null ? "choice" : "numeric");
      if (kind !== "numeric") c.abnormal++;
      else c[r.flag]++;
    }
  }
  return c;
}

type Agg = {
  n: number;
  abnormal: number;
  validated: number;
  enteredAt: number | null;
  validatedAt: number | null;
  validatedBy: number | null;
  flags: FlagCounts;
};

/** The orders of one patient's visits, as a subquery: scopes a read to that patient's rows only. */
function ordersOfPatient(patientId: number) {
  return db
    .select({ id: labOrder.id })
    .from(labOrder)
    .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
    .where(eq(encounter.patientId, patientId));
}

/**
 * One grouped pass over `lab_result`, keyed by order, and the flags of its
 * out-of-range rows. With a patient, only that patient's orders are read.
 */
async function resultAggregates(patientId?: number): Promise<Map<number, Agg>> {
  const scope: SQL | undefined = patientId ? inArray(labResult.labOrderId, ordersOfPatient(patientId)) : undefined;
  const rows = await db
      .select({
        labOrderId: labResult.labOrderId,
        n: sql<number>`count(*)::int`,
        abnormal: sql<number>`sum(case when ${labResult.flag} <> 'normal' then 1 else 0 end)::int`,
        validated: sql<number>`sum(case when ${labResult.validatedAt} is not null then 1 else 0 end)::int`,
        enteredAt: sql<number | null>`max(${labResult.enteredAt})`,
        validatedAt: sql<number | null>`max(${labResult.validatedAt})`,
        validatedBy: sql<number | null>`max(${labResult.validatedBy})`,
      })
      .from(labResult)
      .where(scope)
      .groupBy(labResult.labOrderId);

  // Only the out-of-range rows, with the test they belong to: a choice
  // analyte's abnormal value is stored as "high" and is told apart by its kind.
  const flagged = await db
    .select({
      labOrderId: labResult.labOrderId,
      analyte: labResult.analyte,
      flag: labResult.flag,
      value: labResult.value,
      testName: labOrder.testName,
    })
    .from(labResult)
    .innerJoin(labOrder, eq(labOrder.id, labResult.labOrderId))
    .where(and(sql`${labResult.flag} <> 'normal'`, scope));
  const byOrder = new Map<number, typeof flagged>();
  for (const f of flagged) byOrder.set(f.labOrderId, [...(byOrder.get(f.labOrderId) ?? []), f]);

  return new Map(
    rows.map((r) => {
      const own = byOrder.get(r.labOrderId) ?? [];
      return [r.labOrderId, { ...r, flags: own.length ? countFlags(own[0].testName, own) : NO_FLAGS } as Agg];
    })
  );
}

/** The cosmetic logins, by id — who collected, who released. */
async function userNames(): Promise<Map<number, string>> {
  const rows = await db.select({ id: appUser.id, name: appUser.name }).from(appUser);
  return new Map(rows.map((u) => [u.id, u.name]));
}

function stageOf(sample: LabSample | null, agg: Pick<Agg, "n" | "validated"> | undefined): LabStage {
  if (!sample) return "ordered";
  if (!agg || agg.n === 0) return "collected";
  return agg.validated > 0 ? "validated" : "resulted";
}

/** The login that ordered the test (lab_order.ordered_by), as distinct from the visit's consultant. */
const orderer = alias(appUser, "orderer");

function baseSelect() {
  return db
    .select({ order: labOrder, patient, encounter, consultant, sample: labSample, orderedByName: orderer.name })
    .from(labOrder)
    .innerJoin(encounter, eq(labOrder.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
    .leftJoin(labSample, eq(labSample.labOrderId, labOrder.id))
    .leftJoin(orderer, eq(orderer.id, labOrder.orderedBy));
}

/**
 * Every laboratory order in the hospital with its stage resolved, or with a
 * patient only that patient's (read by patient in SQL, never the whole
 * hospital filtered afterwards; 1.2e). Imaging investigations raised from a
 * consultation are excluded: they carry no specimen and are performed and
 * reported by Radiology. `consultant` is the visit's consultant now; a screen
 * that names who asked uses `orderedByName`, or the consultant as of the
 * order's time (consultantAsOf / consultantsOfRecord).
 */
export async function labRows(opts: { patientId?: number } = {}): Promise<LabRow[]> {
  return (await rowsOf(opts.patientId)).filter((r) => !isImaging(r.order.testName));
}

/**
 * One patient's lab orders, read once (L6) and split: the laboratory tests, and
 * the orders whose test is an imaging study (1.2c). Those were raised as lab
 * orders before imaging went to Radiology; the record matches them to the
 * radiology orders the desk registered for the same study
 * (`matchImagingLabOrders`) and lists the rest, on no worklist, so nothing is
 * hidden; nothing is moved.
 */
export async function patientLabRows(patientId: number): Promise<{ lab: LabRow[]; imaging: LabRow[] }> {
  const rows = await rowsOf(patientId);
  return { lab: rows.filter((r) => !isImaging(r.order.testName)), imaging: rows.filter((r) => isImaging(r.order.testName)) };
}

async function rowsOf(patientId?: number): Promise<LabRow[]> {
  const [agg, names, found] = await Promise.all([
    resultAggregates(patientId),
    userNames(),
    baseSelect()
      .where(patientId ? eq(patient.id, patientId) : undefined)
      .orderBy(asc(labOrder.orderedAt), asc(labOrder.id)),
  ]);

  return found
    .map((r) => {
      const a = agg.get(r.order.id);
      return {
        ...r,
        stage: stageOf(r.sample, a),
        resultCount: a?.n ?? 0,
        abnormalCount: a?.abnormal ?? 0,
        flags: a?.flags ?? NO_FLAGS,
        enteredAt: a?.enteredAt ? new Date(a.enteredAt) : null,
        validatedAt: a?.validatedAt ? new Date(a.validatedAt) : null,
        collectedByName: r.sample?.collectedBy ? (names.get(r.sample.collectedBy) ?? null) : null,
        validatedByName: a?.validatedBy ? (names.get(a.validatedBy) ?? null) : null,
      };
    });
}

/**
 * Awaiting collection (Pending Samples, the dashboard's work queue): no sample
 * drawn yet. An order not yet started on a visit closed without a consultation
 * (Entered in Error, Left Without Being Seen) is left out: nobody is waiting
 * to be drawn. One already collected stays on its worklist, so no result is lost.
 */
export function awaitingCollection(r: Pick<LabRow, "stage" | "encounter">): boolean {
  return r.stage === "ordered" && !isClosedVisit(r.encounter.status);
}

/** Four hours on the bench is the point at which a sample is chased (Pending Samples, the dashboard). */
export const STALE_MINUTES = 240;

/**
 * How far back a critical value is still raised as an alert. The dashboard and
 * header alerts and the critical results list read the same window.
 */
export const CRITICAL_WINDOW_HOURS = 48;

export type CriticalOrder = {
  orderId: number;
  testName: string;
  patientId: number;
  patientName: string;
  uhid: string;
  /** The patient's age and sex, for the identity cell's "age / sex" (PatientCell, ageSex). */
  age: number;
  sex: string;
  /** When the newest of its critical values was written: entered, corrected or amended. */
  at: Date;
  /** Released by a pathologist (every analyte row carries the stamp). */
  released: boolean;
  /** A released result on the order was amended (GAP-008). */
  amended: boolean;
  /**
   * Its critical analytes, in entry order, exactly as they stand. `amended`:
   * this value was amended after release, and `original` is the value first
   * released (null: none was reported), shown beside it (`amendedValueText`).
   */
  values: {
    resultId: number;
    analyte: string;
    value: string;
    unit: string | null;
    amended: boolean;
    original: string | null;
  }[];
};

/**
 * When the value in force on a result row was written: its entry, or its
 * latest correction or amendment (GAP-008). A value corrected or amended to a
 * critical one is a new critical value from that moment.
 */
const valueWrittenAt = sql<Date>`greatest(${labResult.enteredAt}, (select max(${labResultRevision.revisedAt}) from ${labResultRevision} where ${labResultRevision.labResultId} = ${labResult.id}))`.mapWith(
  labResult.enteredAt
);

/**
 * Every lab order with at least one critical value written since `since`
 * (entered, or corrected or amended to the value in force): one entry per
 * order listing all of its critical analytes, newest first. The flag is the
 * stored one, recomputed whenever a value is corrected or amended, so a value
 * amended out of the critical range leaves this list. Nothing is capped here;
 * a caller that shows fewer must say how many it left out. `consultantId`
 * narrows it, in SQL, to the orders on that consultant's visits.
 */
export async function criticalOrders(
  since: Date,
  { consultantId }: { consultantId?: number | null } = {}
): Promise<CriticalOrder[]> {
  const rows = await db
      .select({
        resultId: labResult.id,
        analyte: labResult.analyte,
        value: labResult.value,
        unit: labResult.unit,
        at: valueWrittenAt,
        validatedAt: labResult.validatedAt,
        orderId: labOrder.id,
        testName: labOrder.testName,
        amendedAt: labOrder.amendedAt,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
      })
      .from(labResult)
      .innerJoin(labOrder, eq(labOrder.id, labResult.labOrderId))
      .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(
        and(
          eq(labResult.flag, "critical"),
          gte(valueWrittenAt, since),
          // The doctor's dashboard: one consultant's visits only (the visit's consultant, as the bell's corrections).
          consultantId ? eq(encounter.consultantId, consultantId) : undefined
        )
      )
      .orderBy(asc(labResult.id));

  const byOrder = new Map<number, CriticalOrder>();
  for (const r of rows) {
    const at = new Date(r.at);
    let order = byOrder.get(r.orderId);
    if (!order) {
      order = {
        orderId: r.orderId,
        testName: r.testName,
        patientId: r.patientId,
        patientName: r.patientName,
        uhid: r.uhid,
        age: r.age,
        sex: r.sex,
        at,
        released: !!r.validatedAt,
        amended: !!r.amendedAt,
        values: [],
      };
      byOrder.set(r.orderId, order);
    }
    order.values.push({ resultId: r.resultId, analyte: r.analyte, value: r.value, unit: r.unit, amended: false, original: null });
    if (at.getTime() > order.at.getTime()) order.at = at;
  }

  // An amended value is shown with the value first released.
  const amended = [...byOrder.values()].filter((o) => o.amended).map((o) => o.orderId);
  if (amended.length > 0) {
    const amendments = await amendmentsFor(amended);
    for (const id of amended) {
      const firstReleased = new Map((amendments.get(id) ?? []).map((a) => [a.resultId, a.original]));
      for (const v of byOrder.get(id)!.values) {
        if (!firstReleased.has(v.resultId)) continue;
        v.amended = true;
        v.original = firstReleased.get(v.resultId) ?? null;
      }
    }
  }
  return [...byOrder.values()].sort((a, b) => b.at.getTime() - a.at.getTime() || b.orderId - a.orderId);
}

/** "Potassium 6.9 mmol/L": one critical value as the alerts and the list print it. */
export function criticalValueText(v: CriticalOrder["values"][number]): string {
  return `${v.analyte} ${v.value}${v.unit ? ` ${v.unit}` : ""}`;
}

/**
 * How many imaging studies are waiting to be performed at Radiology. A
 * consultant's imaging order is a `radiology_order` and never reaches the
 * laboratory tables, so this counts the radiology worklist, not lab orders
 * (its To Perform list: not on a visit closed without a consultation).
 */
export async function imagingAwaitingCount(): Promise<number> {
  const [row] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(radiologyOrder)
      .innerJoin(encounter, eq(encounter.id, radiologyOrder.encounterId))
      .where(and(eq(radiologyOrder.status, "ordered"), notInArray(encounter.status, CLOSED_VISIT_STATUSES)));
  return row?.n ?? 0;
}

/** One change to one lab value, with the name of the login that made it. */
export type LabRevision = LabResultRevision & { revisedByName: string | null };

export type LabContext = LabRow & {
  results: LabResult[];
  validatedById: number | null;
  /**
   * The logins that entered the results (`entered_by` of the first entry's
   * rows, `enteredByIds`), by name; empty when none is recorded (D-03 A).
   */
  enteredByNames: string[];
  /** Every correction and amendment on the order, oldest first (GAP-008). */
  revisions: LabRevision[];
  /** Who made the latest amendment (the order's amended marker), when amended. */
  amendedByName: string | null;
};

/**
 * Everything one order's screens and its printed report need. `consultant` is
 * the referring consultant: the one treating the patient when the test was
 * ordered (`consultantAsOf`), so a later change of treating consultant on the
 * stay never re-attributes a report already issued.
 */
export async function labContext(labOrderId: number): Promise<LabContext | null> {
  const [found] = await baseSelect().where(eq(labOrder.id, labOrderId)).limit(1);
  if (!found) return null;
  const row = { ...found, consultant: await consultantAsOf(found.encounter, found.order.orderedAt, found.consultant) };

  // Revisions first: a correction between the two reads leaves the release basis one short, so the release is refused.
  const revisions = await db
      .select()
      .from(labResultRevision)
      .where(eq(labResultRevision.labOrderId, labOrderId))
      .orderBy(asc(labResultRevision.revisedAt), asc(labResultRevision.id));
  const results = await db
      .select()
      .from(labResult)
      .where(eq(labResult.labOrderId, labOrderId))
      .orderBy(asc(labResult.id));

  const names = await userNames();
  const validated = results.find((r) => r.validatedAt);

  return {
    ...row,
    results,
    stage: stageOf(row.sample, {
      n: results.length,
      validated: validated ? 1 : 0,
    }),
    resultCount: results.length,
    abnormalCount: results.filter((r) => r.flag !== "normal").length,
    flags: countFlags(row.order.testName, results),
    enteredAt: results[0]?.enteredAt ?? null,
    validatedAt: validated?.validatedAt ?? null,
    collectedByName: row.sample?.collectedBy
      ? (names.get(row.sample.collectedBy) ?? null)
      : null,
    validatedByName: validated?.validatedBy ? (names.get(validated.validatedBy) ?? null) : null,
    validatedById: validated?.validatedBy ?? null,
    enteredByNames: enteredByIds(results).flatMap((id) => names.get(id) ?? []),
    revisions: revisions.map((r) => ({ ...r, revisedByName: names.get(r.revisedBy) ?? null })),
    amendedByName: row.order.amendedBy ? (names.get(row.order.amendedBy) ?? null) : null,
  };
}

/** One amended analyte as the doctor's views and the alerts show it. */
export type AmendedValue = {
  resultId: number;
  analyte: string;
  /** The value in force. */
  value: string;
  unit: string | null;
  flag: Flag;
  /** The value first released; null when none was reported. */
  original: string | null;
};

/**
 * The amended analytes of each of these orders (GAP-008): every analyte row
 * changed after release, with the value in force and the value first released.
 * Orders never amended are absent. A correction before release is not an
 * amendment and is not listed: nobody outside the laboratory saw that value.
 */
export async function amendmentsFor(orderIds: number[]): Promise<Map<number, AmendedValue[]>> {
  const out = new Map<number, AmendedValue[]>();
  if (orderIds.length === 0) return out;
  const revisions = await db
      .select({
        id: labResultRevision.id,
        labResultId: labResultRevision.labResultId,
        stage: labResultRevision.stage,
        oldValue: labResultRevision.oldValue,
        newValue: labResultRevision.newValue,
        revisedAt: labResultRevision.revisedAt,
      })
      .from(labResultRevision)
      .where(and(inArray(labResultRevision.labOrderId, orderIds), eq(labResultRevision.stage, AFTER_RELEASE)));
  if (revisions.length === 0) return out;

  const history = historyByResult(revisions);
  const rows = await db
      .select()
      .from(labResult)
      .where(inArray(labResult.id, [...history.keys()]))
      .orderBy(asc(labResult.id));
  for (const r of rows) {
    const h = history.get(r.id);
    if (!h?.amended) continue;
    out.set(r.labOrderId, [
      ...(out.get(r.labOrderId) ?? []),
      { resultId: r.id, analyte: r.analyte, value: r.value, unit: r.unit, flag: r.flag, original: h.original },
    ]);
  }
  return out;
}

/** "Haemoglobin 9.8 g/dL (originally 6.2)": one amended value, as lists and alerts print it. */
export function amendedValueText(v: Pick<AmendedValue, "analyte" | "value" | "unit" | "original">): string {
  const unit = v.unit ? ` ${v.unit}` : "";
  return `${v.analyte} ${v.value}${unit} (originally ${v.original ?? "not reported"})`;
}

/** A lab order amended after release, for the doctor's alerts. */
export type AmendedOrder = {
  orderId: number;
  testName: string;
  patientId: number;
  patientName: string;
  uhid: string;
  /** The consultant of the visit the test was ordered on: the doctor alerted. */
  consultantId: number;
  /** The latest amendment. */
  at: Date;
  values: AmendedValue[];
};

/** Every lab order amended since `since`, the latest amendment first. */
export async function amendedOrders(since: Date): Promise<AmendedOrder[]> {
  const orders = await db
      .select({
        orderId: labOrder.id,
        testName: labOrder.testName,
        amendedAt: labOrder.amendedAt,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        consultantId: encounter.consultantId,
      })
      .from(labOrder)
      .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(gte(labOrder.amendedAt, since))
      .orderBy(desc(labOrder.amendedAt), desc(labOrder.id));
  if (orders.length === 0) return [];
  const values = await amendmentsFor(orders.map((o) => o.orderId));
  return orders.map(({ amendedAt, ...o }) => ({ ...o, at: amendedAt ?? since, values: values.get(o.orderId) ?? [] }));
}

/**
 * Who signs. The cosmetic logins carry a name; a login that is also a
 * consultant carries a qualification and a registration number, which is what
 * a printed signature block wants. Returns whichever of the two exists, so the
 * report never invents credentials nobody in the database has.
 */
export async function signatory(
  userId: number | null | undefined
): Promise<{ name: string; consultant: Consultant | null } | null> {
  if (!userId) return null;
  const [u] = await db.select().from(appUser).where(eq(appUser.id, userId)).limit(1);
  if (!u) return null;

  let c: Consultant | null = null;
  if (u.consultantId) {
    const [row] = await db
          .select()
          .from(consultant)
          .where(eq(consultant.id, u.consultantId))
          .limit(1);
    c = row ?? null;
  }
  return { name: u.name, consultant: c };
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The next tube sticker serial, which is also the id the new `lab_sample` row
 * is inserted with, so a sample's id and its stored sticker number agree.
 *
 * Drawn from the table's own id sequence: `nextval` hands every caller a
 * different number even when two collections run at the same instant, which a
 * count or a max never does. A number whose label is already on a tube (the
 * demo seed numbers its samples on another basis) is passed over; skipped
 * sequence values are harmless.
 */
export async function nextSampleSerial(tx: Tx, on: Date): Promise<number> {
  for (;;) {
    const { rows } = await tx.execute<{ n: number }>(
      sql`select nextval(pg_get_serial_sequence(${getTableName(labSample)}, 'id'))::int as n`
    );
    const n = Number(rows[0]?.n);
    if (!Number.isInteger(n)) throw new Error("lab_sample id sequence returned no value");
    const taken = await tx
        .select({ id: labSample.id })
        .from(labSample)
        .where(eq(labSample.sampleNo, sampleNo(n, on)))
        .limit(1);
    if (taken.length === 0) return n;
  }
}
