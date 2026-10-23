import { withParams } from "@/app/(app)/appointments/_lib/scheduling";
import type { ListTab } from "./queries";

/**
 * Which surgery list a role opens on, and the links between the lists. Pure,
 * so the rule is checked without a server (tests/surgeries-list-rules.spec.ts).
 *
 * D-53 (UI-47, owner-approved A): nurses and the front desk read the theatre
 * list, so /surgeries opens on Scheduled for them. Doctors, who review and plan
 * cases, and the administrator open on Awaiting review, as before.
 *
 * A link to the role's own opening list carries no `tab`, so the menu entry
 * (plain /surgeries) always lands on it; every other list names itself (a
 * nurse's Awaiting review is ?tab=awaiting), so no link ever opens a different
 * list from the one its chip names. Links from other screens that name a list
 * (the dashboard's ?tab=scheduled, ?tab=ready) open that list for every role.
 */
const OPENS_ON_SCHEDULED: ReadonlySet<string> = new Set(["nurse", "front_desk"]);

export function defaultListTab(role: string): ListTab {
  return OPENS_ON_SCHEDULED.has(role) ? "scheduled" : "awaiting";
}

/** The filters every list link keeps: the date range (yyyy-mm-dd) and the surgeon. */
export type ListLinkFilters = { from?: string; to?: string; surgeon?: number };

/** A link to one list, keeping the filters; `tab` is left out when it is the role's opening list. */
export function listHref(tab: ListTab, opensOn: ListTab, filters: ListLinkFilters = {}): string {
  return withParams("/surgeries", {
    tab: tab === opensOn ? undefined : tab,
    from: filters.from,
    to: filters.to,
    surgeon: filters.surgeon,
  });
}
