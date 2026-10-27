import Link from "next/link";
import {
  CalendarClock,
  CalendarDays,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  Hourglass,
  Plus,
  Scissors,
  type LucideIcon,
} from "lucide-react";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { parsePositiveId } from "@/lib/surgery";
import { fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { Card } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/field";
import { FilterChips } from "@/components/ui/filter-chips";
import { BusyRegion } from "@/components/ui/link-pending";
import { EmptyState, PageHeader } from "@/components/ui/panel";
import { isoDate, parseIsoDate } from "../appointments/_lib/scheduling";
import { defaultListTab, listHref } from "./_lib/list-tab";
import {
  LIST_LIMIT,
  LIST_TABS,
  TAB_RANGE_LABEL,
  countSurgeries,
  isListTab,
  listSurgeries,
  plannableSurgeons,
  type ListTab,
} from "./_lib/queries";
import { SurgeriesTable } from "./_lib/ui";

export const dynamic = "force-dynamic";

/**
 * The surgery list, by where each case stands in the workflow: awaiting the
 * clinician's review, decided for now but coming back (deferred, or waiting on
 * investigations), ready to schedule, scheduled, completed, and closed without
 * surgery (cancelled or not fit). Date range and surgeon narrow every tab, and
 * the tab counts follow them. Filters are GET parameters, so a filtered list
 * can be linked to and the back button works.
 *
 * Doctors plan and run surgery cases; front desk and nurses read this list,
 * so it opens for them on Scheduled (D-53) and for everyone else on Awaiting
 * review. The surgeon filter offers the consultants of a specialty that
 * performs surgery (UI-47), the same list Plan Surgery offers.
 */

const EMPTY: Record<ListTab, { title: string; message: string }> = {
  awaiting: {
    title: "Nothing awaiting review",
    message: "Every planned case has been reviewed, or none has been planned in this range.",
  },
  pending: {
    title: "No decisions waiting on follow-up",
    message: "No case is deferred or waiting on additional investigations in this range.",
  },
  ready: {
    title: "Nothing ready to schedule",
    message: "No case found fit for surgery is waiting for a theatre and time.",
  },
  scheduled: { title: "Nothing scheduled", message: "No case is booked into a theatre in this range." },
  completed: { title: "No completed surgeries", message: "No surgery has been recorded as completed in this range." },
  closed: { title: "Nothing closed", message: "No case was cancelled or found not fit in this range." },
};

/** Each list's chip icon: decorative (the chip's words say it), in the order the case moves. */
const TAB_ICON: Record<ListTab, LucideIcon> = {
  awaiting: Hourglass,
  pending: CalendarClock,
  ready: ClipboardCheck,
  scheduled: CalendarDays,
  completed: CircleCheck,
  closed: CircleX,
};

/** `?from=` / `?to=` as local midnights; anything malformed is no bound at all. */
function parseDay(raw: string | undefined): Date | undefined {
  const value = (raw ?? "").trim();
  if (!value) return undefined;
  const day = parseIsoDate(value, new Date(NaN));
  return Number.isNaN(day.getTime()) ? undefined : day;
}

export default async function SurgeriesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; from?: string; to?: string; surgeon?: string }>;
}) {
  const user = await requirePageAccess();
  const sp = await searchParams;
  // D-53: nurses and the front desk open on Scheduled, everyone else on Awaiting review (_lib/list-tab.ts).
  const opensOn = defaultListTab(user.role);
  const tab: ListTab = isListTab(sp.tab) ? sp.tab : opensOn;
  const from = parseDay(sp.from);
  const to = parseDay(sp.to);
  // A positive whole id or no filter at all: "abc", "-3", "1.5" and "1e3" are ignored.
  const surgeonId = parsePositiveId(sp.surgeon) ?? undefined;

  const mayPlan = canAct(user.role, "planSurgery") && canAccess(user.role, "/surgeries/new");
  // UI-47: the surgeon filter offers the consultants a surgery can be planned
  // with (a specialty that performs surgery), the list Plan Surgery offers,
  // not every consultant in the hospital.
  const [surgeons, rows, counts] = await Promise.all([
    plannableSurgeons(),
    listSurgeries({ tab, from, to, surgeonId }),
    countSurgeries({ from, to, surgeonId }),
  ]);
  // Planning needs at least one consultant in a specialty that performs surgery.
  const canPlan = mayPlan && surgeons.length > 0;
  const surgeon = surgeons.find((s) => s.id === surgeonId);
  const filtered = !!surgeonId || !!from || !!to;
  const href = (over: { tab?: ListTab }) =>
    listHref(over.tab ?? tab, opensOn, {
      from: from ? isoDate(from) : undefined,
      to: to ? isoDate(to) : undefined,
      surgeon: surgeonId,
    });
  const clearHref = listHref(tab, opensOn);
  const now = new Date();

  const planButton = canPlan ? (
    <Link href="/surgeries/new" className={buttonVariants({ size: "md" })}>
      <Plus size={15} strokeWidth={2} aria-hidden />
      Plan Surgery
    </Link>
  ) : null;

  // D-50 (UI-49): Title Case, and one Clear Filters at a time: the empty
  // state's when nothing matches, the filter row's while there are rows.
  const emptyAction = filtered ? (
    <Link href={clearHref} className={buttonVariants({ variant: "secondary" })}>
      Clear Filters
    </Link>
  ) : canPlan && tab === "awaiting" ? (
    <Link href="/surgeries/new" className={buttonVariants({ variant: "secondary" })}>
      <Plus size={14} strokeWidth={2} aria-hidden />
      Plan Surgery
    </Link>
  ) : (
    <Link href={href({ tab: tab === "scheduled" ? "awaiting" : "scheduled" })} className={buttonVariants({ variant: "secondary" })}>
      {tab === "scheduled" ? "See Cases Awaiting Review" : "See Scheduled Surgeries"}
    </Link>
  );

  return (
    <>
      <PageHeader
        title="Surgeries"
        subtitle={
          from || to
            ? `${from ? fmtDate(from) : "Any date"} to ${to ? fmtDate(to) : "any date"}${surgeon ? ` · ${surgeon.name}` : ""}`
            : surgeon
              ? `${surgeon.name} · ${surgeon.department}`
              : "Every case, from planning to theatre"
        }
        actions={planButton}
      />

      {/* One card for the whole list: the lists as the shared filter chips,
          the filter bar, then the cases. A chip is a plain GET link (Back and a
          shared URL keep the list); while the next list loads, the pressed chip
          spins and the cases below fade a step (the region is aria-busy). */}
      <BusyRegion aria-label="Surgery list" className="group/list min-w-0">
        <Card as="div">
          <div className="border-b border-line px-gutter-sm py-[12px] sm:px-gutter">
            <FilterChips
              label="Surgery lists"
              pendingIndicator
              items={(Object.keys(LIST_TABS) as ListTab[]).map((t) => ({
                href: href({ tab: t }),
                label: LIST_TABS[t],
                current: tab === t,
                count: counts[t],
                icon: TAB_ICON[t],
              }))}
            />
          </div>

          {/* The filters narrow every list, and the counts above follow them.
              Each caption is the shared Label (htmlFor), as on the bed page. */}
          <form
            method="get"
            action="/surgeries"
            className="flex flex-wrap items-end gap-x-[12px] gap-y-[12px] border-b border-line bg-surface-3/60 px-gutter-sm py-[14px] sm:px-gutter"
          >
            {tab !== opensOn && <input type="hidden" name="tab" value={tab} />}
            <div className="w-full min-w-0 sm:w-[280px]">
              <Label htmlFor="surgery-filter-surgeon">Surgeon</Label>
              <Select id="surgery-filter-surgeon" name="surgeon" defaultValue={surgeonId ? String(surgeonId) : ""}>
                <option value="">All surgeons</option>
                {surgeons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {s.department}
                  </option>
                ))}
              </Select>
            </div>
            <div className="w-[calc(50%-6px)] min-w-0 sm:w-[168px]">
              <Label htmlFor="surgery-filter-from">From</Label>
              <Input id="surgery-filter-from" type="date" name="from" defaultValue={from ? isoDate(from) : ""} className="tnum" />
            </div>
            <div className="w-[calc(50%-6px)] min-w-0 sm:w-[168px]">
              <Label htmlFor="surgery-filter-to">To</Label>
              <Input id="surgery-filter-to" type="date" name="to" defaultValue={to ? isoDate(to) : ""} className="tnum" />
            </div>
            <div className="flex min-h-[36px] flex-wrap items-center gap-x-[14px] gap-y-[8px]">
              <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                Apply
              </button>
              {filtered && rows.length > 0 && <ClearFiltersLink href={clearHref} />}
            </div>
            <span className="flex min-h-[36px] items-center text-label text-ink-3 sm:ml-auto">{TAB_RANGE_LABEL[tab]}</span>
          </form>

          <div className="motion-safe:transition-opacity group-aria-busy/list:opacity-60">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Scissors strokeWidth={1.5} />}
                title={EMPTY[tab].title}
                message={filtered ? `${EMPTY[tab].message} Try clearing the filters.` : EMPTY[tab].message}
                action={emptyAction}
              />
            ) : (
              <SurgeriesTable rows={rows} canOpen={canAccess(user.role, "/surgeries/0")} showReason={tab === "closed"} now={now} />
            )}
            {rows.length === LIST_LIMIT && (
              <p className="border-t border-line bg-surface-3/60 px-gutter-sm py-[10px] text-label text-ink-3 sm:px-gutter">
                Showing the first {LIST_LIMIT}. Narrow the dates or the surgeon to see the rest.
              </p>
            )}
          </div>
        </Card>
      </BusyRegion>
    </>
  );
}

