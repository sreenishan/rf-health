import { asc, eq, isNull } from "drizzle-orm";
import {
  admission,
  bed,
  bedOccupancy,
  consultant,
  db,
  encounter,
  patient,
  ward,
} from "@/lib/db";
import { WARDS } from "@/lib/constants";

/**
 * One read of the whole bed board — every ward, its beds, and whoever is lying
 * in them right now. Shared by the bed board (§5.7) and the bed picker on the
 * admission screen (§5.6) so both agree on what "occupied" means: an open
 * `bed_occupancy` row (`to_ts IS NULL`), not merely `bed.status`.
 */

export type BedState = "vacant" | "occupied" | "discharge_pending";

/** Semantic tile colours — vacant green, occupied blue, discharge pending amber. */
export const BED_TONE: Record<BedState, string> = {
  vacant: "border-ok-border bg-ok-soft text-ok",
  occupied: "border-info-border bg-info-soft text-info",
  discharge_pending: "border-warn-border bg-warn-soft text-warn",
};

export const BED_STATE_LABEL: Record<BedState, string> = {
  vacant: "Vacant",
  occupied: "Occupied",
  discharge_pending: "Discharge pending",
};

export type Occupant = {
  occupancyId: number;
  admissionId: number;
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  admittedAt: Date;
  dischargedAt: Date | null;
  admissionType: string;
  attendantName: string | null;
  attendantPhone: string | null;
  advanceAmount: number;
  consultantName: string;
  consultantQualification: string;
  department: string;
  encounterStatus: string;
};

export type BoardBed = {
  id: number;
  bedNumber: string;
  state: BedState;
  occupant: Occupant | null;
};

export type BoardWard = {
  id: number;
  name: string;
  roomType: string;
  dailyRate: number;
  beds: BoardBed[];
  total: number;
  occupied: number;
  vacant: number;
};

/** Display order follows WARDS in constants — General, Semi-Private, Private, ICU. */
const WARD_ORDER = new Map<string, number>(WARDS.map((w, i) => [w.name as string, i]));

export function loadBedBoard(): BoardWard[] {
  const wards = db.select().from(ward).all();
  const beds = db.select().from(bed).orderBy(asc(bed.id)).all();

  const occupancies = db
    .select({
      occupancyId: bedOccupancy.id,
      bedId: bedOccupancy.bedId,
      admissionId: admission.id,
      encounterId: encounter.id,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      admittedAt: admission.admittedAt,
      dischargedAt: admission.dischargedAt,
      admissionType: admission.admissionType,
      attendantName: admission.attendantName,
      attendantPhone: admission.attendantPhone,
      advanceAmount: admission.advanceAmount,
      consultantName: consultant.name,
      consultantQualification: consultant.qualification,
      department: encounter.department,
      encounterStatus: encounter.status,
    })
    .from(bedOccupancy)
    .innerJoin(admission, eq(admission.id, bedOccupancy.admissionId))
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
    .where(isNull(bedOccupancy.toTs))
    .all();

  const byBed = new Map<number, Occupant>();
  for (const o of occupancies) {
    const { bedId, ...rest } = o;
    byBed.set(bedId, rest);
  }

  const board = wards.map<BoardWard>((w) => {
    const rows = beds
      .filter((b) => b.wardId === w.id)
      .map<BoardBed>((b) => {
        const occupant = byBed.get(b.id) ?? null;
        const state: BedState = !occupant
          ? "vacant"
          : occupant.dischargedAt
            ? "discharge_pending"
            : "occupied";
        return { id: b.id, bedNumber: b.bedNumber, state, occupant };
      });

    const occupied = rows.filter((b) => b.state !== "vacant").length;
    return {
      id: w.id,
      name: w.name,
      roomType: w.roomType,
      dailyRate: w.dailyRate,
      beds: rows,
      total: rows.length,
      occupied,
      vacant: rows.length - occupied,
    };
  });

  return board.sort(
    (a, b) => (WARD_ORDER.get(a.name) ?? 99) - (WARD_ORDER.get(b.name) ?? 99) || a.id - b.id
  );
}

/** Hospital-wide totals for the summary strip. */
export function boardTotals(board: BoardWard[]) {
  const total = board.reduce((n, w) => n + w.total, 0);
  const occupied = board.reduce((n, w) => n + w.occupied, 0);
  return {
    total,
    occupied,
    vacant: total - occupied,
    percent: total === 0 ? 0 : Math.round((occupied / total) * 100),
  };
}

/** One bed with its ward, read off the same board so the two screens never disagree. */
export function findBoardBed(bedId: number): { ward: BoardWard; bed: BoardBed } | null {
  for (const w of loadBedBoard()) {
    const b = w.beds.find((x) => x.id === bedId);
    if (b) return { ward: w, bed: b };
  }
  return null;
}
