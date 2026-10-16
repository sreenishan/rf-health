import { BED_TRANSFER_REASONS, CONSULTANT_CHANGE_REASONS } from "@/lib/constants";

/**
 * Transfers during an inpatient stay (GAP-005, owner decision, 15 Oct 2026).
 *
 * - Bed move: a nurse or the front desk moves an admitted patient to another
 *   FREE (vacant) bed in any ward, with a reason from BED_TRANSFER_REASONS and
 *   an optional note. The old bed goes to Cleaning, as at discharge; the new
 *   one is Occupied. The stay's open occupancy is closed and a new one opens
 *   at the same instant.
 * - Treating consultant: a doctor hands the stay to another consultant, with a
 *   reason from CONSULTANT_CHANGE_REASONS and an optional note.
 *
 * Both only while the stay is open (admitted, not discharged), each audited and
 * kept as history (bed_transfer, consultant_transfer). Room rent never gains a
 * day from a move: see @/lib/room-rent.
 *
 * The refusal sentences are decided here, from facts the server action reads
 * under its locks (transferBed and changeConsultant in
 * src/app/actions/transfers.ts), so the action and the pure spec agree. Pure:
 * no database and no server-only imports.
 */

/** The longest note kept with a move or a change. A longer one is refused, never cut. */
export const TRANSFER_NOTE_MAX = 300;

export function isBedTransferReason(reason: string): boolean {
  return (BED_TRANSFER_REASONS as readonly string[]).includes(reason);
}

export function isConsultantChangeReason(reason: string): boolean {
  return (CONSULTANT_CHANGE_REASONS as readonly string[]).includes(reason);
}

/** A note as it is kept: whitespace runs folded to one space, trimmed. */
export function cleanNote(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** What the form sent, checked before anything is read. Null when it may go on. */
export function bedTransferFormRefusal(f: { reason: string; note: string; fromBedId: number; toBedId: number }): string | null {
  if (!isBedTransferReason(f.reason)) return "Not moved. Choose why the patient is being moved.";
  if (!(f.toBedId > 0)) return "Not moved. Choose the bed to move the patient to.";
  if (!(f.fromBedId > 0)) return "Not moved. Open the patient's chart again and choose the new bed there.";
  if (f.toBedId === f.fromBedId) return "Not moved. Choose a bed other than the one the patient is in.";
  if (f.note.length > TRANSFER_NOTE_MAX) return `Not moved. Keep the note to ${TRANSFER_NOTE_MAX} characters.`;
  return null;
}

/** "General Ward · G-03": how a bed is named in a move. */
export function bedPlace(b: { wardName: string; bedNumber: string }): string {
  return `${b.wardName} · ${b.bedNumber}`;
}

/** Bed states, as `bed.status` holds them. Only a vacant bed takes a patient. */
const BED_STATE_WORD: Record<string, string> = {
  occupied: "occupied",
  reserved: "reserved for an admission",
  cleaning: "being cleaned",
  maintenance: "under maintenance",
};

/**
 * The move, decided under the stay's and both beds' locks. Null when the
 * patient may be moved.
 *
 * `currentBed` is the bed of the stay's open occupancy now; `fromBedId` is the
 * bed the form was opened on. When they differ the patient has already been
 * moved (a second click, another tab, another nurse), so nothing is moved
 * again. `target.inUse` is an open occupancy on the target bed, whatever its
 * flag says: the ledger, not `bed.status`, decides whether someone is in it.
 */
export function bedTransferRefusal(f: {
  stayOpen: boolean;
  currentBed: { id: number; wardName: string; bedNumber: string } | null;
  fromBedId: number;
  toBedId: number;
  target: { status: string; inUse: boolean; wardName: string; bedNumber: string } | null;
}): string | null {
  if (!f.stayOpen) return "Not moved. This stay has ended (the patient is discharged), so there is no bed to move from.";
  if (!f.currentBed) return "Not moved. No bed is recorded for this stay, so there is nothing to move from.";
  if (f.currentBed.id !== f.fromBedId) {
    return `Not moved. The patient is no longer in that bed: they are now in ${bedPlace(f.currentBed)}. Nothing was changed.`;
  }
  if (f.toBedId === f.currentBed.id) return "Not moved. Choose a bed other than the one the patient is in.";
  if (!f.target) return "Not moved. That bed was not found. Choose another.";
  if (f.target.inUse || f.target.status !== "vacant") {
    const state = f.target.inUse ? "occupied" : (BED_STATE_WORD[f.target.status] ?? f.target.status);
    return `Not moved. ${bedPlace(f.target)} is no longer free (${state}). Choose another bed.`;
  }
  return null;
}

/** What the form sent, checked before anything is read. Null when it may go on. */
export function consultantChangeFormRefusal(f: {
  reason: string;
  note: string;
  fromConsultantId: number;
  toConsultantId: number;
}): string | null {
  if (!isConsultantChangeReason(f.reason)) return "Not changed. Choose why the consultant is changing.";
  if (!(f.toConsultantId > 0)) return "Not changed. Choose the consultant taking over.";
  if (!(f.fromConsultantId > 0)) return "Not changed. Open the patient's chart again and choose the consultant there.";
  if (f.toConsultantId === f.fromConsultantId) return "Not changed. That consultant is already treating this patient.";
  if (f.note.length > TRANSFER_NOTE_MAX) return `Not changed. Keep the note to ${TRANSFER_NOTE_MAX} characters.`;
  return null;
}

/**
 * The change, decided under the stay's and the encounter's locks. Null when it
 * may be made. `current` is the treating consultant now; `fromConsultantId`
 * the one the form was opened with: when they differ, someone changed it in
 * the meantime (or this is the same change sent twice), so nothing is changed.
 * `target` is null when the consultant chosen is not one a stay can be handed
 * to (not on the roster, or in a specialty no longer active).
 */
export function consultantChangeRefusal(f: {
  stayOpen: boolean;
  current: { id: number; name: string };
  fromConsultantId: number;
  toConsultantId: number;
  target: { id: number; name: string } | null;
}): string | null {
  if (!f.stayOpen) return "Not changed. This stay has ended (the patient is discharged), so its consultant can no longer change.";
  if (f.current.id !== f.fromConsultantId) {
    return `Not changed. The treating consultant is now ${f.current.name}, changed since this chart was opened. Nothing was changed.`;
  }
  if (f.toConsultantId === f.current.id) return `Not changed. ${f.current.name} is already treating this patient.`;
  if (!f.target) return "Not changed. Choose a consultant from the list.";
  return null;
}

/**
 * The consultant of record on an encounter AS OF `at`: who was treating the
 * patient at that moment. A document names the consultant as of its own time
 * (a prescription as of its note, a lab or imaging report as of its order), so
 * a later change of treating consultant never re-attributes what was already
 * issued. `currentId` is `encounter.consultant_id` (the consultant now);
 * `changes` are the encounter's consultant_transfer rows, in any order, each
 * keeping who it was before. The consultant at `at` is the one the first change
 * made after `at` handed over from; with no change after `at`, the consultant
 * now. Right for any number of changes. The database readers are
 * `consultantAsOf` (one document) and `consultantsOfRecord` (many items) in
 * @/lib/stay-movements.
 */
export function consultantIdAsOf(
  currentId: number,
  changes: { id: number; fromConsultantId: number; changedAt: Date }[],
  at: Date
): number {
  let next: (typeof changes)[number] | null = null;
  for (const c of changes) {
    const t = c.changedAt.getTime();
    if (t <= at.getTime()) continue;
    if (!next || t < next.changedAt.getTime() || (t === next.changedAt.getTime() && c.id < next.id)) next = c;
  }
  return next ? next.fromConsultantId : currentId;
}
