import { parseId } from "@/lib/ids";

/**
 * The coder's choices on the ICD-10 coding screen (UI-20), pure: no JSX, no
 * database, so the rules are testable on their own (tests/mrd-coding-picker.spec.ts).
 *
 * A choice is one primary diagnosis and any number of secondaries. A new
 * search reloads the page, so the choices travel in its address (`primary`,
 * `secondary`) and come back ticked: codes from two searches can be combined
 * before the one save. The save itself is unchanged (actions/mrd.ts): it reads
 * `primaryCodeId` and `secondaryCodeIds` from the coding form, never these.
 */

export type CodingSelection = {
  /** The primary diagnosis's code id, or null while none is chosen. */
  primary: number | null;
  /** The secondary codes' ids, once each, in the order chosen; never the primary again. */
  secondaries: number[];
};

export const NO_SELECTION: CodingSelection = { primary: null, secondaries: [] };

/** The most secondary codes a search carries in its address (the search itself lists 40). */
export const MAX_CARRIED = 40;

/** The address parameters a new search carries the choices in. */
export const CARRY_PARAM = { primary: "primary", secondary: "secondary" } as const;

/**
 * The selection as the save treats it (actions/mrd.ts): one primary; each
 * secondary once; a code ticked as both is the primary only.
 */
export function normaliseSelection(primary: number | null, secondaries: Iterable<number>): CodingSelection {
  const seen = new Set<number>();
  const out: number[] = [];
  for (const id of secondaries) {
    if (id === primary || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return { primary, secondaries: out };
}

type Param = string | string[] | undefined;
const values = (p: Param): string[] => (p === undefined ? [] : Array.isArray(p) ? p : [p]);

/**
 * The choices a search carried in its address, as ids. Anything that is not
 * an id drops out (parseId), the first `primary` counts, and at most
 * MAX_CARRIED secondaries come back.
 */
export function carriedSelection(params: { primary?: Param; secondary?: Param }): CodingSelection {
  const primary = parseId(values(params.primary)[0]);
  const secondaries = values(params.secondary)
    .map((v) => parseId(v))
    .filter((n): n is number => n !== null);
  const sel = normaliseSelection(primary, secondaries);
  return { primary: sel.primary, secondaries: sel.secondaries.slice(0, MAX_CARRIED) };
}

/** Every id the selection names: the primary first, then the secondaries. */
export function selectionIds(sel: CodingSelection): number[] {
  return sel.primary === null ? [...sel.secondaries] : [sel.primary, ...sel.secondaries];
}

/** The selection with only the codes still in the master (an id from an old address may name none). */
export function knownSelection(sel: CodingSelection, known: Iterable<number>): CodingSelection {
  const ids = new Set(known);
  return {
    primary: sel.primary !== null && ids.has(sel.primary) ? sel.primary : null,
    secondaries: sel.secondaries.filter((id) => ids.has(id)),
  };
}

/**
 * The list the coder chooses from: the codes already chosen that this search
 * did not find come first, in the order chosen, so their ticks stay in the
 * form; then the search's own results, in the master's order.
 */
export function choiceList<T extends { id: number }>(results: T[], chosen: T[], sel: CodingSelection): T[] {
  const found = new Set(results.map((r) => r.id));
  const byId = new Map(chosen.map((c) => [c.id, c]));
  const kept: T[] = [];
  for (const id of selectionIds(sel)) {
    const c = byId.get(id);
    if (c && !found.has(id)) kept.push(c);
  }
  return [...kept, ...results];
}

export type TrayItem<T> = { type: "primary" | "secondary"; code: T };

/** What the "Selected" tray lists: the primary first, then each secondary in the order chosen. */
export function trayItems<T extends { id: number }>(sel: CodingSelection, codes: T[]): TrayItem<T>[] {
  const byId = new Map(codes.map((c) => [c.id, c]));
  const out: TrayItem<T>[] = [];
  const primary = sel.primary === null ? undefined : byId.get(sel.primary);
  if (primary) out.push({ type: "primary", code: primary });
  for (const id of sel.secondaries) {
    const c = byId.get(id);
    if (c) out.push({ type: "secondary", code: c });
  }
  return out;
}
