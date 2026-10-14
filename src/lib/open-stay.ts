import "server-only";
import { and, asc, eq, isNull } from "drizzle-orm";
import { admission, bed, bedOccupancy, db, encounter, ward } from "@/lib/db";
import { fmtDateTime } from "@/lib/utils";

/**
 * One open inpatient stay per patient.
 *
 * A stay is open while its admission has no discharged_at. A patient holds at
 * most one: `admitPatient` takes the patient's row lock (`lockPatient`, the
 * same lock the OPD booking and arrival writers take) and refuses a second
 * admission while one is open, so two clerks admitting two encounters of the
 * same patient at once are decided one after the other and only one stay
 * opens.
 *
 * The OPD walk-in, appointment arrival and casualty registration screens read
 * the open stay to warn the desk that the patient is an inpatient; they do not
 * refuse (owner roadmap P0-13: warn for OPD and casualty).
 *
 * The admission table has no patient column: the stay belongs to the patient
 * through its encounter.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
/** The database or a transaction: anything that can run a select. */
type Reader = Pick<Tx, "select">;

export type OpenStay = {
  admissionId: number;
  encounterId: number;
  admittedAt: Date;
  /** The bed the stay occupies now; null only if its occupancy is missing. */
  bedId: number | null;
  bedNumber: string | null;
  wardName: string | null;
};

/** The patient's open stays, oldest first. Normally none or one. */
export async function openStays(patientId: number, reader: Reader = db): Promise<OpenStay[]> {
  return await reader
    .select({
      admissionId: admission.id,
      encounterId: admission.encounterId,
      admittedAt: admission.admittedAt,
      bedId: bed.id,
      bedNumber: bed.bedNumber,
      wardName: ward.name,
    })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .leftJoin(bedOccupancy, and(eq(bedOccupancy.admissionId, admission.id), isNull(bedOccupancy.toTs)))
    .leftJoin(bed, eq(bed.id, bedOccupancy.bedId))
    .leftJoin(ward, eq(ward.id, bed.wardId))
    .where(and(eq(encounter.patientId, patientId), isNull(admission.dischargedAt)))
    .orderBy(asc(admission.admittedAt), asc(admission.id));
}

/** "General Ward · G-10, admitted 14 Oct 2026, 10:32 am": where the open stay is. */
export function describeStay(s: Pick<OpenStay, "wardName" | "bedNumber" | "admittedAt">): string {
  const where = s.wardName && s.bedNumber ? `${s.wardName} · ${s.bedNumber}` : "Bed not recorded";
  return `${where}, admitted ${fmtDateTime(s.admittedAt)}`;
}
