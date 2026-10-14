import { asc, eq } from "drizzle-orm";
import { db, labOrder, radiologyOrder, service, type Service } from "@/lib/db";
import { IMAGING_TESTS, isImaging } from "@/app/(app)/lab/_lib/analytes";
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
 * visit too (`raiseRadiologyOrder`), and no order records who placed it, so
 * screens and documents built on this list must not credit the consultant with
 * ordering what is in it.
 *
 * A laboratory test is a `lab_order`. An imaging study ordered by a consultant
 * is a `radiology_order` (it goes straight to the Radiology worklist). Before
 * that, a consultant's imaging order was a `lab_order` named after the study,
 * and the radiology desk registered the same study as a `radiology_order` to
 * perform it; the demo data carries such pairs. Billing charges each such pair
 * once (see `unbilledItemsOf` in `@/lib/billing`), and so does this list: per
 * study name, a radiology order is matched to an older imaging lab order and
 * the two read as one study.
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

  const out: Investigation[] = [];
  // Imaging raised as a lab order, waiting to be matched to its radiology order.
  const unmatched = new Map<string, (typeof labs)[number][]>();
  for (const l of labs) {
    if (isImaging(l.testName)) {
      unmatched.set(l.testName, [...(unmatched.get(l.testName) ?? []), l]);
      continue;
    }
    out.push({
      key: `lab-${l.id}`,
      kind: "lab",
      name: l.testName,
      orderedAt: l.orderedAt,
      rate: l.rate,
      modality: null,
      stage: null,
    });
  }

  for (const r of studies) {
    // The lab order is what billing charges for a matched pair.
    const pair = unmatched.get(r.studyName)?.shift();
    out.push({
      key: `rad-${r.id}`,
      kind: "imaging",
      name: r.studyName,
      orderedAt: pair?.orderedAt ?? r.orderedAt,
      rate: pair?.rate ?? r.rate,
      modality: r.modality,
      stage: r.status as RadiologyStage,
    });
  }

  for (const rest of unmatched.values()) {
    for (const l of rest) {
      out.push({
        key: `lab-${l.id}`,
        kind: "imaging",
        name: l.testName,
        orderedAt: l.orderedAt,
        rate: l.rate,
        modality: IMAGING_TESTS[l.testName] ?? null,
        stage: null,
      });
    }
  }

  return out.sort((a, b) => a.orderedAt.getTime() - b.orderedAt.getTime() || a.key.localeCompare(b.key));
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
