"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import {
  admission,
  auditLog,
  bed,
  bedOccupancy,
  bedTransfer,
  consultant,
  consultantTransfer,
  db,
  encounter,
  first,
  patient,
  ward,
} from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { authorize } from "@/lib/auth";
import { landingFor } from "@/lib/access";
import { flash } from "@/lib/flash";
import { isDeadlock, isUniqueViolation } from "@/lib/db/errors";
import {
  bedPlace,
  bedTransferFormRefusal,
  bedTransferRefusal,
  cleanNote,
  consultantChangeFormRefusal,
  consultantChangeRefusal,
} from "@/lib/transfers";
import { handoverConsultants } from "@/lib/stay-movements";

/**
 * Transfers during an inpatient stay (GAP-005, owner decision): moving the
 * patient to another bed, and handing the stay to another consultant. The
 * rules and refusal sentences are in @/lib/transfers; this is where they are
 * enforced, each in one transaction with its audit row.
 */

const ADMITTED: EncounterStatus = "admitted";

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const id = (fd: FormData, key: string) => {
  const n = Number(str(fd, key));
  return Number.isInteger(n) && n > 0 ? n : 0;
};

/** The screen the form was sent from: a same-origin path only, else the role's landing screen (a doctor's is the dashboard). */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(to) ? to : fallback;
}

/** Thrown inside a transaction to roll it back, carrying the sentence to show. */
class Refused extends Error {}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * The stay, locked for the rest of the transaction (SELECT ... FOR UPDATE OF
 * admission, the row discharge, round notes and nursing entries lock or
 * update), with what decides whether it is still open.
 */
async function lockStay(tx: Tx, admissionId: number) {
  return await tx
    .select({
      admissionId: admission.id,
      encounterId: admission.encounterId,
      dischargedAt: admission.dischargedAt,
      status: encounter.status,
      endedAt: encounter.endedAt,
      consultantId: encounter.consultantId,
      patientId: patient.id,
      patientName: patient.name,
    })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(admission.id, admissionId))
    .for("update", { of: admission })
    .then(first);
}

const isOpen = (s: { dischargedAt: Date | null; status: string; endedAt: Date | null }) =>
  !s.dischargedAt && !s.endedAt && s.status === ADMITTED;

/**
 * Move an admitted patient to another bed (nurse, front desk). The form posts
 * the stay, the bed it was opened on (`fromBedId`), the bed chosen
 * (`toBedId`), a reason from BED_TRANSFER_REASONS and an optional note.
 *
 * One transaction: the stay's admission row is locked first, then both beds in
 * ascending id order (so two moves crossing the same beds queue rather than
 * deadlock). Under those locks: the stay must be open, the patient still in
 * `fromBedId` (a second submission of the same move finds them already moved
 * and changes nothing), and the target bed vacant with no open occupancy (a
 * bed another patient took a moment ago is refused). Then the open occupancy
 * is closed and a new one opened at the same instant, the old bed goes to
 * Cleaning (as at discharge) and the new one to Occupied, both conditional on
 * the state just read, and the bed_transfer and audit rows are written.
 */
export async function transferBed(fd: FormData) {
  const user = await authorize(["nurse", "front_desk"]);
  const back = backTo(fd, landingFor(user.role));
  const admissionId = id(fd, "admissionId");
  if (!admissionId) redirect(back);
  const fromBedId = id(fd, "fromBedId");
  const toBedId = id(fd, "toBedId");
  const reason = str(fd, "reason");
  const note = cleanNote(str(fd, "note"));

  const formRefusal = bedTransferFormRefusal({ reason, note, fromBedId, toBedId });
  if (formRefusal) {
    await flash(formRefusal, "error");
    redirect(back);
  }

  const now = new Date();
  let moved: { patientName: string; from: string; to: string };
  try {
    moved = await db.transaction(async (tx) => {
      const stay = await lockStay(tx, admissionId);
      if (!stay) throw new Refused("Not moved. This stay could not be found.");

      const current = await tx
        .select({ occupancyId: bedOccupancy.id, bedId: bedOccupancy.bedId, fromTs: bedOccupancy.fromTs })
        .from(bedOccupancy)
        .where(and(eq(bedOccupancy.admissionId, admissionId), isNull(bedOccupancy.toTs)))
        .then(first);

      // Both beds, locked in ascending id order, with their wards for the record.
      const beds = await tx
        .select({ id: bed.id, status: bed.status, bedNumber: bed.bedNumber, wardName: ward.name })
        .from(bed)
        .innerJoin(ward, eq(ward.id, bed.wardId))
        .where(inArray(bed.id, [...new Set([toBedId, ...(current ? [current.bedId] : [])])]))
        .orderBy(asc(bed.id))
        .for("update", { of: bed });
      const currentBed = current ? (beds.find((b) => b.id === current.bedId) ?? null) : null;
      const targetBed = beds.find((b) => b.id === toBedId) ?? null;

      // The ledger decides whether the target is in use, whatever its flag says.
      const inUse = targetBed
        ? !!(await tx
            .select({ id: bedOccupancy.id })
            .from(bedOccupancy)
            .where(and(eq(bedOccupancy.bedId, toBedId), isNull(bedOccupancy.toTs)))
            .then(first))
        : false;

      const refusal = bedTransferRefusal({
        stayOpen: isOpen(stay),
        currentBed,
        fromBedId,
        toBedId,
        target: targetBed ? { ...targetBed, inUse } : null,
      });
      if (refusal) throw new Refused(refusal);
      // Narrowed by the refusal above.
      const cur = current!;
      const from = bedPlace(currentBed!);
      const to = bedPlace(targetBed!);

      // The move happens now, never before the patient reached this bed.
      const at = now.getTime() < cur.fromTs.getTime() ? cur.fromTs : now;

      const closed = await tx
        .update(bedOccupancy)
        .set({ toTs: at })
        .where(and(eq(bedOccupancy.id, cur.occupancyId), isNull(bedOccupancy.toTs)))
        .returning({ id: bedOccupancy.id });
      if (closed.length !== 1) throw new Refused("Not moved. This stay changed while the move was being made; look at it again.");

      const taken = await tx
        .update(bed)
        .set({ status: "occupied", reservedEncounterId: null, statusNote: null, statusSince: at })
        .where(and(eq(bed.id, toBedId), eq(bed.status, "vacant")))
        .returning({ id: bed.id });
      if (taken.length !== 1) throw new Refused(`Not moved. ${to} is no longer free. Choose another bed.`);

      // The bed the patient left goes to housekeeping, as at discharge.
      await tx
        .update(bed)
        .set({ status: "cleaning", statusNote: null, statusSince: at })
        .where(and(eq(bed.id, cur.bedId), eq(bed.status, "occupied")));

      const [opened] = await tx
        .insert(bedOccupancy)
        .values({ admissionId, bedId: toBedId, fromTs: at, toTs: null })
        .returning({ id: bedOccupancy.id });

      await tx.insert(bedTransfer).values({
        admissionId,
        fromOccupancyId: cur.occupancyId,
        toOccupancyId: opened.id,
        reason,
        note: note || null,
        transferredBy: user.id,
        transferredAt: at,
      });

      // Written here rather than through recordAudit() so the audit row is part
      // of this transaction; the row matches what recordAudit() writes.
      await tx.insert(auditLog).values({
        at,
        userId: user.id,
        entity: "admission",
        entityId: admissionId,
        patientId: stay.patientId,
        action: "transferred",
        summary: `Moved from ${from} to ${to}`,
        changes: [{ field: "Bed", from, to }],
        reason: note ? `${reason}. ${note}` : reason,
      });

      return { patientName: stay.patientName, from, to };
    });
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    // Crossed with another move or admission into the same beds and lost, or
    // the bed's one open occupancy was taken a moment ago: nothing was written.
    if (isDeadlock(e) || isUniqueViolation(e)) {
      await flash("Not moved. That bed was taken at the same moment. Choose another bed.", "error");
      redirect(back);
    }
    throw e;
  }

  // The charts, the bed board, the patient record, census and billing all change.
  revalidatePath("/", "layout");
  await flash(`${moved.patientName} moved to ${moved.to}. ${moved.from} is with housekeeping for cleaning.`);
  // From a bed's page, on to the patient's new bed; from a chart, back to it.
  redirect(/^\/beds\/\d+$/.test(back) ? `/beds/${toBedId}` : back);
}

/**
 * Hand an admitted patient to another treating consultant (doctor). The form
 * posts the stay, the consultant it was opened with (`fromConsultantId`), the
 * consultant chosen (`toConsultantId`), a reason from
 * CONSULTANT_CHANGE_REASONS and an optional note.
 *
 * One transaction: the stay's admission row is locked, then its encounter row
 * (the order discharge takes them in). Under those locks the stay must be
 * open, the treating consultant still the one the form was opened with (so the
 * same change sent twice changes it once), and the new one a consultant in an
 * active specialty. `encounter.consultant_id` moves in a conditional update,
 * and the consultant_transfer and audit rows are written with it.
 *
 * The stay keeps its specialty (`encounter.department`): a hand-over changes
 * who treats the patient, not what the stay is filed, charged and templated
 * under, even when the new consultant's primary specialty is another one
 * (Specialty EMR; deliberate, unchanged).
 */
export async function changeConsultant(fd: FormData) {
  const user = await authorize(["doctor"], "changeConsultant");
  const back = backTo(fd, landingFor(user.role));
  const admissionId = id(fd, "admissionId");
  if (!admissionId) redirect(back);
  const fromConsultantId = id(fd, "fromConsultantId");
  const toConsultantId = id(fd, "toConsultantId");
  const reason = str(fd, "reason");
  const note = cleanNote(str(fd, "note"));

  const formRefusal = consultantChangeFormRefusal({ reason, note, fromConsultantId, toConsultantId });
  if (formRefusal) {
    await flash(formRefusal, "error");
    redirect(back);
  }

  const now = new Date();
  let changed: { to: string };
  try {
    changed = await db.transaction(async (tx) => {
      const stay = await lockStay(tx, admissionId);
      if (!stay) throw new Refused("Not changed. This stay could not be found.");
      const enc = await tx
        .select({ consultantId: encounter.consultantId })
        .from(encounter)
        .where(eq(encounter.id, stay.encounterId))
        .for("update")
        .then(first);
      if (!enc) throw new Refused("Not changed. This stay could not be found.");

      const people = await tx
        .select({ id: consultant.id, name: consultant.name, department: consultant.department })
        .from(consultant)
        .where(inArray(consultant.id, [enc.consultantId, toConsultantId]));
      const current = people.find((p) => p.id === enc.consultantId);
      if (!current) throw new Refused("Not changed. This stay could not be found.");
      const offered = (await handoverConsultants(tx)).find((c) => c.id === toConsultantId) ?? null;

      const refusal = consultantChangeRefusal({
        stayOpen: isOpen(stay),
        current,
        fromConsultantId,
        toConsultantId,
        target: offered,
      });
      if (refusal) throw new Refused(refusal);
      const next = offered!;

      const moved = await tx
        .update(encounter)
        .set({ consultantId: next.id })
        .where(and(eq(encounter.id, stay.encounterId), eq(encounter.consultantId, current.id)))
        .returning({ id: encounter.id });
      if (moved.length !== 1) throw new Refused("Not changed. This stay changed while the change was being made; look at it again.");

      await tx.insert(consultantTransfer).values({
        encounterId: stay.encounterId,
        admissionId,
        fromConsultantId: current.id,
        toConsultantId: next.id,
        reason,
        note: note || null,
        changedBy: user.id,
        changedAt: now,
      });

      const was = `${current.name} · ${current.department}`;
      const becomes = `${next.name} · ${next.department}`;
      // Written here rather than through recordAudit() so the audit row is part
      // of this transaction; the row matches what recordAudit() writes.
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "admission",
        entityId: admissionId,
        patientId: stay.patientId,
        action: "consultant_changed",
        summary: `Treating consultant changed from ${current.name} to ${next.name}`,
        changes: [{ field: "Treating consultant", from: was, to: becomes }],
        reason: note ? `${reason}. ${note}` : reason,
      });

      return { to: next.name };
    });
  } catch (e) {
    if (e instanceof Refused) {
      await flash(e.message, "error");
      redirect(back);
    }
    if (isDeadlock(e)) {
      await flash("Not changed. The stay was being changed at the same moment; look at it again.", "error");
      redirect(back);
    }
    throw e;
  }

  revalidatePath("/", "layout");
  await flash(`${changed.to} is now the treating consultant.`);
  redirect(back);
}
