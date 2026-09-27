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

import { asc, desc, eq, ne, sql } from "drizzle-orm";
import {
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
import { DRUG_FORMS, INDENT_STATUS } from "@/lib/constants";
import { STATUS_BILLED, type BillCategory } from "@/lib/billing";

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

/**
 * A batch inside this window is flagged amber. Ninety days is the usual
 * near-expiry review period in a hospital store: long enough to consume the
 * stock or move it, short enough that the flag still means something.
 */
export const EXPIRY_WARNING_DAYS = 90;

const DAY_MS = 86_400_000;

/* ────────────────────────────────────────────────────────────────────────────
 * Units
 * ──────────────────────────────────────────────────────────────────────────── */

type DrugForm = (typeof DRUG_FORMS)[number];

/** What one unit of a form is actually called at the counter. */
const UNIT_NOUN: Record<DrugForm, string> = {
  Tablet: "tablets",
  Capsule: "capsules",
  Syrup: "bottles",
  Injection: "vials",
  "IV Fluid": "bottles",
  Ointment: "tubes",
  Drops: "bottles",
  Sachet: "sachets",
};

export function unitNoun(form: string, qty = 2): string {
  const plural = UNIT_NOUN[form as DrugForm] ?? "units";
  return qty === 1 ? plural.replace(/s$/, "") : plural;
}

/** "Tab. Amlodipine 5 mg" → the label a bill line and a ledger row both use. */
export function drugLabel(d: Pick<Drug, "name" | "strength">): string {
  const strength = d.strength?.trim();
  if (!strength) return d.name;
  return d.name.toLowerCase().includes(strength.toLowerCase()) ? d.name : `${d.name} ${strength}`;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Batch state
 * ──────────────────────────────────────────────────────────────────────────── */

export type BatchState = "ok" | "expiring" | "expired";

export type StockBatch = {
  id: number;
  drugId: number;
  batchNo: string;
  expiryAt: Date;
  qtyOnHand: number;
  state: BatchState;
  /** Negative once the batch is past its expiry. */
  daysToExpiry: number;
};

export function daysBetween(from: Date, to: Date): number {
  return Math.floor((to.getTime() - from.getTime()) / DAY_MS);
}

export function batchState(expiryAt: Date, now: Date): BatchState {
  const days = daysBetween(now, expiryAt);
  if (days < 0) return "expired";
  return days <= EXPIRY_WARNING_DAYS ? "expiring" : "ok";
}

function toStockBatch(row: typeof drugBatch.$inferSelect, now: Date): StockBatch {
  return {
    id: row.id,
    drugId: row.drugId,
    batchNo: row.batchNo,
    expiryAt: row.expiryAt,
    qtyOnHand: row.qtyOnHand,
    state: batchState(row.expiryAt, now),
    daysToExpiry: daysBetween(now, row.expiryAt),
  };
}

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
 * First-expiry-first-out
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * The batch a pharmacist should reach for: nearest expiry among the batches
 * that are still in date and still hold something. Expired stock is never a
 * candidate — it is not stock, it is waste awaiting destruction.
 *
 * One issue comes out of one batch. Where the nearest-expiry batch cannot cover
 * the whole line, the suggestion is what that batch actually holds; the rest
 * stays outstanding and the next issue takes the next batch. That is how a
 * counter works, and it keeps "you cannot take more out of a box than is in it"
 * as a rule with no exceptions.
 */
export function pickBatch(batches: StockBatch[], want: number): { batch: StockBatch; qty: number } | null {
  const candidates = batches
    .filter((b) => b.state !== "expired" && b.qtyOnHand > 0)
    .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id);
  const batch = candidates[0];
  if (!batch) return null;
  return { batch, qty: Math.max(1, Math.min(want, batch.qtyOnHand)) };
}

/** Everything offerable in a batch picker: in-date first, then expired, so the
 *  suggested batch is the default and the refusable ones sit visibly below. */
export function pickerBatches(batches: StockBatch[]): StockBatch[] {
  const withStock = batches.filter((b) => b.qtyOnHand > 0);
  return [
    ...withStock
      .filter((b) => b.state !== "expired")
      .sort((a, b) => a.expiryAt.getTime() - b.expiryAt.getTime() || a.id - b.id),
    ...withStock
      .filter((b) => b.state === "expired")
      .sort((a, b) => b.expiryAt.getTime() - a.expiryAt.getTime() || a.id - b.id),
  ];
}

/* ────────────────────────────────────────────────────────────────────────────
 * Prescription → drug master
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * A prescription carries the drug as free text, because that is what a doctor
 * writes. Pharmacy has to land it on a stock item, so the two names are matched
 * on their content words with the dosage form taken into account — "Inj.
 * Pantoprazole 40 mg" and "Tab. Pantoprazole 40 mg" are two different shelves
 * and must never collapse onto each other.
 */
const FORM_FAMILY: Record<string, string> = {
  tab: "tablet",
  tabs: "tablet",
  tablet: "tablet",
  tablets: "tablet",
  cap: "capsule",
  caps: "capsule",
  capsule: "capsule",
  inj: "injection",
  injection: "injection",
  amp: "injection",
  ampoule: "injection",
  vial: "injection",
  syp: "syrup",
  syr: "syrup",
  syrup: "syrup",
  susp: "syrup",
  suspension: "syrup",
  oint: "ointment",
  ointment: "ointment",
  cream: "ointment",
  drop: "drops",
  drops: "drops",
  sachet: "sachet",
  sachets: "sachet",
  iv: "iv fluid",
  fluid: "iv fluid",
  fluids: "iv fluid",
};

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9%.+/]+/g, " ")
    .replace(/\.(?=\s|$)/g, " ")
    .split(/\s+/)
    .filter((t) => /[a-z0-9]/.test(t));
}

function formOf(text: string): string | null {
  for (const t of tokens(text)) {
    const f = FORM_FAMILY[t];
    if (f) return f;
  }
  return null;
}

/** Content words — the molecule and its strength, with the form words dropped. */
function contentTokens(text: string): string[] {
  return tokens(text).filter((t) => !FORM_FAMILY[t] && t !== "mg" && t !== "ml" && t !== "g");
}

/**
 * How much of the shorter name the two share. Measured against the shorter side
 * on purpose: a master row carrying a fuller strength than the doctor wrote
 * ("Iron + Folic Acid 100 mg + 500 mcg" against "Tab. Iron + Folic Acid") is the
 * same shelf, and should not be penalised for being more precise.
 *
 * `need` is what keeps that from matching anything at all: where both sides
 * carry more than one content word, one word in common is a coincidence — two
 * are a drug. It is what keeps "Amlodipine 5 mg" off "Amlodipine 10 mg".
 */
function overlap(a: string[], b: string[]): { score: number; hits: number; need: number } {
  const setB = new Set(b);
  const hits = a.filter((t) => setB.has(t)).length;
  const floor = Math.min(a.length, b.length);
  return {
    score: floor === 0 ? 0 : hits / floor,
    hits,
    need: Math.min(2, a.length, b.length),
  };
}

/**
 * Best stock item for a prescribed name, or null if the hospital does not
 * stock it. Exact name wins outright; otherwise the form must agree (where both
 * sides declare one) and the content words must coincide.
 */
export function matchDrug(prescribedName: string, drugs: Drug[]): Drug | null {
  const wanted = prescribedName.trim().toLowerCase();
  const exact = drugs.find((d) => d.name.trim().toLowerCase() === wanted);
  if (exact) return exact;

  const rxForm = formOf(prescribedName);
  const rxTokens = contentTokens(prescribedName);

  let best: Drug | null = null;
  let bestScore = 0;
  let bestHits = 0;

  for (const d of drugs) {
    const dForm = formOf(d.form) ?? formOf(d.name);
    if (rxForm && dForm && rxForm !== dForm) continue;
    const { score, hits, need } = overlap(rxTokens, contentTokens(`${d.name} ${d.strength ?? ""}`));
    if (hits < need || score < 0.6) continue;
    if (score > bestScore || (score === bestScore && hits > bestHits)) {
      bestScore = score;
      bestHits = hits;
      best = d;
    }
  }

  return best;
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
  /** Outstanding lines whose drug has nothing issuable on the shelf. */
  blockedLines: number;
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
      .where(ne(encounter.status, EXCLUDED_ENCOUNTER_STATUS))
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

  const drugs = await db.select().from(drug);
  const stock = new Map((await loadStock(now)).map((s) => [s.drug.id, s]));
  const already = await dispensedByPrescription();

  const byEncounter = new Map<number, WorklistRow>();

  for (const r of rows) {
    const dispensed = Math.min(already.get(r.rx.id) ?? 0, r.rx.quantity);
    const outstanding = Math.max(0, r.rx.quantity - dispensed);
    const matched = matchDrug(r.rx.drugName, drugs);
    const shelf = matched ? stock.get(matched.id) : undefined;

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
      };
      byEncounter.set(r.encounterId, row);
    }

    row.lines += 1;
    row.qtyPrescribed += r.rx.quantity;
    row.qtyDispensed += dispensed;
    row.qtyOutstanding += outstanding;

    if (outstanding > 0) {
      row.linesOutstanding += 1;
      if (matched) row.valueOutstanding += outstanding * matched.unitRate;
      if (!shelf || shelf.onHand === 0) row.blockedLines += 1;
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
  drug: Drug | null;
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
  const drugs = await db.select().from(drug);
  const stock = new Map((await loadStock(now)).map((s) => [s.drug.id, s]));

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
    const matched = matchDrug(rx.drugName, drugs);
    const shelf = matched ? stock.get(matched.id) ?? null : null;
    return {
      rx,
      drug: matched,
      stock: shelf,
      dispensed,
      outstanding,
      issues: mine,
      suggested: shelf && outstanding > 0 ? pickBatch(shelf.batches, outstanding) : null,
      batches: shelf ? pickerBatches(shelf.batches) : [],
    };
  });

  return {
    lines,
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
