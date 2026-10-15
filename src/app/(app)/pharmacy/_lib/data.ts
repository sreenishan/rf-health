/**
 * Pharmacy and stores — derivation layer.
 *
 * Pure reads and pure maths, no JSX and no mutations. The three pharmacy
 * screens and the server actions in `@/app/actions/pharmacy` both read from
 * here, so what a screen offers to issue and what the action actually issues
 * can never disagree — including which batch gets picked.
 *
 * STOCK: `drug_batch.qty_on_hand` is the only truth about what is on the shelf.
 * Nothing here caches it, and nothing here writes it — the decrement happens in
 * the action, inside the same transaction as the `dispense` row it belongs to.
 *
 * MONEY: whole rupees, as everywhere else. A dispensed unit is charged at
 * `drug.unit_rate` read on the server; a rate never arrives from the browser.
 */

import { and, asc, desc, eq, inArray, ne, notInArray, sql } from "drizzle-orm";
import {
  appUser,
  consultant,
  db,
  dispense,
  drug,
  drugBatch,
  encounter,
  patient,
  prescription,
  ward,
  wardIndent,
  type Drug,
  type Prescription,
  type Ward,
} from "@/lib/db";
import { INDENT_STATUS } from "@/lib/constants";
import { STATUS_BILLED, type BillCategory } from "@/lib/billing";
import { drugLabel, exactStockMatch } from "@/lib/drug-identity";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { pickBatch, pickerBatches, toStockBatch, type StockBatch } from "./batches";

/* ── Handles into frozen vocabulary ──────────────────────────────────────────
 * Annotated against the shared types so a rename in @/lib/constants or
 * @/lib/billing breaks the build here rather than silently mis-filing a charge
 * or emptying the indent board. */

/** Every dispensed medicine is billed under this category. */
export const PHARMACY: BillCategory = "Pharmacy";

export type IndentStatus = keyof typeof INDENT_STATUS;
export const INDENT_REQUESTED: IndentStatus = "requested";
export const INDENT_ISSUED: IndentStatus = "issued";

/** A bill already raised is final, so pharmacy never adds a line to it. */
export const EXCLUDED_ENCOUNTER_STATUS = STATUS_BILLED;

/* ────────────────────────────────────────────────────────────────────────────
 * Units, labels and batch state
 *
 * Pure helpers live in @/lib/drug-identity (units, labels) and ./batches
 * (expiry state, first-expiry-first-out), so a client component and a pure spec
 * can use them; re-exported here for the screens and actions.
 * ──────────────────────────────────────────────────────────────────────────── */

export { drugLabel, unitNoun } from "@/lib/drug-identity";
export {
  EXPIRY_WARNING_DAYS,
  batchState,
  checkReceiptExpiry,
  daysBetween,
  earliestReceivableExpiry,
  pickBatch,
  pickerBatches,
  type BatchState,
  type StockBatch,
} from "./batches";

/* ────────────────────────────────────────────────────────────────────────────
 * Stock on hand
 * ──────────────────────────────────────────────────────────────────────────── */

export type StockDrug = {
  drug: Drug;
  /** Every batch ever received, nearest expiry first — the issuing order. */
  batches: StockBatch[];
  /** Issuable stock: everything not past its expiry date. */
  onHand: number;
  /** Sitting in batches inside the 90-day window. Part of `onHand`. */
  expiringQty: number;
  /** Past expiry. Deliberately NOT part of `onHand` — it can never be issued. */
  expiredQty: number;
  belowReorder: boolean;
  outOfStock: boolean;
  /** Issuable stock valued at the drug's own unit rate, in whole rupees. */
  value: number;
  nearestExpiry: Date | null;
};

/** The whole drug master with its batches, alphabetically. */
export async function loadStock(now: Date = new Date()): Promise<StockDrug[]> {
  const drugs = await db.select().from(drug).orderBy(asc(drug.name));
  const batches = (await db
      .select()
      .from(drugBatch)
      .orderBy(asc(drugBatch.expiryAt), asc(drugBatch.id)))
    .map((b) => toStockBatch(b, now));

  const byDrug = new Map<number, StockBatch[]>();
  for (const b of batches) {
    const bucket = byDrug.get(b.drugId);
    if (bucket) bucket.push(b);
    else byDrug.set(b.drugId, [b]);
  }

  return drugs.map((d) => summariseDrug(d, byDrug.get(d.id) ?? []));
}

function summariseDrug(d: Drug, batches: StockBatch[]): StockDrug {
  let onHand = 0;
  let expiringQty = 0;
  let expiredQty = 0;
  let nearestExpiry: Date | null = null;

  for (const b of batches) {
    if (b.state === "expired") {
      expiredQty += b.qtyOnHand;
      continue;
    }
    onHand += b.qtyOnHand;
    if (b.state === "expiring") expiringQty += b.qtyOnHand;
    if (b.qtyOnHand > 0 && (!nearestExpiry || b.expiryAt < nearestExpiry)) nearestExpiry = b.expiryAt;
  }

  return {
    drug: d,
    batches,
    onHand,
    expiringQty,
    expiredQty,
    belowReorder: onHand < d.reorderLevel,
    outOfStock: onHand === 0,
    value: onHand * d.unitRate,
    nearestExpiry,
  };
}

/** One drug's shelf position — used by the dispensing and indent screens. */
export async function getDrugStock(drugId: number, now: Date = new Date()): Promise<StockDrug | null> {
  const [d] = await db.select().from(drug).where(eq(drug.id, drugId)).limit(1);
  if (!d) return null;
  const batches = (await db
      .select()
      .from(drugBatch)
      .where(eq(drugBatch.drugId, drugId))
      .orderBy(asc(drugBatch.expiryAt), asc(drugBatch.id)))
    .map((b) => toStockBatch(b, now));
  return summariseDrug(d, batches);
}

export type StockTotals = {
  drugs: number;
  units: number;
  value: number;
  belowReorder: number;
  expiringBatches: number;
  expiredBatches: number;
  outOfStock: number;
};

export function stockTotals(rows: StockDrug[]): StockTotals {
  return {
    drugs: rows.length,
    units: rows.reduce((n, r) => n + r.onHand, 0),
    value: rows.reduce((n, r) => n + r.value, 0),
    belowReorder: rows.filter((r) => r.belowReorder).length,
    expiringBatches: rows.reduce(
      (n, r) => n + r.batches.filter((b) => b.state === "expiring" && b.qtyOnHand > 0).length,
      0
    ),
    expiredBatches: rows.reduce(
      (n, r) => n + r.batches.filter((b) => b.state === "expired" && b.qtyOnHand > 0).length,
      0
    ),
    outOfStock: rows.filter((r) => r.outOfStock).length,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Prescription → stock item
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The stock item a prescription line is issued from, and only ever one a
 * person chose: the prescriber's pick from the drug master (`drug_id`), else
 * the item a pharmacist explicitly chose for an older or free-text line
 * (`mapped_drug_id`). A line with neither cannot be issued. Nothing here
 * derives an item from the prescribed name: a near-match ("Iron + Folic Acid"
 * against "Folic Acid 5mg", a 3% saline against 0.9%) is never offered as the
 * line's drug. `dispenseLine` refuses a batch of any other drug.
 */
export function dispensingDrugId(rx: Pick<Prescription, "drugId" | "mappedDrugId">): number | null {
  return rx.drugId ?? rx.mappedDrugId ?? null;
}

/**
 * The refusal for a line prescribed from the drug master whose item no longer
 * reads as prescribed. `saveDrug` refuses such an edit to an item any line or
 * batch uses, so the app never produces this; it is the counter's backstop.
 */
export function identityChanged(prescribed: string, now: string): string {
  return `This line was prescribed as ${prescribed}, and its drug-master item now reads ${now}. Nothing was issued and nothing was charged. Ask the prescriber to prescribe it again from the drug list.`;
}

/** Where a line's stock item came from. */
export type LineSource = "prescribed" | "mapped" | "unmapped";

export function lineSource(rx: Pick<Prescription, "drugId" | "mappedDrugId">): LineSource {
  if (rx.drugId != null) return "prescribed";
  return rx.mappedDrugId != null ? "mapped" : "unmapped";
}

/* ────────────────────────────────────────────────────────────────────────────
 * The dispensing worklist
 * ──────────────────────────────────────────────────────────────────────────── */

export type WorklistRow = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  status: string;
  department: string;
  consultantName: string;
  /** Oldest prescription still carrying something to issue. */
  waitingSince: Date;
  lines: number;
  linesOutstanding: number;
  qtyPrescribed: number;
  qtyDispensed: number;
  qtyOutstanding: number;
  /** Outstanding units valued at their drug's unit rate. */
  valueOutstanding: number;
  /** Outstanding lines on a stock item that has nothing issuable on the shelf. */
  blockedLines: number;
  /** Outstanding lines with no stock item chosen yet (written before drug
   *  identity was recorded, or as a drug the pharmacy does not stock). */
  unmappedLines: number;
};

type RxJoin = {
  rx: Prescription;
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  type: string;
  status: string;
  department: string;
  consultantName: string;
};

async function openPrescriptions(): Promise<RxJoin[]> {
  return await db
      .select({
        rx: prescription,
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        type: encounter.type,
        status: encounter.status,
        department: encounter.department,
        consultantName: consultant.name,
      })
      .from(prescription)
      .innerJoin(encounter, eq(encounter.id, prescription.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      // A visit closed without a consultation is off the counter too: nothing is issued on it.
      .where(and(ne(encounter.status, EXCLUDED_ENCOUNTER_STATUS), notInArray(encounter.status, CLOSED_VISIT_STATUSES)))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id));
}

/** How much has already gone out against each prescription line. */
async function dispensedByPrescription(): Promise<Map<number, number>> {
  const rows = await db
      .select({
        prescriptionId: dispense.prescriptionId,
        qty: sql<number>`coalesce(sum(${dispense.qty}), 0)::int`,
      })
      .from(dispense)
      .groupBy(dispense.prescriptionId);
  const m = new Map<number, number>();
  for (const r of rows) if (r.prescriptionId != null) m.set(r.prescriptionId, Number(r.qty));
  return m;
}

/**
 * Encounters carrying prescriptions that are not yet fully dispensed, oldest
 * first — the order a counter works in. An encounter drops off this list the
 * moment its last line is issued; what went out stays visible in the issue log.
 */
export async function getDispensingWorklist(now: Date = new Date()): Promise<WorklistRow[]> {
  const rows = await openPrescriptions();
  if (rows.length === 0) return [];

  const stock = new Map((await loadStock(now)).map((s) => [s.drug.id, s]));
  const already = await dispensedByPrescription();

  const byEncounter = new Map<number, WorklistRow>();

  for (const r of rows) {
    const dispensed = Math.min(already.get(r.rx.id) ?? 0, r.rx.quantity);
    const outstanding = Math.max(0, r.rx.quantity - dispensed);
    const drugId = dispensingDrugId(r.rx);
    const shelf = drugId != null ? stock.get(drugId) : undefined;

    let row = byEncounter.get(r.encounterId);
    if (!row) {
      row = {
        encounterId: r.encounterId,
        patientId: r.patientId,
        patientName: r.patientName,
        uhid: r.uhid,
        type: r.type,
        status: r.status,
        department: r.department,
        consultantName: r.consultantName,
        waitingSince: r.rx.orderedAt,
        lines: 0,
        linesOutstanding: 0,
        qtyPrescribed: 0,
        qtyDispensed: 0,
        qtyOutstanding: 0,
        valueOutstanding: 0,
        blockedLines: 0,
        unmappedLines: 0,
      };
      byEncounter.set(r.encounterId, row);
    }

    row.lines += 1;
    row.qtyPrescribed += r.rx.quantity;
    row.qtyDispensed += dispensed;
    row.qtyOutstanding += outstanding;

    if (outstanding > 0) {
      row.linesOutstanding += 1;
      if (drugId == null) row.unmappedLines += 1;
      else {
        if (shelf) row.valueOutstanding += outstanding * shelf.drug.unitRate;
        if (!shelf || shelf.onHand === 0) row.blockedLines += 1;
      }
      if (r.rx.orderedAt < row.waitingSince) row.waitingSince = r.rx.orderedAt;
    }
  }

  return [...byEncounter.values()]
    .filter((r) => r.linesOutstanding > 0)
    .sort((a, b) => a.waitingSince.getTime() - b.waitingSince.getTime() || a.encounterId - b.encounterId);
}

/* ────────────────────────────────────────────────────────────────────────────
 * One encounter's dispensing sheet
 * ──────────────────────────────────────────────────────────────────────────── */

export type IssueRecord = {
  id: number;
  drugName: string;
  batchNo: string | null;
  expiryAt: Date | null;
  qty: number;
  rate: number;
  amount: number;
  dispensedAt: Date;
  dispensedBy: string | null;
  prescriptionId: number | null;
};

export type DispenseLine = {
  rx: Prescription;
  /** The stock item this line is issued from (see `dispensingDrugId`), or null until one is chosen. */
  drug: Drug | null;
  source: LineSource;
  /**
   * For a line prescribed from the drug master: the item's label now, when it
   * no longer reads as prescribed (see `identityChanged`). Nothing is issued.
   */
  masterChanged: string | null;
  /** Who chose the stock item for a mapped line, and when. */
  mappedBy: string | null;
  mappedAt: Date | null;
  /**
   * For a line with no stock item yet: the one drug-master item that is exactly
   * the prescribed drug (form, every ingredient, strength and modifier), shown
   * to the pharmacist and never chosen for them. Null when no item is.
   */
  exactCandidate: Drug | null;
  stock: StockDrug | null;
  dispensed: number;
  outstanding: number;
  issues: IssueRecord[];
  /** Nearest-expiry in-date batch, and how much of the line it can cover. */
  suggested: { batch: StockBatch; qty: number } | null;
  /** Everything the picker may offer, expired batches last. */
  batches: StockBatch[];
};

export type EncounterDispensing = {
  lines: DispenseLine[];
  /** The drug master, for choosing a line's stock item. */
  drugs: Drug[];
  issues: IssueRecord[];
  qtyPrescribed: number;
  qtyDispensed: number;
  qtyOutstanding: number;
  linesOutstanding: number;
  /** What has already been charged to the bill for medicines on this encounter. */
  issuedValue: number;
};

export async function getEncounterDispensing(
  encounterId: number,
  now: Date = new Date()
): Promise<EncounterDispensing> {
  const rxRows = await db
      .select()
      .from(prescription)
      .where(eq(prescription.encounterId, encounterId))
      .orderBy(asc(prescription.orderedAt), asc(prescription.id));

  const issues = await getEncounterIssues(encounterId);
  const stockRows = await loadStock(now);
  const drugs = stockRows.map((s) => s.drug);
  const stock = new Map(stockRows.map((s) => [s.drug.id, s]));
  const mapperIds = [...new Set(rxRows.map((r) => r.mappedBy).filter((id): id is number => id != null))];
  const mappers = new Map(
    mapperIds.length
      ? (await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, mapperIds))).map(
          (u) => [u.id, u.name]
        )
      : []
  );

  const issuedByRx = new Map<number, IssueRecord[]>();
  for (const i of issues) {
    if (i.prescriptionId == null) continue;
    const bucket = issuedByRx.get(i.prescriptionId);
    if (bucket) bucket.push(i);
    else issuedByRx.set(i.prescriptionId, [i]);
  }

  const lines: DispenseLine[] = rxRows.map((rx) => {
    const mine = issuedByRx.get(rx.id) ?? [];
    const dispensed = Math.min(
      mine.reduce((n, i) => n + i.qty, 0),
      rx.quantity
    );
    const outstanding = Math.max(0, rx.quantity - dispensed);
    const drugId = dispensingDrugId(rx);
    const shelf = drugId != null ? stock.get(drugId) ?? null : null;
    const source = lineSource(rx);
    const masterChanged =
      source === "prescribed" && shelf && drugLabel(shelf.drug) !== rx.drugName ? drugLabel(shelf.drug) : null;
    const issuable = shelf && outstanding > 0 && !masterChanged;
    return {
      rx,
      drug: shelf?.drug ?? null,
      source,
      masterChanged,
      mappedBy: rx.mappedBy != null ? mappers.get(rx.mappedBy) ?? null : null,
      mappedAt: rx.mappedAt,
      exactCandidate: source === "unmapped" ? exactStockMatch(rx.drugName, drugs) : null,
      stock: shelf,
      dispensed,
      outstanding,
      issues: mine,
      suggested: issuable ? pickBatch(shelf.batches, outstanding) : null,
      batches: issuable ? pickerBatches(shelf.batches) : [],
    };
  });

  return {
    lines,
    drugs,
    issues,
    qtyPrescribed: lines.reduce((n, l) => n + l.rx.quantity, 0),
    qtyDispensed: lines.reduce((n, l) => n + l.dispensed, 0),
    qtyOutstanding: lines.reduce((n, l) => n + l.outstanding, 0),
    linesOutstanding: lines.filter((l) => l.outstanding > 0).length,
    issuedValue: issues.reduce((n, i) => n + i.amount, 0),
  };
}

/** Everything issued against an encounter, newest first. */
export async function getEncounterIssues(encounterId: number): Promise<IssueRecord[]> {
  return (await db
      .select({
        id: dispense.id,
        drugName: drug.name,
        strength: drug.strength,
        batchNo: drugBatch.batchNo,
        expiryAt: drugBatch.expiryAt,
        qty: dispense.qty,
        rate: dispense.rate,
        amount: dispense.amount,
        dispensedAt: dispense.dispensedAt,
        prescriptionId: dispense.prescriptionId,
      })
      .from(dispense)
      .innerJoin(drug, eq(drug.id, dispense.drugId))
      .leftJoin(drugBatch, eq(drugBatch.id, dispense.batchId))
      .where(eq(dispense.encounterId, encounterId))
      .orderBy(desc(dispense.dispensedAt), desc(dispense.id)))
    .map((r) => ({
      id: r.id,
      drugName: drugLabel({ name: r.drugName, strength: r.strength }),
      batchNo: r.batchNo,
      expiryAt: r.expiryAt,
      qty: r.qty,
      rate: r.rate,
      amount: r.amount,
      dispensedAt: r.dispensedAt,
      dispensedBy: null,
      prescriptionId: r.prescriptionId,
    }));
}

export type RecentIssue = IssueRecord & {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
};

/** The issue log across the whole counter — what went out, to whom, from where. */
export async function getRecentIssues(limit = 10): Promise<RecentIssue[]> {
  return (await db
      .select({
        id: dispense.id,
        encounterId: dispense.encounterId,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        drugName: drug.name,
        strength: drug.strength,
        batchNo: drugBatch.batchNo,
        expiryAt: drugBatch.expiryAt,
        qty: dispense.qty,
        rate: dispense.rate,
        amount: dispense.amount,
        dispensedAt: dispense.dispensedAt,
        prescriptionId: dispense.prescriptionId,
      })
      .from(dispense)
      .innerJoin(encounter, eq(encounter.id, dispense.encounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(drug, eq(drug.id, dispense.drugId))
      .leftJoin(drugBatch, eq(drugBatch.id, dispense.batchId))
      .orderBy(desc(dispense.dispensedAt), desc(dispense.id))
      .limit(limit))
    .map((r) => ({
      id: r.id,
      encounterId: r.encounterId,
      patientId: r.patientId,
      patientName: r.patientName,
      uhid: r.uhid,
      drugName: drugLabel({ name: r.drugName, strength: r.strength }),
      batchNo: r.batchNo,
      expiryAt: r.expiryAt,
      qty: r.qty,
      rate: r.rate,
      amount: r.amount,
      dispensedAt: r.dispensedAt,
      dispensedBy: null,
      prescriptionId: r.prescriptionId,
    }));
}

/* ────────────────────────────────────────────────────────────────────────────
 * Ward indents
 * ──────────────────────────────────────────────────────────────────────────── */

export type IndentRow = {
  id: number;
  ward: Ward;
  drug: Drug;
  qtyRequested: number;
  qtyIssued: number | null;
  status: string;
  requestedAt: Date;
  issuedAt: Date | null;
  stock: StockDrug | null;
  /** Nearest-expiry in-date batch and what it can cover, for open indents. */
  suggested: { batch: StockBatch; qty: number } | null;
};

export async function getIndents(now: Date = new Date()): Promise<IndentRow[]> {
  const rows = await db
      .select({ indent: wardIndent, ward, drug })
      .from(wardIndent)
      .innerJoin(ward, eq(ward.id, wardIndent.wardId))
      .innerJoin(drug, eq(drug.id, wardIndent.drugId))
      .orderBy(desc(wardIndent.requestedAt), desc(wardIndent.id));

  const stock = new Map((await loadStock(now)).map((s) => [s.drug.id, s]));

  return rows.map((r) => {
    const shelf = stock.get(r.drug.id) ?? null;
    return {
      id: r.indent.id,
      ward: r.ward,
      drug: r.drug,
      qtyRequested: r.indent.qtyRequested,
      qtyIssued: r.indent.qtyIssued,
      status: r.indent.status,
      requestedAt: r.indent.requestedAt,
      issuedAt: r.indent.issuedAt,
      stock: shelf,
      suggested:
        r.indent.status === INDENT_REQUESTED && shelf
          ? pickBatch(shelf.batches, r.indent.qtyRequested)
          : null,
    };
  });
}

export async function listWards(): Promise<Ward[]> {
  return await db.select().from(ward).orderBy(asc(ward.id));
}

export async function listDrugs(): Promise<Drug[]> {
  return await db.select().from(drug).orderBy(asc(drug.name));
}

/* ────────────────────────────────────────────────────────────────────────────
 * Refusals
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The two things pharmacy refuses to do, plus the two races behind them. These
 * codes travel back to the screen on the query string and are rendered into a
 * sentence there — nothing is thrown, because a refusal is a normal outcome of
 * a busy counter, not an error.
 */
export type RefusalCode = "stock" | "expired" | "nostock" | "gone";

export const REFUSAL_TITLE: Record<RefusalCode, string> = {
  stock: "Not enough in that batch",
  expired: "That batch has expired",
  nostock: "Nothing issuable on the shelf",
  gone: "That batch moved while you were looking at it",
};
