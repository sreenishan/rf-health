import { asc, eq, inArray, isNull, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  admission,
  bed,
  bedOccupancy,
  bedTransfer,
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

/**
 * What a bed is doing right now. Occupied and discharge-pending come from the
 * occupancy ledger (someone is in it); the other four from `bed.status`:
 * vacant, reserved for a pending admission, being cleaned after a discharge,
 * or out of service for maintenance. Only a vacant bed can be allocated.
 */
export type BedState =
  | "vacant"
  | "occupied"
  | "discharge_pending"
  | "reserved"
  | "cleaning"
  | "maintenance";

export const BED_STATES: BedState[] = [
  "vacant",
  "occupied",
  "discharge_pending",
  "reserved",
  "cleaning",
  "maintenance",
];

export const BED_TONE: Record<BedState, string> = {
  vacant: "border-ok-border bg-ok-soft text-ok",
  occupied: "border-info-border bg-info-soft text-info",
  discharge_pending: "border-warn-border bg-warn-soft text-warn",
  reserved: "border-done-border bg-done-soft text-done",
  cleaning: "border-clean-border bg-clean-soft text-clean",
  maintenance: "border-line-2 bg-surface-3 text-ink-2",
};

export const BED_STATE_LABEL: Record<BedState, string> = {
  vacant: "Vacant",
  occupied: "Occupied",
  discharge_pending: "Discharge pending",
  reserved: "Reserved",
  cleaning: "Cleaning",
  maintenance: "Maintenance",
};

/** The patient a reserved bed is being held for. */
export type Reservation = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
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
  /** The patient came to this bed by a bed move (GAP-005): from where, and when. */
  movedIn: { from: string; at: Date } | null;
};

export type BoardBed = {
  id: number;
  bedNumber: string;
  state: BedState;
  occupant: Occupant | null;
  /** Maintenance reason or housekeeping note, when the bed is out of use. */
  note: string | null;
  /** When the bed entered its current (non-occupied) state. */
  since: Date | null;
  reservedFor: Reservation | null;
};

export type BoardWard = {
  id: number;
  name: string;
  roomType: string;
  dailyRate: number;
  beds: BoardBed[];
  total: number;
  /** Someone is in the bed (including discharge pending). */
  occupied: number;
  /** Free and allocatable right now. */
  vacant: number;
  reserved: number;
  cleaning: number;
  maintenance: number;
};

/** Display order follows WARDS in constants — General, Semi-Private, Private, ICU. */
const WARD_ORDER = new Map<string, number>(WARDS.map((w, i) => [w.name as string, i]));

export async function loadBedBoard(): Promise<BoardWard[]> {
  const wards = await db.select().from(ward);
  const beds = await db.select().from(bed).orderBy(asc(bed.id));

  const occupancies = await db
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
      .where(isNull(bedOccupancy.toTs));

  // Occupancies opened by a bed move, with the bed the patient came from.
  const fromOcc = alias(bedOccupancy, "from_occ");
  const fromBed = alias(bed, "from_bed");
  const fromWard = alias(ward, "from_ward");
  const arrivals = occupancies.length
    ? await db
        .select({
          occupancyId: bedTransfer.toOccupancyId,
          at: bedTransfer.transferredAt,
          bedNumber: fromBed.bedNumber,
          wardName: fromWard.name,
        })
        .from(bedTransfer)
        .innerJoin(fromOcc, eq(fromOcc.id, bedTransfer.fromOccupancyId))
        .innerJoin(fromBed, eq(fromBed.id, fromOcc.bedId))
        .innerJoin(fromWard, eq(fromWard.id, fromBed.wardId))
        .where(inArray(bedTransfer.toOccupancyId, occupancies.map((o) => o.occupancyId)))
    : [];
  const movedInto = new Map(arrivals.map((a) => [a.occupancyId, { from: `${a.wardName} · ${a.bedNumber}`, at: a.at }]));

  const byBed = new Map<number, Occupant>();
  for (const o of occupancies) {
    const { bedId, ...rest } = o;
    byBed.set(bedId, { ...rest, movedIn: movedInto.get(o.occupancyId) ?? null });
  }

  // Who each reserved bed is being held for.
  const reservations = new Map<number, Reservation>();
  for (const r of (await db
      .select({
        bedId: bed.id,
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
      })
      .from(bed)
      .innerJoin(encounter, eq(encounter.id, bed.reservedEncounterId))
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .where(isNotNull(bed.reservedEncounterId)))) {
    const { bedId, ...rest } = r;
    reservations.set(bedId, rest);
  }

  const board = wards.map<BoardWard>((w) => {
    const rows = beds
      .filter((b) => b.wardId === w.id)
      .map<BoardBed>((b) => {
        const occupant = byBed.get(b.id) ?? null;
        // The ledger wins: an open occupancy means someone is in the bed,
        // whatever `bed.status` says.
        const state: BedState = occupant
          ? occupant.dischargedAt
            ? "discharge_pending"
            : "occupied"
          : b.status === "reserved" || b.status === "cleaning" || b.status === "maintenance"
            ? b.status
            : "vacant";
        return {
          id: b.id,
          bedNumber: b.bedNumber,
          state,
          occupant,
          note: occupant ? null : b.statusNote,
          since: occupant ? null : b.statusSince,
          reservedFor: state === "reserved" ? (reservations.get(b.id) ?? null) : null,
        };
      });

    const count = (st: BedState) => rows.filter((b) => b.state === st).length;
    return {
      id: w.id,
      name: w.name,
      roomType: w.roomType,
      dailyRate: w.dailyRate,
      beds: rows,
      total: rows.length,
      occupied: count("occupied") + count("discharge_pending"),
      vacant: count("vacant"),
      reserved: count("reserved"),
      cleaning: count("cleaning"),
      maintenance: count("maintenance"),
    };
  });

  return board.sort(
    (a, b) => (WARD_ORDER.get(a.name) ?? 99) - (WARD_ORDER.get(b.name) ?? 99) || a.id - b.id
  );
}

/** Hospital-wide totals for the summary strip. */
export function boardTotals(board: BoardWard[]) {
  const sum = (k: "total" | "occupied" | "vacant" | "reserved" | "cleaning" | "maintenance") =>
    board.reduce((n, w) => n + w[k], 0);
  const total = sum("total");
  const occupied = sum("occupied");
  return {
    total,
    occupied,
    vacant: sum("vacant"),
    reserved: sum("reserved"),
    cleaning: sum("cleaning"),
    maintenance: sum("maintenance"),
    percent: total === 0 ? 0 : Math.round((occupied / total) * 100),
  };
}

/** One bed with its ward, read off the same board so the two screens never disagree. */
export async function findBoardBed(bedId: number): Promise<{ ward: BoardWard; bed: BoardBed } | null> {
  for (const w of (await loadBedBoard())) {
    const b = w.beds.find((x) => x.id === bedId);
    if (b) return { ward: w, bed: b };
  }
  return null;
}
