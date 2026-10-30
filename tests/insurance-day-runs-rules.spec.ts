import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { dayBlocks, dayOf, MIN_RUN, type DayBlock, type DayLine } from "../src/app/(app)/insurance/_lib/day-runs";

/**
 * UI-52 (UI review, Low, "Ready"; Wave 6 track 3), checked without a server:
 * on the pre-authorisation screen's Bill So Far, consecutive room-rent days
 * are one row per run ("Room Rent · ICU Room · Days 1-17", 17 at the day's
 * rate, the run's total), expandable to the days themselves. On this screen
 * only: the billing screen's ledgers and the printed bill stay one line per
 * day.
 *
 * - The rule (src/app/(app)/insurance/_lib/day-runs.ts): what folds into a run
 *   and what never does, the run's figures, and that every line is kept, in
 *   its order.
 * - The day line it reads is the one src/lib/billing.ts writes.
 * - The wiring: the pre-authorisation screen folds its posted and its accrued
 *   lines, never a reversed line or a reversal entry; the claim screen, the
 *   billing screen and the printed bill do not fold at all.
 * - The control (src/app/(app)/insurance/_lib/day-run-rows.tsx): a plain
 *   button with aria-expanded and aria-controls naming the days' tbody, which
 *   starts hidden (also in the server HTML).
 *
 * The screen itself is driven in tests/insurance-day-runs.spec.ts.
 */

const REPO = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(REPO, file), "utf8");

type Line = DayLine & { id: number };
let nextId = 1;
/** A room-rent day, as src/lib/billing.ts describes one. */
const day = (ward: string, n: number, rate: number): Line => ({
  id: nextId++,
  description: `Room Rent · ${ward} · Day ${n}`,
  qty: 1,
  rate,
  amount: rate,
});
const other = (description: string, amount: number, qty = 1): Line => ({
  id: nextId++,
  description,
  qty,
  rate: amount / qty,
  amount,
});
const days = (ward: string, from: number, to: number, rate: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => day(ward, from + i, rate));

/** The blocks as kinds and sizes: "run:17", "lines:2". */
const shape = <T,>(blocks: DayBlock<T>[]) =>
  blocks.map((b) => (b.kind === "run" ? `run:${b.run.days}` : `lines:${b.items.length}`));
/** Every line of the blocks, in order. */
const flat = <T,>(blocks: DayBlock<T>[]) => blocks.flatMap((b) => (b.kind === "run" ? b.run.items : b.items));

test("seventeen ICU days are one run: its label, days, rate and total", () => {
  const lines = days("ICU Room", 1, 17, 19_500);
  const blocks = dayBlocks(lines);
  expect(shape(blocks)).toEqual(["run:17"]);
  const run = blocks[0].kind === "run" ? blocks[0].run : null;
  expect(run?.label).toBe("Room Rent · ICU Room · Days 1-17");
  expect(run?.days).toBe(17);
  expect(run?.rate).toBe(19_500);
  expect(run?.amount).toBe(17 * 19_500);
  expect(run?.items).toEqual(lines);
});

test(`fewer than ${MIN_RUN} days stay as lines: two rows push nothing apart`, () => {
  expect(MIN_RUN).toBe(3);
  expect(shape(dayBlocks(days("General Ward", 1, 2, 1_500)))).toEqual(["lines:2"]);
  expect(shape(dayBlocks(days("General Ward", 1, 3, 1_500)))).toEqual(["run:3"]);
});

test("a bed move, a gap in the days or a change of rate starts a new run", () => {
  // A move: each ward's days are their own run, numbered as the stay counts them.
  const moved = dayBlocks([...days("General Ward", 1, 3, 1_500), ...days("Private Room", 4, 7, 4_000)]);
  expect(shape(moved)).toEqual(["run:3", "run:4"]);
  expect(moved.map((b) => (b.kind === "run" ? b.run.label : ""))).toEqual([
    "Room Rent · General Ward · Days 1-3",
    "Room Rent · Private Room · Days 4-7",
  ]);

  // A day missing from the bill (Day 4): two runs, never one that hides it.
  const gap = dayBlocks([...days("ICU Room", 1, 3, 19_500), ...days("ICU Room", 5, 8, 19_500)]);
  expect(shape(gap)).toEqual(["run:3", "run:4"]);
  expect(gap[1].kind === "run" && gap[1].run.label).toBe("Room Rent · ICU Room · Days 5-8");

  // The same ward at another rate (a tariff change): the run's rate is every day's rate.
  const repriced = dayBlocks([...days("ICU Room", 1, 3, 19_500), ...days("ICU Room", 4, 6, 21_000)]);
  expect(shape(repriced)).toEqual(["run:3", "run:3"]);
  expect(repriced.map((b) => (b.kind === "run" ? b.run.rate : 0))).toEqual([19_500, 21_000]);
});

test("anything that is not one room-rent day stays a line of its own, in place", () => {
  const seeded = other("ICU Room · Bed 3", 5 * 19_500, 5); // the demo's one line for a whole stay
  const twoDays = { ...day("ICU Room", 4, 19_500), qty: 2, amount: 39_000 };
  const lab = other("Complete Blood Count", 350);
  const lines = [seeded, ...days("ICU Room", 1, 3, 19_500), lab, twoDays, ...days("ICU Room", 5, 7, 19_500)];
  const blocks = dayBlocks(lines);
  expect(shape(blocks)).toEqual(["lines:1", "run:3", "lines:2", "run:3"]);
  expect(flat(blocks), "every line kept, in its order").toEqual(lines);
});

test("a line the caller holds back (a reversed charge, a reversal entry) is never folded away", () => {
  const lines = days("General Ward", 1, 6, 1_500);
  const reversed = new Set([lines[2].id]);
  const blocks = dayBlocks(lines, (l) => !reversed.has(l.id));
  // Days 1-2 are too few, Day 3 shows with its marks, Days 4-6 are a run.
  expect(shape(blocks)).toEqual(["lines:3", "run:3"]);
  expect(blocks[0].kind === "lines" && blocks[0].items.map((l) => l.id)).toEqual(lines.slice(0, 3).map((l) => l.id));
  expect(flat(blocks)).toEqual(lines);
});

test("the figures of a run are sums of its lines, nothing more", () => {
  for (const [from, to, rate] of [
    [1, 3, 1_500],
    [2, 9, 4_000],
    [1, 30, 19_500],
  ] as const) {
    const lines = days("Ward", from, to, rate);
    const [b] = dayBlocks(lines);
    expect(b.kind).toBe("run");
    if (b.kind !== "run") continue;
    expect(b.run.amount).toBe(lines.reduce((n, l) => n + l.amount, 0));
    expect(b.run.days).toBe(lines.length);
    expect(b.run.label).toBe(`Room Rent · Ward · Days ${from}-${to}`);
  }
  expect(dayBlocks([])).toEqual([]);
});

test("the day line it reads is the one billing writes", () => {
  // src/lib/billing.ts names each bed-day block this way; a change there must change the rule too.
  expect(read("src/lib/billing.ts")).toContain("description: `Room Rent · ${wardLabel(block.ward)} · Day ${block.index + 1}`,");
  expect(dayOf("Room Rent · ICU Room · Day 17")).toEqual({ stay: "Room Rent · ICU Room", day: 17 });
  expect(dayOf("Room Rent · Private Room (AC) · Day 2")).toEqual({ stay: "Room Rent · Private Room (AC)", day: 2 });
  expect(dayOf("ICU Room · Bed 3")).toBeNull();
  expect(dayOf("Reversal of Room Rent · ICU Room · Day 3")).toBeNull();
});

test("only the pre-authorisation screen folds days; its reversals are never folded", () => {
  const preauth = read("src/app/(app)/insurance/[encounterId]/page.tsx");
  // The posted lines, holding back a reversed line and a reversal entry.
  expect(preauth).toContain("dayBlocks(g.lines, (l) => !reversed.has(l.id) && !reversing.has(l.id))");
  // The accrued lines (nothing accrued is ever reversed).
  expect(preauth).toContain("dayBlocks(accrued)");
  // Each posted day keeps its row and its line hook inside the run.
  expect(preauth).toMatch(/<TR key=\{l\.id\} data-line-id=\{l\.id\}( role="row" className=\{S\.row\})?>/);

  for (const file of [
    "src/app/(app)/insurance/claims/[encounterId]/page.tsx",
    "src/app/(app)/billing/[encounterId]/page.tsx",
    "src/app/(print)/print/bill/[encounterId]/page.tsx",
  ]) {
    const text = read(file);
    expect(text, `${file} lists every day`).not.toMatch(/dayBlocks|DayRunRows|day-runs|day-run-rows/);
  }
});

test("the run's control: a plain button naming the days it shows, which start hidden", () => {
  const file = "src/app/(app)/insurance/_lib/day-run-rows.tsx";
  const text = read(file);
  expect(text.startsWith('"use client";'), "a client component").toBe(true);
  expect(text).toContain('type="button"');
  expect(text).toContain("aria-expanded={open}");
  expect(text).toContain("aria-controls={id}");
  // Folded until asked for, in the server HTML too.
  expect(text).toContain("React.useState(false)");
  expect(text).toMatch(/<TBody id=\{id\} data-day-run-days=\{id\} hidden=\{!open\}/);
  expect(text).toContain("data-day-run={id}");
  // Words on the button, no em dash in what it says.
  expect(text).toContain("`Show the ${days} days`");
  expect(text).toContain("`Hide the ${days} days`");
  for (const f of [file, "src/app/(app)/insurance/_lib/day-runs.ts"]) expect(read(f), `${f}: no em dash`).not.toContain("—");
});
