/**
 * UI-52: on the pre-authorisation screen's Bill So Far, consecutive room-rent
 * days are read as one row ("Room Rent · ICU Room · Days 1-17", 17 at the
 * day's rate), expandable to the days themselves. Seventeen identical rows
 * otherwise push apart the lines a payer actually queries. On this screen only:
 * the billing screen's ledgers and the printed bill stay one line per day.
 *
 * Pure: no database, no JSX, no imports. The figures of a run are sums of the
 * lines in it, nothing more; every amount still comes from @/lib/billing.
 *
 * A run is at least MIN_RUN lines in a row, in the order given, each:
 *  - a room-rent day as @/lib/billing writes it ("Room Rent · <ward> · Day <n>"),
 *  - one day (qty 1) at the same ward and the same daily rate as the line before,
 *  - the day after the line before (Day 4 follows Day 3), and
 *  - `groupable` (the caller's say: a posted line that was reversed, or is a
 *    reversal entry, is never folded away, so its marks stay in view).
 * Anything else is a line of its own, in place.
 */

/** "Room Rent · <ward> · Day <n>", the description of a bed-day line (src/lib/billing.ts). */
const DAY_LINE = /^(Room Rent · .+) · Day (\d+)$/;

/** Fewer days than this stay as they are: two rows push nothing apart. */
export const MIN_RUN = 3;

/** What a line must carry to be read into a run. */
export type DayLine = { description: string; qty: number; rate: number; amount: number };

export type DayRun<T> = {
  /** The lines of the run, in order. */
  items: T[];
  /** "Room Rent · ICU Room · Days 1-17". */
  label: string;
  /** How many days the run holds (one per line). */
  days: number;
  /** The daily rate every line of the run shares. */
  rate: number;
  /** The run's total: the sum of its lines' amounts. */
  amount: number;
};

/** The lines in their order, consecutive plain lines together, each run as one block. */
export type DayBlock<T> = { kind: "lines"; items: T[] } | { kind: "run"; run: DayRun<T> };

/** The ward part and the day number of a room-rent day line, or null for any other line. */
export function dayOf(description: string): { stay: string; day: number } | null {
  const m = DAY_LINE.exec(description);
  return m ? { stay: m[1], day: Number(m[2]) } : null;
}

export function dayBlocks<T extends DayLine>(items: readonly T[], groupable: (item: T) => boolean = () => true): DayBlock<T>[] {
  const blocks: DayBlock<T>[] = [];
  const plain = (item: T) => {
    const last = blocks[blocks.length - 1];
    if (last?.kind === "lines") last.items.push(item);
    else blocks.push({ kind: "lines", items: [item] });
  };

  let run: { stay: string; first: number; last: number; rate: number; items: T[] } | null = null;
  const flush = () => {
    if (!run) return;
    if (run.items.length >= MIN_RUN) {
      blocks.push({
        kind: "run",
        run: {
          items: run.items,
          label: `${run.stay} · Days ${run.first}-${run.last}`,
          days: run.items.length,
          rate: run.rate,
          amount: run.items.reduce((n, i) => n + i.amount, 0),
        },
      });
    } else {
      for (const item of run.items) plain(item);
    }
    run = null;
  };

  for (const item of items) {
    const d = item.qty === 1 && groupable(item) ? dayOf(item.description) : null;
    if (d && run && d.stay === run.stay && item.rate === run.rate && d.day === run.last + 1) {
      run.items.push(item);
      run.last = d.day;
      continue;
    }
    flush();
    if (d) run = { stay: d.stay, first: d.day, last: d.day, rate: item.rate, items: [item] };
    else plain(item);
  }
  flush();
  return blocks;
}
