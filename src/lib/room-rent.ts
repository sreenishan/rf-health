import { bedDays } from "@/lib/money";

/**
 * Room rent of one inpatient stay (owner decision, GAP-005, 15 Oct 2026).
 *
 * A bed move never adds days. The stay is counted exactly as it always was:
 * `bedDays(admittedAt, end)`, whole 24-hour blocks from the moment of
 * admission, at least one. Each block is charged at the daily rate of the ward
 * the patient spent the most time in within that block. On an exact tie, the
 * ward the patient was in at the end of the block: among the wards tied for the
 * most time, the one occupied latest in the block.
 *
 * The stay's last block ends at discharge (or now, for a stay still open), so a
 * move in the last, partial block is weighed against the time actually spent.
 *
 * Every block is keyed `<first occupancy id>:<block index>` (0-based). For a
 * stay with one occupancy that is exactly the id bed-days were always posted
 * under, so nothing already posted is derived again; a block already posted is
 * never priced again (the posting ledger skips it). So a block is posted only
 * once it can no longer change: its 24 hours are up, or the patient has been
 * discharged (`blockRunning`). Until then the running bill shows it at its
 * ward so far.
 *
 * Pure: no database, so the billing derivation and a pure spec decide the same
 * way.
 */

const BLOCK_MS = 86_400_000;

/** One bed occupancy of the stay, with the ward its bed is in. */
export type StaySegment<W extends { id: number }> = {
  occupancyId: number;
  fromTs: Date;
  /** Null while the patient is still in this bed. */
  toTs: Date | null;
  ward: W;
};

/** One 24-hour block of the stay, and the ward it is charged at. */
export type RoomRentBlock<W extends { id: number }> = {
  /** `<first occupancy id>:<index>`: the bed-day posting's source id. */
  sourceId: string;
  /** 0-based block index; "Day index + 1" on the bill. */
  index: number;
  start: Date;
  /** The block's end: 24 hours after its start, or the stay's end for the last block. */
  end: Date;
  ward: W;
};

/**
 * The stay's room-rent blocks. `openEnd` is where an occupancy still open ends
 * for this reckoning: the discharge time, else now.
 */
export function roomRentBlocks<W extends { id: number }>(
  segments: StaySegment<W>[],
  openEnd: Date
): RoomRentBlock<W>[] {
  if (segments.length === 0) return [];
  const order = [...segments].sort(
    (a, b) => a.fromTs.getTime() - b.fromTs.getTime() || a.occupancyId - b.occupancyId
  );
  const first = order[0];
  const admittedAt = first.fromTs.getTime();
  // An occupancy never ends before it began (a clock that stepped back).
  const endOf = (s: StaySegment<W>) => Math.max(s.fromTs.getTime(), (s.toTs ?? openEnd).getTime());
  const stayEnd = Math.max(...order.map(endOf));
  const days = bedDays(new Date(admittedAt), new Date(stayEnd));

  const blocks: RoomRentBlock<W>[] = [];
  for (let i = 0; i < days; i++) {
    const start = admittedAt + i * BLOCK_MS;
    const end = Math.max(start, Math.min(start + BLOCK_MS, stayEnd));
    blocks.push({
      sourceId: `${first.occupancyId}:${i}`,
      index: i,
      start: new Date(start),
      end: new Date(end),
      ward: wardOfBlock(order, endOf, start, end),
    });
  }
  return blocks;
}

/**
 * Is this block still running? The stay is open (no discharge) and the block's
 * 24 hours are not yet up, so a move later in the block can still change the
 * ward it is charged at. Such a block is listed on the running bill at its ward
 * so far, but it is not posted: a posted block is never priced again. It can be
 * posted once its 24 hours are up, or once the patient is discharged (the
 * discharge ends the stay's last block).
 */
export function blockRunning(block: { start: Date }, dischargedAt: Date | null, now: Date): boolean {
  return dischargedAt === null && block.start.getTime() + BLOCK_MS > now.getTime();
}

/**
 * The ward a block is charged at: the most time in the block, ties to the ward
 * occupied latest in it. A block of no length (a stay discharged the moment it
 * began) is charged at the ward the patient was in at its start.
 */
function wardOfBlock<W extends { id: number }>(
  order: StaySegment<W>[],
  endOf: (s: StaySegment<W>) => number,
  start: number,
  end: number
): W {
  const time = new Map<number, number>();
  const latest = new Map<number, number>();
  const ward = new Map<number, W>();
  for (const s of order) {
    const from = Math.max(s.fromTs.getTime(), start);
    const to = Math.min(endOf(s), end);
    if (to <= from) continue;
    ward.set(s.ward.id, s.ward);
    time.set(s.ward.id, (time.get(s.ward.id) ?? 0) + (to - from));
    latest.set(s.ward.id, Math.max(latest.get(s.ward.id) ?? 0, to));
  }
  if (ward.size === 0) {
    const at = [...order].reverse().find((s) => s.fromTs.getTime() <= start) ?? order[0];
    return at.ward;
  }
  let best: number | null = null;
  for (const id of ward.keys()) {
    if (best === null) {
      best = id;
      continue;
    }
    const t = time.get(id)!;
    const bt = time.get(best)!;
    if (t > bt || (t === bt && latest.get(id)! > latest.get(best)!)) best = id;
  }
  return ward.get(best!)!;
}
