import { and, eq, inArray, isNull } from "drizzle-orm";
import { admission, bed, bedOccupancy, db, triage, ward } from "@/lib/db";

/**
 * Where the patient of an investigation is (hospital feedback round 1, 1.2b),
 * for the laboratory and radiology worklists: the ward and bed of an inpatient
 * lying in one now ("General Ward · B-12"), "Discharged" for a stay that has
 * ended, "Casualty" for a casualty arrival (a visit with a triage row), and
 * "OPD" for every other visit. One read for all the visits of a list.
 */
export async function orderLocations(encounters: readonly { id: number; type: string }[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  const ids = [...new Set(encounters.map((e) => e.id))];
  if (ids.length === 0) return out;
  const ipd = [...new Set(encounters.filter((e) => e.type === "ipd").map((e) => e.id))];
  const [beds, stays, casualty] = await Promise.all([
    ipd.length
      ? db
          .select({ encounterId: admission.encounterId, ward: ward.name, bed: bed.bedNumber })
          .from(admission)
          .innerJoin(bedOccupancy, and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs)))
          .innerJoin(bed, eq(bed.id, bedOccupancy.bedId))
          .innerJoin(ward, eq(ward.id, bed.wardId))
          .where(and(inArray(admission.encounterId, ipd), isNull(admission.dischargedAt)))
      : Promise.resolve([]),
    ipd.length
      ? db
          .select({ encounterId: admission.encounterId, dischargedAt: admission.dischargedAt })
          .from(admission)
          .where(inArray(admission.encounterId, ipd))
      : Promise.resolve([]),
    db.selectDistinct({ encounterId: triage.encounterId }).from(triage).where(inArray(triage.encounterId, ids)),
  ]);
  const casualtyIds = new Set(casualty.map((c) => c.encounterId));
  for (const e of encounters) {
    if (e.type === "ipd") out.set(e.id, stays.some((s) => s.encounterId === e.id && s.dischargedAt) ? "Discharged" : "Inpatient");
    else out.set(e.id, casualtyIds.has(e.id) ? "Casualty" : "OPD");
  }
  for (const b of beds) out.set(b.encounterId, `${b.ward} · ${b.bed}`);
  return out;
}

/**
 * Who asked for an investigation, as a worklist line: "Ordered by Dr X" when
 * the ordering doctor's login is on the order (from 0018), else the consultant
 * treating the patient when it was ordered (consultantAsOf), never whoever
 * treats the patient now.
 */
export function orderedByText(orderedByName: string | null | undefined, consultantThen: string): string {
  return orderedByName ? `Ordered by ${orderedByName}` : `Consultant ${consultantThen}`;
}
