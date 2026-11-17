/**
 * Insurance derivation layer — pre-authorisation (§5.12) and claims (§5.13).
 *
 * Pure reads. No JSX, no mutations. The worklists, the two record screens and
 * the server actions all draw their numbers from here, so what the desk sees on
 * a list is the same number it sees on the record and the same number the
 * action writes.
 *
 * MONEY: nothing in this file splits a bill. The payer's share of a bill comes
 * from @/lib/billing, which sums the `payer_share` already posted on each
 * `bill_line` — the insurance desk claims what the billing desk actually
 * posted, never a share it worked out for itself.
 */

import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import {
  db,
  admission,
  claim,
  clinicalNote,
  consultant,
  encounter,
  encounterPayer,
  patient,
  payer,
  preauth,
  type Claim,
  type Preauth,
} from "@/lib/db";
import { billNos, getBillTotals, getUnbilledItemsByEncounter } from "@/lib/billing";
import { type EncounterStatus } from "@/lib/constants";
import { formatClaimNo, formatPreauthNo } from "@/lib/numbering";
import { DISCHARGE_TEMPLATE_KEY } from "@/lib/templates";
import { signedSummariesFor } from "@/lib/discharge-data";
import { bedDays } from "@/lib/money";

/* ── Status handles ──────────────────────────────────────────────────────────
 * Annotated against EncounterStatus so a rename in @/lib/constants breaks the
 * build here rather than silently emptying an insurance worklist. */
const STATUS_ADMITTED: EncounterStatus = "admitted";
const STATUS_BILLED: EncounterStatus = "billed";

export type PreauthStatus = "requested" | "approved" | "partially_approved" | "rejected";
export type ClaimStatus = "submitted" | "queried" | "settled" | "rejected";

/* ────────────────────────────────────────────────────────────────────────────
 * Document numbering
 * Both series mirror `billNo` in @/lib/billing, so a pre-auth, a claim and the
 * bill they belong to read as one run of documents on the same encounter.
 * The year is the IST year of the row's own date (requested_at, submitted_at):
 * the number is written onto the row when it is created and never recomputed.
 * Before the row exists, a screen previews it for "now", the moment it would
 * be raised.
 * ──────────────────────────────────────────────────────────────────────────── */

/** RFH/PA/2026/00012 — the pre-authorisation request number, raised at `requestedAt`. */
export function preauthNo(encounterId: number, requestedAt: Date): string {
  return formatPreauthNo(encounterId, requestedAt);
}

/** RFH/CL/2026/00038 — the claim number, submitted at `submittedAt`. */
export function claimNo(encounterId: number, submittedAt: Date): string {
  return formatClaimNo(encounterId, submittedAt);
}

/* ────────────────────────────────────────────────────────────────────────────
 * What the stay has cost so far
 * ──────────────────────────────────────────────────────────────────────────── */

export type RunningBill = {
  /** Gross of every line the billing desk has already posted. */
  posted: number;
  /** Chargeable but not yet posted — accrued bed-days, labs, the consultation. */
  accrued: number;
  accruedCount: number;
  /** posted + accrued. What the stay has actually cost the hospital so far. */
  total: number;
  /** Payer and patient shares of the posted lines. */
  payerShare: number;
  patientShare: number;
};

/**
 * The bill so far on a running admission.
 *
 * A live stay is only part-posted: bed-days accrue daily and the billing desk
 * posts them in a batch at discharge. Comparing a sanction against the posted
 * lines alone would therefore read ₹0 on day six of a stay that has already
 * cost the hospital sixty thousand rupees. Both halves come from
 * @/lib/billing — posted lines from the bill summary, the rest from the same
 * unbilled diff the billing desk works from.
 */
export async function getRunningBill(encounterId: number): Promise<RunningBill> {
  return (await getRunningBills([encounterId])).get(encounterId)!;
}

/**
 * `getRunningBill` for a whole worklist: the posted totals and the unbilled
 * diff are each read once for every encounter (grouped queries in
 * @/lib/billing) rather than with several queries per row. Every requested
 * encounter is in the map.
 */
export async function getRunningBills(encounterIds: number[]): Promise<Map<number, RunningBill>> {
  const [totals, unbilled] = await Promise.all([
    getBillTotals(encounterIds),
    getUnbilledItemsByEncounter(encounterIds),
  ]);
  const out = new Map<number, RunningBill>();
  for (const id of new Set(encounterIds)) {
    const posted = totals.get(id)!;
    const items = unbilled.get(id) ?? [];
    const accrued = items.reduce((n, i) => n + i.amount, 0);
    out.set(id, {
      posted: posted.gross,
      accrued,
      accruedCount: items.length,
      total: posted.gross + accrued,
      payerShare: posted.payerTotal,
      patientShare: posted.patientTotal,
    });
  }
  return out;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Sanction against bill — the one comparison this module exists for
 * ──────────────────────────────────────────────────────────────────────────── */

export type Coverage = {
  /** What the payer sanctioned. Null until a decision is recorded. */
  approved: number | null;
  /** The bill so far, against which the sanction is read. */
  billed: number;
  /** Sanction still unspent. */
  headroom: number;
  /** Bill beyond the sanction — the hospital's exposure. */
  excess: number;
  /** Share of the sanction consumed, as a percentage. */
  utilisation: number | null;
  over: boolean;
};

export function coverage(approved: number | null, billed: number): Coverage {
  if (approved === null) {
    return { approved: null, billed, headroom: 0, excess: 0, utilisation: null, over: false };
  }
  return {
    approved,
    billed,
    headroom: Math.max(0, approved - billed),
    excess: Math.max(0, billed - approved),
    utilisation: approved > 0 ? Math.round((billed / approved) * 100) : null,
    over: billed > approved,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Claim recovery position
 * ──────────────────────────────────────────────────────────────────────────── */

export type Recovery = {
  claimed: number;
  settled: number;
  disallowed: number;
  /** Claimed less settled less disallowed — still to be chased from the payer. */
  outstanding: number;
};

export function recovery(c: Claim | null): Recovery {
  if (!c) return { claimed: 0, settled: 0, disallowed: 0, outstanding: 0 };
  const settled = c.settledAmount ?? 0;
  const disallowed = c.disallowedAmount ?? 0;
  return {
    claimed: c.claimedAmount,
    settled,
    disallowed,
    outstanding: Math.max(0, c.claimedAmount - settled - disallowed),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Existing documents
 * ──────────────────────────────────────────────────────────────────────────── */

/** One pre-auth per encounter — the newest wins if a demo ever produced two. */
export async function getPreauth(encounterId: number): Promise<Preauth | null> {
  const [row] = await db
      .select()
      .from(preauth)
      .where(eq(preauth.encounterId, encounterId))
      .orderBy(desc(preauth.id))
      .limit(1);
  return row ?? null;
}

export async function getClaim(encounterId: number): Promise<Claim | null> {
  const [row] = await db
      .select()
      .from(claim)
      .where(eq(claim.encounterId, encounterId))
      .orderBy(desc(claim.id))
      .limit(1);
  return row ?? null;
}

async function preauthByEncounter(): Promise<Map<number, Preauth>> {
  const m = new Map<number, Preauth>();
  for (const p of (await db.select().from(preauth).orderBy(asc(preauth.id)))) {
    m.set(p.encounterId, p);
  }
  return m;
}

async function claimByEncounter(): Promise<Map<number, Claim>> {
  const m = new Map<number, Claim>();
  for (const c of (await db.select().from(claim).orderBy(asc(claim.id)))) {
    m.set(c.encounterId, c);
  }
  return m;
}

/* ────────────────────────────────────────────────────────────────────────────
 * The working diagnosis a pre-auth is raised on
 * ──────────────────────────────────────────────────────────────────────────── */

/** Payload keys that hold a diagnosis, across every clinical template; a confirmed (final) one before the provisional one. */
const DIAGNOSIS_KEYS = ["diagnosis", "final_diagnosis", "provisional_diagnosis"];

function pickDiagnosis(payload: Record<string, string>): string | null {
  for (const k of DIAGNOSIS_KEYS) {
    const v = payload?.[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

/**
 * The diagnosis to raise a pre-auth on, per encounter. A signed discharge
 * summary's final diagnosis always wins; otherwise the latest consultation
 * note's final diagnosis, or its provisional one when no final diagnosis is
 * recorded. One grouped read rather than a query per row.
 */
export async function noteDiagnoses(encounterIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (encounterIds.length === 0) return out;

  const fromSummary = new Set<number>();
  const notes = await db
      .select({
        encounterId: clinicalNote.encounterId,
        templateKey: clinicalNote.templateKey,
        payload: clinicalNote.payload,
      })
      .from(clinicalNote)
      // Not a round note a nurse entered that no doctor has confirmed yet (L1, awaitingConfirmation).
      .where(
        and(
          inArray(clinicalNote.encounterId, encounterIds),
          or(isNull(clinicalNote.enteredBy), isNotNull(clinicalNote.confirmedAt))
        )
      )
      .orderBy(asc(clinicalNote.id));

  for (const n of notes) {
    const text = pickDiagnosis(n.payload);
    if (!text) continue;
    if (n.templateKey === DISCHARGE_TEMPLATE_KEY) {
      out.set(n.encounterId, text);
      fromSummary.add(n.encounterId);
    } else if (!fromSummary.has(n.encounterId)) {
      out.set(n.encounterId, text);
    }
  }
  // A stay's signed discharge summary since 0023 (a discharge_summary row) wins as a summary note did.
  for (const [encounterId, s] of await signedSummariesFor(encounterIds)) {
    if (s.finalDiagnosis?.trim()) out.set(encounterId, s.finalDiagnosis.trim());
  }
  return out;
}

export async function noteDiagnosis(encounterId: number): Promise<string | null> {
  return (await noteDiagnoses([encounterId])).get(encounterId) ?? null;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Pre-authorisation worklist
 * ──────────────────────────────────────────────────────────────────────────── */

export type PreauthWorkRow = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  encounterType: string;
  encounterStatus: string;
  department: string;
  consultantName: string;
  payerId: number;
  payerName: string;
  payerType: string;
  policyNo: string | null;
  admittedAt: Date | null;
  dischargedAt: Date | null;
  stayDays: number;
  diagnosis: string | null;
  preauth: Preauth | null;
  bill: RunningBill;
  cover: Coverage;
};

/**
 * Every stay the insurance desk is answerable for: admissions carried by a TPA
 * or a corporate scheme, plus any encounter that already has a pre-auth on it
 * so a decision recorded before discharge does not vanish from the desk the
 * moment the patient goes home.
 *
 * Ordered by what needs doing rather than by date — a stay already past its
 * sanction first, then one admitted with no request raised at all, then one
 * waiting on the payer, then the settled remainder.
 */
export async function getPreauthWorklist(now: Date = new Date()): Promise<PreauthWorkRow[]> {
  const rows = await db
      .select({
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        encounterType: encounter.type,
        encounterStatus: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        consultantName: consultant.name,
        payerId: payer.id,
        payerName: payer.name,
        payerType: payer.type,
        policyNo: encounterPayer.policyNo,
        admittedAt: admission.admittedAt,
        dischargedAt: admission.dischargedAt,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .innerJoin(encounterPayer, eq(encounterPayer.encounterId, encounter.id))
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .leftJoin(admission, eq(admission.encounterId, encounter.id))
      .where(ne(payer.type, "cash"))
      .orderBy(asc(encounter.id));

  const preauths = await preauthByEncounter();
  const live = rows.filter(
    (r) => r.encounterStatus === STATUS_ADMITTED || preauths.has(r.encounterId)
  );
  const liveIds = live.map((r) => r.encounterId);
  const [diagnoses, bills] = await Promise.all([noteDiagnoses(liveIds), getRunningBills(liveIds)]);

  const out: PreauthWorkRow[] = live.map((r) => {
      const pa = preauths.get(r.encounterId) ?? null;
      const bill = bills.get(r.encounterId)!;
      return {
        encounterId: r.encounterId,
        patientId: r.patientId,
        patientName: r.patientName,
        uhid: r.uhid,
        encounterType: r.encounterType,
        encounterStatus: r.encounterStatus,
        department: r.department,
        consultantName: r.consultantName,
        payerId: r.payerId,
        payerName: r.payerName,
        payerType: r.payerType,
        policyNo: r.policyNo,
        admittedAt: r.admittedAt,
        dischargedAt: r.dischargedAt,
        stayDays: r.admittedAt ? bedDays(r.admittedAt, r.dischargedAt ?? now) : 0,
        diagnosis: pa?.diagnosis ?? diagnoses.get(r.encounterId) ?? null,
        preauth: pa,
        bill,
        cover: coverage(pa?.approvedAmount ?? null, bill.total),
      };
    });

  return out.sort((a, b) => rank(a) - rank(b) || b.bill.total - a.bill.total);
}

/** Work first, record second: over-sanction, then unraised, then undecided. */
function rank(r: PreauthWorkRow): number {
  if (r.cover.over) return 0;
  if (!r.preauth) return 1;
  if (r.preauth.status === "requested") return 2;
  return 3;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Claims worklist
 * ──────────────────────────────────────────────────────────────────────────── */

export type ClaimWorkRow = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  department: string;
  payerId: number;
  payerName: string;
  payerType: string;
  policyNo: string | null;
  /** The bill number, as `billNo` in @/lib/billing gives it. */
  billNo: string;
  billDate: Date;
  gross: number;
  /**
   * The payer's share of the final bill — the sum of `payer_share` across the
   * posted `bill_line` rows, taken from the bill summary. This is the amount a
   * claim is raised for.
   */
  claimable: number;
  patientShare: number;
  claim: Claim | null;
  recovery: Recovery;
};

/**
 * Every billed encounter carried by a TPA or a corporate scheme — those with a
 * claim already raised and those still to raise one. Unclaimed bills sort to
 * the top, then claims still owed money, then the fully recovered.
 */
export async function getClaimWorklist(): Promise<ClaimWorkRow[]> {
  const rows = await db
      .select({
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        department: encounter.department,
        payerId: payer.id,
        payerName: payer.name,
        payerType: payer.type,
        policyNo: encounterPayer.policyNo,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(encounterPayer, eq(encounterPayer.encounterId, encounter.id))
      .innerJoin(payer, eq(payer.id, encounterPayer.payerId))
      .where(eq(encounter.status, STATUS_BILLED))
      .orderBy(desc(encounter.id));

  const insured = rows.filter((r) => r.payerType !== "cash");
  // The bill figures for every row in one grouped read, computed as the bill
  // summary computes them (gross, payer and patient shares, bill date).
  const insuredIds = insured.map((r) => r.encounterId);
  const [claims, bills, numbers] = await Promise.all([
    claimByEncounter(),
    getBillTotals(insuredIds),
    billNos(insuredIds),
  ]);

  const out: ClaimWorkRow[] = insured.map((r) => {
        const summary = bills.get(r.encounterId)!;
        const c = claims.get(r.encounterId) ?? null;
        return {
          encounterId: r.encounterId,
          patientId: r.patientId,
          patientName: r.patientName,
          uhid: r.uhid,
          department: r.department,
          payerId: r.payerId,
          payerName: r.payerName,
          payerType: r.payerType,
          policyNo: r.policyNo,
          billNo: numbers.get(r.encounterId)!,
          billDate: summary.billDate,
          gross: summary.gross,
          claimable: summary.payerTotal,
          patientShare: summary.patientTotal,
          claim: c,
          recovery: recovery(c),
        };
      });

  return out.sort(
    (a, b) => claimRank(a) - claimRank(b) || b.recovery.outstanding - a.recovery.outstanding
  );
}

function claimRank(r: ClaimWorkRow): number {
  if (!r.claim) return 0;
  if (r.claim.status === "queried") return 1;
  if (r.claim.status === "submitted") return 2;
  return 3;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Desk totals
 * ──────────────────────────────────────────────────────────────────────────── */

export type PreauthPosition = {
  stays: number;
  unraised: number;
  awaitingDecision: number;
  approvedValue: number;
  billedValue: number;
  overCount: number;
  overValue: number;
};

export function preauthPosition(rows: PreauthWorkRow[]): PreauthPosition {
  return {
    stays: rows.length,
    unraised: rows.filter((r) => !r.preauth).length,
    awaitingDecision: rows.filter((r) => r.preauth?.status === "requested").length,
    approvedValue: rows.reduce((n, r) => n + (r.cover.approved ?? 0), 0),
    billedValue: rows.reduce((n, r) => n + r.bill.total, 0),
    overCount: rows.filter((r) => r.cover.over).length,
    overValue: rows.reduce((n, r) => n + r.cover.excess, 0),
  };
}

export type RecoveryPosition = {
  bills: number;
  unclaimed: number;
  unclaimedValue: number;
  claimed: number;
  settled: number;
  disallowed: number;
  outstanding: number;
};

export function recoveryPosition(rows: ClaimWorkRow[]): RecoveryPosition {
  const unclaimedRows = rows.filter((r) => !r.claim);
  return {
    bills: rows.length,
    unclaimed: unclaimedRows.length,
    unclaimedValue: unclaimedRows.reduce((n, r) => n + r.claimable, 0),
    claimed: rows.reduce((n, r) => n + r.recovery.claimed, 0),
    settled: rows.reduce((n, r) => n + r.recovery.settled, 0),
    disallowed: rows.reduce((n, r) => n + r.recovery.disallowed, 0),
    outstanding: rows.reduce((n, r) => n + r.recovery.outstanding, 0),
  };
}
