import { expect, test } from "@playwright/test";
import { roomRentBlocks, type StaySegment } from "../src/lib/room-rent";
import { bedDays, splitRoomRent } from "../src/lib/money";
import {
  TRANSFER_NOTE_MAX,
  bedTransferFormRefusal,
  bedTransferRefusal,
  cleanNote,
  consultantChangeFormRefusal,
  consultantChangeRefusal,
  isBedTransferReason,
  isConsultantChangeReason,
} from "../src/lib/transfers";
import { BED_TRANSFER_REASONS, CONSULTANT_CHANGE_REASONS, PAYERS, WARDS } from "../src/lib/constants";
import { ACTION_ROLES, canAct } from "../src/lib/action-roles";

/**
 * Transfers during a stay (GAP-005, owner decision), checked without a
 * browser: the room-rent block rule (src/lib/room-rent.ts) and the refusal
 * rules of a bed move and a consultant change (src/lib/transfers.ts). The
 * screens and the server actions are driven in transfers.spec.ts.
 */

const H = 3_600_000;
const T0 = new Date("2026-10-10T09:30:00+05:30").getTime();
const at = (hours: number) => new Date(T0 + hours * H);

type W = { id: number; name: string; dailyRate: number };
const GENERAL: W = { id: 1, name: "General Ward", dailyRate: WARDS[0].dailyRate };
const SEMI: W = { id: 2, name: "Semi-Private", dailyRate: WARDS[1].dailyRate };
const PRIVATE: W = { id: 3, name: "Private", dailyRate: WARDS[2].dailyRate };
const ICU: W = { id: 4, name: "ICU", dailyRate: WARDS[3].dailyRate };

const seg = (occupancyId: number, ward: W, from: number, to: number | null): StaySegment<W> => ({
  occupancyId,
  ward,
  fromTs: at(from),
  toTs: to === null ? null : at(to),
});

/** Each block's ward name, in order. */
const wards = (blocks: { ward: W }[]) => blocks.map((b) => b.ward.name);

test.describe("room rent: 24-hour blocks from admission, each at its majority ward", () => {
  test("one occupancy: the days, ward and source ids are exactly as before", () => {
    for (const [hours, days] of [
      [0, 1],
      [0.5, 1],
      [24, 1],
      [24.01, 2],
      [71, 3],
      [72, 3],
    ] as const) {
      const blocks = roomRentBlocks([seg(41, PRIVATE, 0, hours)], at(999));
      expect(blocks.length, `${hours} h`).toBe(days);
      expect(blocks.length).toBe(bedDays(at(0), at(hours)));
      // "<occupancy>:<i>", the id bed-days were always posted under.
      expect(blocks.map((b) => b.sourceId)).toEqual(Array.from({ length: days }, (_, i) => `41:${i}`));
      expect(new Set(wards(blocks))).toEqual(new Set(["Private"]));
    }
    // Still in the bed: counted to `openEnd` (now, or the discharge time).
    const open = roomRentBlocks([seg(7, GENERAL, 0, null)], at(50));
    expect(open.map((b) => b.sourceId)).toEqual(["7:0", "7:1", "7:2"]);
    expect(open[2].end).toEqual(at(50));
  });

  test("a move within a block never adds a day; the block goes to the ward with most of it", () => {
    // Same-day move: 2 h in General, then 18 h in Private, discharged at 20 h.
    const sameDay = roomRentBlocks([seg(10, GENERAL, 0, 2), seg(11, PRIVATE, 2, 20)], at(999));
    expect(sameDay.length).toBe(1);
    expect(sameDay.length).toBe(bedDays(at(0), at(20)));
    expect(wards(sameDay)).toEqual(["Private"]);
    expect(sameDay[0].sourceId).toBe("10:0");

    // Moved in the last 3 hours of the second block: block 1 stays General.
    const late = roomRentBlocks([seg(10, GENERAL, 0, 45), seg(11, PRIVATE, 45, 60)], at(999));
    expect(late.length).toBe(3);
    expect(wards(late)).toEqual(["General Ward", "General Ward", "Private"]);

    // Moved at 30 h: block 1 has 6 h General, 18 h Private.
    const mid = roomRentBlocks([seg(10, GENERAL, 0, 30), seg(11, PRIVATE, 30, 60)], at(999));
    expect(wards(mid)).toEqual(["General Ward", "Private", "Private"]);
    // Every block is keyed by the FIRST occupancy, never the later one.
    expect(mid.map((b) => b.sourceId)).toEqual(["10:0", "10:1", "10:2"]);
  });

  test("a move exactly at a block boundary", () => {
    const blocks = roomRentBlocks([seg(20, GENERAL, 0, 24), seg(21, ICU, 24, 40)], at(999));
    expect(blocks.length).toBe(2);
    expect(wards(blocks)).toEqual(["General Ward", "ICU"]);
    expect(blocks[0].end).toEqual(at(24));
    expect(blocks[1].start).toEqual(at(24));
  });

  test("three wards in one block, and a return to the first ward", () => {
    const three = roomRentBlocks(
      [seg(30, GENERAL, 0, 5), seg(31, SEMI, 5, 15), seg(32, PRIVATE, 15, 24)],
      at(999)
    );
    expect(three.length).toBe(1);
    expect(wards(three)).toEqual(["Semi-Private"]); // 5 h, 10 h, 9 h

    // General 6 h + 12 h against Private 6 h: time is summed per ward.
    const back = roomRentBlocks([seg(40, GENERAL, 0, 6), seg(41, PRIVATE, 6, 12), seg(42, GENERAL, 12, 24)], at(999));
    expect(wards(back)).toEqual(["General Ward"]);

    // Four wards over three days, with an open last occupancy counted to now.
    const long = roomRentBlocks(
      [seg(50, ICU, 0, 20), seg(51, PRIVATE, 20, 40), seg(52, SEMI, 40, 52), seg(53, GENERAL, 52, null)],
      at(70)
    );
    expect(long.length).toBe(bedDays(at(0), at(70)));
    expect(wards(long)).toEqual(["ICU", "Private", "General Ward"]);
  });

  test("an exact tie goes to the ward occupied at the end of the block", () => {
    const tie = roomRentBlocks([seg(60, PRIVATE, 0, 12), seg(61, GENERAL, 12, 24)], at(999));
    expect(wards(tie)).toEqual(["General Ward"]);
    // The other way round as well: never by rate.
    const tie2 = roomRentBlocks([seg(60, GENERAL, 0, 12), seg(61, PRIVATE, 12, 24)], at(999));
    expect(wards(tie2)).toEqual(["Private"]);
    // A tie in a last, partial block: 3 h each before discharge at 30 h.
    const partial = roomRentBlocks([seg(62, SEMI, 0, 27), seg(63, ICU, 27, 30)], at(999));
    expect(wards(partial)).toEqual(["Semi-Private", "ICU"]);
    // Tied for the most among three: the tied ward occupied latest in the block.
    const three = roomRentBlocks([seg(64, GENERAL, 0, 10), seg(65, PRIVATE, 10, 20), seg(66, SEMI, 20, 24)], at(999));
    expect(wards(three)).toEqual(["Private"]);
  });

  test("occupancies given out of order are read in time order; the first occupancy keys the stay", () => {
    const blocks = roomRentBlocks([seg(9, PRIVATE, 30, 50), seg(8, GENERAL, 0, 30)], at(999));
    expect(blocks.map((b) => b.sourceId)).toEqual(["8:0", "8:1", "8:2"]);
    expect(wards(blocks)).toEqual(["General Ward", "Private", "Private"]);
    expect(roomRentBlocks([], at(1))).toEqual([]);
  });

  test("the payer's room-rent cap and differential apply to each block at its own ward's rate", () => {
    const tpa = PAYERS[1]; // covers room rent at the Semi-Private rate
    const blocks = roomRentBlocks([seg(70, PRIVATE, 0, 30), seg(71, SEMI, 30, 72)], at(999));
    expect(wards(blocks)).toEqual(["Private", "Semi-Private", "Semi-Private"]);
    const split = blocks.map((b) => splitRoomRent(b.ward.dailyRate, tpa.copayPercent, tpa.coveredRoomRate));
    expect(split.map((s) => s.differential)).toEqual([PRIVATE.dailyRate - tpa.coveredRoomRate, 0, 0]);
    for (const [i, s] of split.entries()) expect(s.payerShare + s.patientShare).toBe(blocks[i].ward.dailyRate);
  });
});

test.describe("bed move and consultant change: who, and when they are refused", () => {
  test("roles: a bed move by nurses and the front desk, a consultant change by doctors", () => {
    expect([...ACTION_ROLES.transferBed].sort()).toEqual(["front_desk", "nurse"]);
    expect([...ACTION_ROLES.changeConsultant]).toEqual(["doctor"]);
    for (const role of ["doctor", "billing", "lab", "radiology", "pharmacy", "insurance", "mrd"]) {
      expect(canAct(role, "transferBed"), role).toBe(false);
    }
    for (const role of ["nurse", "front_desk", "billing", "lab"]) expect(canAct(role, "changeConsultant"), role).toBe(false);
    expect(canAct("admin", "transferBed")).toBe(true);
  });

  test("reasons come from the fixed lists; the note is folded and capped", () => {
    for (const r of BED_TRANSFER_REASONS) expect(isBedTransferReason(r)).toBe(true);
    for (const r of CONSULTANT_CHANGE_REASONS) expect(isConsultantChangeReason(r)).toBe(true);
    expect(isBedTransferReason("Patient wanted a window")).toBe(false);
    expect(isBedTransferReason(CONSULTANT_CHANGE_REASONS[0])).toBe(false);
    expect(isConsultantChangeReason(BED_TRANSFER_REASONS[0])).toBe(false);
    expect(cleanNote("  needs   oxygen\n point ")).toBe("needs oxygen point");

    const ok = { reason: BED_TRANSFER_REASONS[0], note: "", fromBedId: 4, toBedId: 9 };
    expect(bedTransferFormRefusal(ok)).toBeNull();
    expect(bedTransferFormRefusal({ ...ok, reason: "" })).toBe("Not moved. Choose why the patient is being moved.");
    expect(bedTransferFormRefusal({ ...ok, toBedId: 0 })).toBe("Not moved. Choose the bed to move the patient to.");
    expect(bedTransferFormRefusal({ ...ok, toBedId: 4 })).toBe("Not moved. Choose a bed other than the one the patient is in.");
    expect(bedTransferFormRefusal({ ...ok, note: "x".repeat(TRANSFER_NOTE_MAX) })).toBeNull();
    expect(bedTransferFormRefusal({ ...ok, note: "x".repeat(TRANSFER_NOTE_MAX + 1) })).toBe(
      `Not moved. Keep the note to ${TRANSFER_NOTE_MAX} characters.`
    );

    const change = { reason: CONSULTANT_CHANGE_REASONS[1], note: "", fromConsultantId: 2, toConsultantId: 5 };
    expect(consultantChangeFormRefusal(change)).toBeNull();
    expect(consultantChangeFormRefusal({ ...change, reason: BED_TRANSFER_REASONS[0] })).toBe(
      "Not changed. Choose why the consultant is changing."
    );
    expect(consultantChangeFormRefusal({ ...change, toConsultantId: 2 })).toBe(
      "Not changed. That consultant is already treating this patient."
    );
    expect(consultantChangeFormRefusal({ ...change, toConsultantId: 0 })).toBe("Not changed. Choose the consultant taking over.");
  });

  test("a bed move: open stay, the patient still in the bed the form was opened on, a vacant target", () => {
    const cur = { id: 4, wardName: "General Ward", bedNumber: "G-04" };
    const free = { status: "vacant", inUse: false, wardName: "Private", bedNumber: "P-02" };
    const base = { stayOpen: true, currentBed: cur, fromBedId: 4, toBedId: 9, target: free };
    expect(bedTransferRefusal(base)).toBeNull();
    expect(bedTransferRefusal({ ...base, stayOpen: false })).toMatch(/^Not moved\. This stay has ended/);
    expect(bedTransferRefusal({ ...base, currentBed: null })).toMatch(/^Not moved\. No bed is recorded/);
    // Sent twice: the second finds the patient already in the new bed and moves nothing.
    expect(bedTransferRefusal({ ...base, currentBed: { id: 9, wardName: "Private", bedNumber: "P-02" } })).toBe(
      "Not moved. The patient is no longer in that bed: they are now in Private · P-02. Nothing was changed."
    );
    expect(bedTransferRefusal({ ...base, toBedId: 4 })).toBe("Not moved. Choose a bed other than the one the patient is in.");
    expect(bedTransferRefusal({ ...base, target: null })).toBe("Not moved. That bed was not found. Choose another.");
    // Taken a moment ago: the ledger says so whatever the flag says.
    expect(bedTransferRefusal({ ...base, target: { ...free, inUse: true } })).toBe(
      "Not moved. Private · P-02 is no longer free (occupied). Choose another bed."
    );
    for (const [status, word] of [
      ["occupied", "occupied"],
      ["reserved", "reserved for an admission"],
      ["cleaning", "being cleaned"],
      ["maintenance", "under maintenance"],
    ]) {
      expect(bedTransferRefusal({ ...base, target: { ...free, status } })).toBe(
        `Not moved. Private · P-02 is no longer free (${word}). Choose another bed.`
      );
    }
  });

  test("a consultant change: open stay, unchanged since the chart was opened, a real change to a listed consultant", () => {
    const base = {
      stayOpen: true,
      current: { id: 2, name: "Dr. Kavitha Raman" },
      fromConsultantId: 2,
      toConsultantId: 5,
      target: { id: 5, name: "Dr. Arun Prakash" },
    };
    expect(consultantChangeRefusal(base)).toBeNull();
    expect(consultantChangeRefusal({ ...base, stayOpen: false })).toMatch(/^Not changed\. This stay has ended/);
    // Sent twice: the second finds the new consultant in place and changes nothing.
    expect(consultantChangeRefusal({ ...base, current: { id: 5, name: "Dr. Arun Prakash" } })).toBe(
      "Not changed. The treating consultant is now Dr. Arun Prakash, changed since this chart was opened. Nothing was changed."
    );
    expect(consultantChangeRefusal({ ...base, toConsultantId: 2 })).toBe("Not changed. Dr. Kavitha Raman is already treating this patient.");
    expect(consultantChangeRefusal({ ...base, target: null })).toBe("Not changed. Choose a consultant from the list.");
  });
});
