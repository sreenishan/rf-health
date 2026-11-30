import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { appUser, db, labOrder, labResult, labSample, radiologyOrder, radiologyReport, service, type Service } from "@/lib/db";
import { labStageFrom, releasedFlagsOf, type LabPadStage, type ReleasedFlags } from "./lab-pad";
import { IMAGING_TESTS, isImaging, matchImagingLabOrders } from "@/app/(app)/lab/_lib/analytes";
import { amendmentsFor, type AmendedValue } from "@/app/(app)/lab/_lib/queries";
import { addendaFor, type AddendumView } from "@/app/(app)/radiology/_lib/queries";
import {
  isImagingService,
  studyOptions,
  type RadiologyStage,
  type StudyOption,
} from "@/app/(app)/radiology/_lib/studies";

/**
 * Every investigation on an encounter: laboratory tests and imaging studies, in
 * one list, for the order pad and the two printed clinical documents.
 *
 * Not only the consultant's: the Radiology desk can register a study on the
 * visit too (`raiseRadiologyOrder`). A doctor's order records the doctor who
 * placed it (`ordered_by`, 0018: `orderedByName`); an older order and a study
 * the desk registered do not, so screens and documents built on this list must
 * not credit the consultant with ordering what is in it.
 *
 * A laboratory test is a `lab_order`. An imaging study ordered by a consultant
 * is a `radiology_order` (it goes straight to the Radiology worklist). Before
 * that, a consultant's imaging order was a `lab_order` named after the study,
 * and the radiology desk registered the same study as a `radiology_order` to
 * perform it; the demo data carries such pairs. Billing charges each such pair
 * once (see `unbilledItemsOf` in `@/lib/billing`), and so does this list: per
 * study name, a radiology order is matched to an older imaging lab order and
 * the two read as one study.
 *
 * Each carries its report once there is one (a released lab report, a signed
 * imaging report) and how it was corrected after the fact (GAP-008): a lab
 * result amended after release, with the value in force and the value first
 * released; an imaging report's impression and the addenda beneath it.
 */

export type Investigation = {
  key: string;
  kind: "lab" | "imaging";
  name: string;
  orderedAt: Date;
  /** The rate this study or test is charged at. */
  rate: number;
  /** Imaging only. */
  modality: string | null;
  /**
   * Imaging only: where the study stands at Radiology. Null for an older
   * imaging lab order the radiology desk has not registered yet.
   */
  stage: RadiologyStage | null;
  /** The printed report, once released (lab) or signed (imaging); null before. */
  reportHref: string | null;
  /** Lab only: when a released result was last amended, null if never. */
  amendedAt: Date | null;
  /** Lab only: the amended analytes, each with its value in force and as first released. */
  amendments: AmendedValue[];
  /** Imaging only: the signed report's impression. */
  impression: string | null;
  /** Imaging only: the addenda to the signed report, oldest first. */
  addenda: AddendumView[];
  /** Lab only (UI-22): where the test stands at the laboratory, derived as the lab worklist derives it. */
  labStage: LabPadStage | null;
  /** Lab only (UI-22): its released out-of-range values (critical ones by analyte, a count of the rest). */
  releasedFlags: ReleasedFlags | null;
  /** The ordering doctor's login (0018); null on an older order and on a study the Radiology desk registered. */
  orderedByName: string | null;
};

export async function encounterInvestigations(encounterId: number): Promise<Investigation[]> {
  const [labs, studies] = await Promise.all([
    db.select().from(labOrder).where(eq(labOrder.encounterId, encounterId)).orderBy(asc(labOrder.orderedAt), asc(labOrder.id)),
    db
      .select()
      .from(radiologyOrder)
      .where(eq(radiologyOrder.encounterId, encounterId))
      .orderBy(asc(radiologyOrder.orderedAt), asc(radiologyOrder.id)),
  ]);

  // The ordering doctors' names (0018), read once for the visit's orders.
  const ordererIds = [...new Set([...labs, ...studies].flatMap((o) => (o.orderedBy ? [o.orderedBy] : [])))];
  const names = new Map(
    ordererIds.length
      ? (await db.select({ id: appUser.id, name: appUser.name }).from(appUser).where(inArray(appUser.id, ordererIds))).map((u) => [u.id, u.name])
      : []
  );

  const out: Investigation[] = [];
  // Imaging raised as a lab order, matched per study to its radiology order (the record uses the same rule).
  const { pairOf, unmatched } = matchImagingLabOrders(
    labs.filter((l) => isImaging(l.testName)),
    studies
  );
  for (const l of labs) {
    if (isImaging(l.testName)) continue;
    out.push({
      key: `lab-${l.id}`,
      kind: "lab",
      name: l.testName,
      orderedAt: l.orderedAt,
      rate: l.rate,
      modality: null,
      stage: null,
      reportHref: null,
      amendedAt: l.amendedAt,
      amendments: [],
      impression: null,
      addenda: [],
      labStage: "ordered",
      releasedFlags: null,
      orderedByName: names.get(l.orderedBy ?? 0) ?? null,
    });
  }

  for (const r of studies) {
    // The lab order is what billing charges for a matched pair.
    const pair = pairOf.get(r);
    out.push({
      key: `rad-${r.id}`,
      kind: "imaging",
      name: r.studyName,
      orderedAt: pair?.orderedAt ?? r.orderedAt,
      rate: pair?.rate ?? r.rate,
      modality: r.modality,
      stage: r.status as RadiologyStage,
      reportHref: null,
      amendedAt: null,
      amendments: [],
      impression: null,
      addenda: [],
      labStage: null,
      releasedFlags: null,
      orderedByName: names.get(r.orderedBy ?? pair?.orderedBy ?? 0) ?? null,
    });
  }

  for (const l of unmatched) {
    out.push({
      key: `lab-${l.id}`,
      kind: "imaging",
      name: l.testName,
      orderedAt: l.orderedAt,
      rate: l.rate,
      modality: IMAGING_TESTS[l.testName] ?? null,
      stage: null,
      reportHref: null,
      amendedAt: null,
      amendments: [],
      impression: null,
      addenda: [],
      labStage: null,
      releasedFlags: null,
      orderedByName: names.get(l.orderedBy ?? 0) ?? null,
    });
  }

  await Promise.all([attachReports(out), attachLabProgress(out)]);
  // Newest first (owner, 30 Nov 2026): the latest order heads the chart's and the summaries' lists.
  // The prescription print re-sorts its "investigations advised" into the order written.
  return out.sort((a, b) => b.orderedAt.getTime() - a.orderedAt.getTime() || b.key.localeCompare(a.key));
}

/**
 * UI-22 (display only): each laboratory test's stage, from what has been recorded against it (a sample row,
 * result rows, the release stamp: the lab worklist's own rule, ./lab-pad), and the out-of-range values among
 * its released results. Unreleased values are never counted. Read-only.
 */
async function attachLabProgress(rows: Investigation[]): Promise<void> {
  const labIds = rows.filter((r) => r.kind === "lab").map((r) => Number(r.key.slice(4)));
  if (labIds.length === 0) return;

  const [sampled, results, flagged] = await Promise.all([
    db.selectDistinct({ id: labSample.labOrderId }).from(labSample).where(inArray(labSample.labOrderId, labIds)),
    db
      .select({
        id: labResult.labOrderId,
        n: sql<number>`count(*)::int`,
        released: sql<number>`sum(case when ${labResult.validatedAt} is not null then 1 else 0 end)::int`,
      })
      .from(labResult)
      .where(inArray(labResult.labOrderId, labIds))
      .groupBy(labResult.labOrderId),
    db
      .select({
        id: labResult.labOrderId,
        analyte: labResult.analyte,
        value: labResult.value,
        unit: labResult.unit,
        flag: labResult.flag,
      })
      .from(labResult)
      .where(
        and(
          inArray(labResult.labOrderId, labIds),
          isNotNull(labResult.validatedAt),
          sql`${labResult.flag} <> 'normal'`
        )
      )
      .orderBy(asc(labResult.id)),
  ]);

  const sampledIds = new Set(sampled.map((s) => s.id));
  const counts = new Map(results.map((r) => [r.id, r]));
  const flaggedBy = new Map<number, (typeof flagged)[number][]>();
  for (const f of flagged) flaggedBy.set(f.id, [...(flaggedBy.get(f.id) ?? []), f]);

  for (const r of rows) {
    if (r.kind !== "lab") continue;
    const id = Number(r.key.slice(4));
    const c = counts.get(id);
    r.labStage = labStageFrom({ sampled: sampledIds.has(id), results: c?.n ?? 0, released: c?.released ?? 0 });
    r.releasedFlags = r.labStage === "validated" ? releasedFlagsOf(flaggedBy.get(id) ?? []) : null;
  }
}

/**
 * Each investigation's report, once there is one: a lab order whose results
 * are released, with its amended values; an imaging study with a signed
 * report, with its impression and addenda.
 */
async function attachReports(rows: Investigation[]): Promise<void> {
  const labIds = rows.filter((r) => r.kind === "lab").map((r) => Number(r.key.slice(4)));
  const studyIds = rows.filter((r) => r.key.startsWith("rad-")).map((r) => Number(r.key.slice(4)));
  const amendedIds = rows.filter((r) => r.kind === "lab" && r.amendedAt).map((r) => Number(r.key.slice(4)));

  const released = labIds.length
    ? await db
        .selectDistinct({ id: labResult.labOrderId })
        .from(labResult)
        .where(and(inArray(labResult.labOrderId, labIds), isNotNull(labResult.validatedAt)))
    : [];
  const reports = studyIds.length
    ? await db
        .select({ id: radiologyReport.radiologyOrderId, impression: radiologyReport.impression })
        .from(radiologyReport)
        .where(inArray(radiologyReport.radiologyOrderId, studyIds))
    : [];
  const [amended, addenda] = await Promise.all([amendmentsFor(amendedIds), addendaFor(studyIds)]);

  const releasedIds = new Set(released.map((r) => r.id));
  const impressionOf = new Map(reports.map((r) => [r.id, r.impression]));
  for (const r of rows) {
    const id = Number(r.key.slice(4));
    if (r.kind === "lab" && releasedIds.has(id)) {
      r.reportHref = `/print/lab-report/${id}`;
      r.amendments = amended.get(id) ?? [];
    }
    if (r.key.startsWith("rad-") && impressionOf.has(id)) {
      r.reportHref = `/print/radiology-report/${id}`;
      r.impression = impressionOf.get(id) ?? null;
      r.addenda = addenda.get(id) ?? [];
    }
  }
}

/**
 * What a consultant can order, from the service master: laboratory tests by
 * name, then imaging studies grouped by modality. The order action routes each
 * by the same rule (`isImagingService`).
 */
export async function orderableInvestigations(): Promise<{ lab: Service[]; imaging: StudyOption[] }> {
  const [laboratory, imaging] = await Promise.all([
    db.select().from(service).where(eq(service.category, "Laboratory")).orderBy(asc(service.name)),
    studyOptions(),
  ]);
  return { lab: laboratory.filter((s) => !isImagingService(s)), imaging };
}
