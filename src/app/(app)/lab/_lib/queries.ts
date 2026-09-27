import { asc, eq, sql } from "drizzle-orm";
import {
  db,
  appUser,
  consultant,
  encounter,
  labOrder,
  labResult,
  labSample,
  patient,
  type Consultant,
  type Encounter,
  type LabOrder,
  type LabResult,
  type LabSample,
  type Patient,
} from "@/lib/db";
import { LAB_ORDER_STATUS } from "@/lib/constants";
import type { Tone } from "@/components/ui/badge";
import { isImaging } from "./analytes";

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
  enteredAt: Date | null;
  validatedAt: Date | null;
  collectedByName: string | null;
  validatedByName: string | null;
};

type Agg = {
  n: number;
  abnormal: number;
  validated: number;
  enteredAt: number | null;
  validatedAt: number | null;
  validatedBy: number | null;
};

/** One grouped pass over `lab_result`, keyed by order. */
function resultAggregates(): Map<number, Agg> {
  const rows = db
    .select({
      labOrderId: labResult.labOrderId,
      n: sql<number>`count(*)`,
      abnormal: sql<number>`sum(case when ${labResult.flag} <> 'normal' then 1 else 0 end)`,
      validated: sql<number>`sum(case when ${labResult.validatedAt} is not null then 1 else 0 end)`,
      enteredAt: sql<number | null>`max(${labResult.enteredAt})`,
      validatedAt: sql<number | null>`max(${labResult.validatedAt})`,
      validatedBy: sql<number | null>`max(${labResult.validatedBy})`,
    })
    .from(labResult)
    .groupBy(labResult.labOrderId)
    .all();

  return new Map(rows.map((r) => [r.labOrderId, r as Agg]));
}

/** The cosmetic logins, by id — who collected, who released. */
function userNames(): Map<number, string> {
  const rows = db.select({ id: appUser.id, name: appUser.name }).from(appUser).all();
  return new Map(rows.map((u) => [u.id, u.name]));
}

function stageOf(sample: LabSample | null, agg: Pick<Agg, "n" | "validated"> | undefined): LabStage {
  if (!sample) return "ordered";
  if (!agg || agg.n === 0) return "collected";
  return agg.validated > 0 ? "validated" : "resulted";
}

function baseSelect() {
  return db
    .select({ order: labOrder, patient, encounter, consultant, sample: labSample })
    .from(labOrder)
    .innerJoin(encounter, eq(labOrder.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .innerJoin(consultant, eq(encounter.consultantId, consultant.id))
    .leftJoin(labSample, eq(labSample.labOrderId, labOrder.id));
}

/**
 * Every laboratory order in the hospital with its stage resolved. Imaging
 * investigations raised from a consultation are excluded: they carry no
 * specimen and are performed and reported by Radiology.
 */
export function labRows(): LabRow[] {
  const agg = resultAggregates();
  const names = userNames();

  return baseSelect()
    .orderBy(asc(labOrder.orderedAt), asc(labOrder.id))
    .all()
    .filter((r) => !isImaging(r.order.testName))
    .map((r) => {
      const a = agg.get(r.order.id);
      return {
        ...r,
        stage: stageOf(r.sample, a),
        resultCount: a?.n ?? 0,
        abnormalCount: a?.abnormal ?? 0,
        enteredAt: a?.enteredAt ? new Date(a.enteredAt) : null,
        validatedAt: a?.validatedAt ? new Date(a.validatedAt) : null,
        collectedByName: r.sample?.collectedBy ? (names.get(r.sample.collectedBy) ?? null) : null,
        validatedByName: a?.validatedBy ? (names.get(a.validatedBy) ?? null) : null,
      };
    });
}

/** How many imaging investigations were raised from a consultation. */
export function imagingOrderCount(): number {
  return db
    .select({ testName: labOrder.testName })
    .from(labOrder)
    .all()
    .filter((r) => isImaging(r.testName)).length;
}

export type LabContext = LabRow & { results: LabResult[]; validatedById: number | null };

/** Everything one order's screens and its printed report need. */
export function labContext(labOrderId: number): LabContext | null {
  const [row] = baseSelect().where(eq(labOrder.id, labOrderId)).limit(1).all();
  if (!row) return null;

  const results = db
    .select()
    .from(labResult)
    .where(eq(labResult.labOrderId, labOrderId))
    .orderBy(asc(labResult.id))
    .all();

  const names = userNames();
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
    enteredAt: results[0]?.enteredAt ?? null,
    validatedAt: validated?.validatedAt ?? null,
    collectedByName: row.sample?.collectedBy
      ? (names.get(row.sample.collectedBy) ?? null)
      : null,
    validatedByName: validated?.validatedBy ? (names.get(validated.validatedBy) ?? null) : null,
    validatedById: validated?.validatedBy ?? null,
  };
}

/**
 * Who signs. The cosmetic logins carry a name; a login that is also a
 * consultant carries a qualification and a registration number, which is what
 * a printed signature block wants. Returns whichever of the two exists, so the
 * report never invents credentials nobody in the database has.
 */
export function signatory(
  userId: number | null | undefined
): { name: string; consultant: Consultant | null } | null {
  if (!userId) return null;
  const [u] = db.select().from(appUser).where(eq(appUser.id, userId)).limit(1).all();
  if (!u) return null;

  let c: Consultant | null = null;
  if (u.consultantId) {
    const [row] = db
      .select()
      .from(consultant)
      .where(eq(consultant.id, u.consultantId))
      .limit(1)
      .all();
    c = row ?? null;
  }
  return { name: u.name, consultant: c };
}

/** The next tube sticker number. */
export function nextSampleSerial(): number {
  const [row] = db.select({ n: sql<number>`count(*)` }).from(labSample).all();
  return (row?.n ?? 0) + 1;
}
