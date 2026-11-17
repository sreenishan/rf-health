import "server-only";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  appUser,
  bed,
  bedOccupancy,
  bedTransfer,
  consultant,
  consultantSpecialty,
  consultantTransfer,
  db,
  first,
  specialty,
  ward,
  type Consultant,
} from "@/lib/db";
import { loadBedBoard } from "@/app/(app)/beds/board-data";
import { consultantIdAsOf } from "@/lib/transfers";

/**
 * The moves of an inpatient stay (GAP-005): each bed move and each change of
 * treating consultant, with why, who and when. Read for the inpatient charts,
 * the bed page and the patient record, oldest first.
 */

export type BedMove = {
  kind: "bed";
  id: number;
  admissionId: number;
  at: Date;
  from: { bedId: number; bedNumber: string; wardName: string };
  to: { bedId: number; bedNumber: string; wardName: string };
  reason: string;
  note: string | null;
  by: string | null;
};

export type ConsultantChange = {
  kind: "consultant";
  id: number;
  admissionId: number;
  at: Date;
  from: { name: string; department: string };
  to: { name: string; department: string };
  reason: string;
  note: string | null;
  by: string | null;
};

export type StayMovement = BedMove | ConsultantChange;

const fromOcc = alias(bedOccupancy, "from_occ");
const toOcc = alias(bedOccupancy, "to_occ");
const fromBed = alias(bed, "from_bed");
const toBed = alias(bed, "to_bed");
const fromWard = alias(ward, "from_ward");
const toWard = alias(ward, "to_ward");
const fromDoc = alias(consultant, "from_doc");
const toDoc = alias(consultant, "to_doc");

/** Every move of these stays, by admission, oldest first (bed moves and consultant changes interleaved by time). */
export async function stayMovements(admissionIds: number[]): Promise<Map<number, StayMovement[]>> {
  const out = new Map<number, StayMovement[]>();
  const ids = [...new Set(admissionIds)];
  if (ids.length === 0) return out;

  const [moves, changes] = await Promise.all([
    db
      .select({
        id: bedTransfer.id,
        admissionId: bedTransfer.admissionId,
        at: bedTransfer.transferredAt,
        reason: bedTransfer.reason,
        note: bedTransfer.note,
        by: appUser.name,
        fromBedId: fromBed.id,
        fromBedNumber: fromBed.bedNumber,
        fromWardName: fromWard.name,
        toBedId: toBed.id,
        toBedNumber: toBed.bedNumber,
        toWardName: toWard.name,
      })
      .from(bedTransfer)
      .innerJoin(fromOcc, eq(fromOcc.id, bedTransfer.fromOccupancyId))
      .innerJoin(toOcc, eq(toOcc.id, bedTransfer.toOccupancyId))
      .innerJoin(fromBed, eq(fromBed.id, fromOcc.bedId))
      .innerJoin(toBed, eq(toBed.id, toOcc.bedId))
      .innerJoin(fromWard, eq(fromWard.id, fromBed.wardId))
      .innerJoin(toWard, eq(toWard.id, toBed.wardId))
      .leftJoin(appUser, eq(appUser.id, bedTransfer.transferredBy))
      .where(inArray(bedTransfer.admissionId, ids))
      .orderBy(asc(bedTransfer.transferredAt), asc(bedTransfer.id)),
    db
      .select({
        id: consultantTransfer.id,
        admissionId: consultantTransfer.admissionId,
        at: consultantTransfer.changedAt,
        reason: consultantTransfer.reason,
        note: consultantTransfer.note,
        by: appUser.name,
        fromName: fromDoc.name,
        fromDepartment: fromDoc.department,
        toName: toDoc.name,
        toDepartment: toDoc.department,
      })
      .from(consultantTransfer)
      .innerJoin(fromDoc, eq(fromDoc.id, consultantTransfer.fromConsultantId))
      .innerJoin(toDoc, eq(toDoc.id, consultantTransfer.toConsultantId))
      .leftJoin(appUser, eq(appUser.id, consultantTransfer.changedBy))
      .where(inArray(consultantTransfer.admissionId, ids))
      .orderBy(asc(consultantTransfer.changedAt), asc(consultantTransfer.id)),
  ]);

  const all: StayMovement[] = [
    ...moves.map<BedMove>((m) => ({
      kind: "bed",
      id: m.id,
      admissionId: m.admissionId,
      at: m.at,
      from: { bedId: m.fromBedId, bedNumber: m.fromBedNumber, wardName: m.fromWardName },
      to: { bedId: m.toBedId, bedNumber: m.toBedNumber, wardName: m.toWardName },
      reason: m.reason,
      note: m.note,
      by: m.by,
    })),
    ...changes.map<ConsultantChange>((c) => ({
      kind: "consultant",
      id: c.id,
      admissionId: c.admissionId,
      at: c.at,
      from: { name: c.fromName, department: c.fromDepartment },
      to: { name: c.toName, department: c.toDepartment },
      reason: c.reason,
      note: c.note,
      by: c.by,
    })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.kind === b.kind ? a.id - b.id : a.kind === "bed" ? -1 : 1));

  for (const m of all) {
    const list = out.get(m.admissionId);
    if (list) list.push(m);
    else out.set(m.admissionId, [m]);
  }
  return out;
}

/**
 * The consultant a document names, AS OF the document's own time `at` (the
 * rule is `consultantIdAsOf` in @/lib/transfers): the treating consultant at
 * that moment, so a later change of consultant never re-attributes a document
 * already issued. Every issued document that names the consultant of record
 * reads it here:
 *  - the prescription, as of the note it quotes (else the visit's start), and
 *    each medicine prescribed during a stay as of its own order
 *    (`consultantsOfRecord`, below);
 *  - a lab or imaging report's referring consultant, as of the order.
 * The discharge summary and the final bill name the consultant treating now:
 * they are issued at or after discharge, and a discharged stay's consultant can
 * no longer change, so "now" is their time of issue.
 *
 * `enc` is the encounter as read with `current`, its consultant now, which is
 * returned as is when no change was made after `at`.
 */
export async function consultantAsOf(
  enc: { id: number; consultantId: number },
  at: Date,
  current: Consultant
): Promise<Consultant> {
  const changes = await db
    .select({
      id: consultantTransfer.id,
      fromConsultantId: consultantTransfer.fromConsultantId,
      changedAt: consultantTransfer.changedAt,
    })
    .from(consultantTransfer)
    .where(eq(consultantTransfer.encounterId, enc.id));
  const id = consultantIdAsOf(enc.consultantId, changes, at);
  if (id === current.id) return current;
  return (await db.select().from(consultant).where(eq(consultant.id, id)).then(first)) ?? current;
}

/**
 * `consultantAsOf` for a page that names the consultant of record beside many
 * items of different times: the prescription's medicines during a stay, the
 * patient record's investigations (each as its own report names it). The
 * consultant changes of these encounters are read once, and every consultant
 * they can name once; the returned function is the same rule
 * (`consultantIdAsOf`) for one encounter at one time. Undefined only for an
 * encounter not passed here.
 */
export async function consultantsOfRecord(
  encs: { id: number; consultantId: number }[]
): Promise<(enc: { id: number; consultantId: number }, at: Date) => Consultant | undefined> {
  const encIds = [...new Set(encs.map((e) => e.id))];
  if (encIds.length === 0) return () => undefined;
  const changes = await db
    .select({
      id: consultantTransfer.id,
      encounterId: consultantTransfer.encounterId,
      fromConsultantId: consultantTransfer.fromConsultantId,
      changedAt: consultantTransfer.changedAt,
    })
    .from(consultantTransfer)
    .where(inArray(consultantTransfer.encounterId, encIds));
  const byEncounter = new Map<number, typeof changes>();
  for (const c of changes) byEncounter.set(c.encounterId, [...(byEncounter.get(c.encounterId) ?? []), c]);
  const ids = [...new Set([...encs.map((e) => e.consultantId), ...changes.map((c) => c.fromConsultantId)])];
  const byId = new Map(
    (await db.select().from(consultant).where(inArray(consultant.id, ids))).map((c) => [c.id, c])
  );
  const passed = new Set(encIds);
  return (enc, at) =>
    passed.has(enc.id) ? byId.get(consultantIdAsOf(enc.consultantId, byEncounter.get(enc.id) ?? [], at)) : undefined;
}

/** The free beds a patient can be moved to, grouped by ward in board order. */
export type FreeWard = { id: number; name: string; dailyRate: number; beds: { id: number; bedNumber: string }[] };

/**
 * Vacant beds now, read off the bed board so the two agree on "free": no open
 * occupancy and not reserved, cleaning or under maintenance. Wards with none
 * are left out.
 */
export async function freeBedsByWard(): Promise<FreeWard[]> {
  return (await loadBedBoard())
    .map((w) => ({
      id: w.id,
      name: w.name,
      dailyRate: w.dailyRate,
      beds: w.beds.filter((b) => b.state === "vacant").map((b) => ({ id: b.id, bedNumber: b.bedNumber })),
    }))
    .filter((w) => w.beds.length > 0);
}

/** A consultant a stay may be handed to. */
export type OfferedConsultant = { id: number; name: string; department: string };

/**
 * The consultants a stay may be handed to: every active consultant (0020) who
 * practises an active specialty, their primary or an additional one (the rule
 * bookings use), by primary specialty then name. `tx`: read inside a
 * transaction (the server's check), else the database.
 */
export async function handoverConsultants(
  reader: Pick<typeof db, "select"> = db
): Promise<OfferedConsultant[]> {
  return await reader
    .select({ id: consultant.id, name: consultant.name, department: consultant.department })
    .from(consultant)
    .leftJoin(specialty, eq(specialty.name, consultant.department))
    .where(
      and(
        eq(consultant.active, true),
        or(
          eq(specialty.active, true),
          sql`exists (select 1 from ${consultantSpecialty} cs join "specialty" sp on sp.id = cs.specialty_id
                      where cs.consultant_id = ${consultant.id} and cs.active and sp.active)`
        )
      )
    )
    .orderBy(asc(consultant.department), asc(consultant.name));
}
