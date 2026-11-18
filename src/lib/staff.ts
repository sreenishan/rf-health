/**
 * Staff records and reporting lines (hospital feedback step 5a, owner
 * approval 18 Nov 2026). Pure rules with no server imports: saveStaff asks
 * them under its lock, the screens ask them to draw the list and the tree.
 */

export const STAFF_STATUS_LABEL: Record<string, string> = { active: "Active", left: "Left" };

/** A plain calendar date, YYYY-MM-DD, that exists (not 2026-02-30). */
export function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/** "18 Nov 2026" from a stored YYYY-MM-DD, without moving it across a time zone. */
export function fmtIsoDate(v: string | null | undefined): string {
  if (!v || !isIsoDate(v)) return v ?? "";
  return new Date(`${v}T00:00:00Z`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

/** An employee number as stored: trimmed, inner spaces removed, upper case ("rfh-0012" is RFH-0012). */
export function normaliseEmployeeNo(v: string): string {
  return v.replace(/\s+/g, "").toUpperCase();
}

/**
 * Would `staffId` reporting to `managerId` close a loop? Walks up the chain
 * from the manager (each record's current manager in `managerOf`) and says
 * yes when it reaches `staffId`. `staffId` null is a new record, which nobody
 * reports to yet, so only "reports to self" can apply, and it has no id. The
 * walk stops at a record seen twice, so a loop already in the data (which
 * this rule keeps out) cannot hang it.
 */
export function reportingLoop(
  staffId: number | null,
  managerId: number | null,
  managerOf: ReadonlyMap<number, number | null>
): boolean {
  if (managerId === null || staffId === null) return false;
  if (managerId === staffId) return true;
  const seen = new Set<number>();
  let at: number | null = managerId;
  while (at !== null && !seen.has(at)) {
    if (at === staffId) return true;
    seen.add(at);
    at = managerOf.get(at) ?? null;
  }
  return false;
}

export type TreeNode<T> = { item: T; depth: number };

/**
 * One department's reporting lines, as an indented list: each person whose
 * manager is not in `items` (no manager, or one in another department) heads
 * a tree, with their reports under them, by name. Depth 0 is a head.
 * Anyone left over (only possible with a loop in the data) is listed at depth 0.
 */
export function reportingTree<T extends { id: number; name: string; reportsTo: number | null }>(items: readonly T[]): TreeNode<T>[] {
  const ids = new Set(items.map((i) => i.id));
  const byName = (a: T, b: T) => a.name.localeCompare(b.name);
  const children = new Map<number, T[]>();
  for (const i of items) {
    if (i.reportsTo !== null && ids.has(i.reportsTo)) {
      const list = children.get(i.reportsTo) ?? [];
      list.push(i);
      children.set(i.reportsTo, list);
    }
  }
  const out: TreeNode<T>[] = [];
  const placed = new Set<number>();
  const walk = (i: T, depth: number) => {
    if (placed.has(i.id)) return;
    placed.add(i.id);
    out.push({ item: i, depth });
    for (const c of [...(children.get(i.id) ?? [])].sort(byName)) walk(c, depth + 1);
  };
  for (const head of items.filter((i) => i.reportsTo === null || !ids.has(i.reportsTo)).sort(byName)) walk(head, 0);
  for (const rest of [...items].sort(byName)) walk(rest, 0);
  return out;
}
