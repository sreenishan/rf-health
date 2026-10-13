import Link from "next/link";
import { CalendarClock, Plus, Scissors } from "lucide-react";
import { asc } from "drizzle-orm";
import { consultant, db } from "@/lib/db";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { isoDate, parseIsoDate, withParams } from "../appointments/_lib/scheduling";
import { LIST_LIMIT, LIST_TABS, RANGED_TABS, countSurgeries, listSurgeries, type ListTab } from "./_lib/queries";
import { SurgeriesTable } from "./_lib/ui";

export const dynamic = "force-dynamic";

/**
 * The OT list. Today's theatre list first, then what is coming, what is
 * planned but not yet given a theatre and time, anything scheduled on an
 * earlier day that was never closed, and the completed and cancelled record.
 * Filters (tab, date range, surgeon) are GET parameters, so a filtered list
 * can be linked to and the back button works.
 *
 * Doctors plan and run surgeries; front desk and nurses read this list.
 */

const EMPTY: Record<ListTab, { title: string; message: string }> = {
  today: { title: "No surgeries today", message: "Nothing is scheduled in any theatre today." },
  upcoming: { title: "Nothing scheduled ahead", message: "No surgery is scheduled from tomorrow onwards in this range." },
  planned: { title: "No surgeries waiting", message: "Every planned surgery has a theatre and time, or none has been planned in this range." },
  overdue: { title: "Nothing left open", message: "Every surgery scheduled before today has been recorded as completed or cancelled." },
  completed: { title: "No completed surgeries", message: "No surgery recorded as completed in this range." },
  cancelled: { title: "No cancelled surgeries", message: "No surgery was cancelled in this range." },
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
  const tab: ListTab = sp.tab && sp.tab in LIST_TABS ? (sp.tab as ListTab) : "today";
  const from = parseDay(sp.from);
  const to = parseDay(sp.to);
  const surgeonId = Number(sp.surgeon) > 0 ? Number(sp.surgeon) : undefined;
  const ranged = RANGED_TABS.includes(tab);

  const now = new Date();
  const [surgeons, rows, counts] = await Promise.all([
    db.select({ id: consultant.id, name: consultant.name, department: consultant.department }).from(consultant).orderBy(asc(consultant.name)),
    // The range narrows only the ranged tabs (whereFor ignores it on Today and
    // Not closed), so one set of filters serves the list and every tab count.
    listSurgeries({ tab, from, to, surgeonId }, now),
    countSurgeries({ from, to, surgeonId }, now),
  ]);
  const countFor = (t: ListTab) => counts[t];

  const canPlan = canAct(user.role, "planSurgery") && canAccess(user.role, "/surgeries/new");
  const surgeon = surgeons.find((s) => s.id === surgeonId);
  const filtered = !!surgeonId || (ranged && (!!from || !!to));
  const href = (over: { tab?: ListTab }) =>
    withParams("/surgeries", {
      tab: (over.tab ?? tab) === "today" ? undefined : (over.tab ?? tab),
      from: from ? isoDate(from) : undefined,
      to: to ? isoDate(to) : undefined,
      surgeon: surgeonId,
    });
  const clearHref = withParams("/surgeries", { tab: tab === "today" ? undefined : tab });

  const visibleTabs = (Object.keys(LIST_TABS) as ListTab[]).filter((t) => t !== "overdue" || tab === "overdue" || counts.overdue > 0);
  const subtitle =
    tab === "today"
      ? `${fmtDate(now)} · ${countFor("today")} on today's theatre list`
      : tab === "overdue"
        ? "Scheduled before today and not yet recorded as completed or cancelled"
        : ranged && (from || to)
          ? `${from ? fmtDate(from) : "Any date"} to ${to ? fmtDate(to) : "any date"}`
          : "Every theatre, every surgeon";

  const planButton = canPlan ? (
    <Link href="/surgeries/new" className={buttonVariants({ size: "md" })}>
      <Plus size={14} strokeWidth={2} />
      Plan Surgery
    </Link>
  ) : null;

  const emptyAction = filtered ? (
    <Link href={clearHref} className={buttonVariants({ variant: "secondary" })}>
      Clear filters
    </Link>
  ) : canPlan ? (
    <Link href="/surgeries/new" className={buttonVariants({ variant: "secondary" })}>
      <Plus size={14} strokeWidth={2} />
      Plan Surgery
    </Link>
  ) : (
    <Link href={href({ tab: tab === "upcoming" ? "today" : "upcoming" })} className={buttonVariants({ variant: "secondary" })}>
      <CalendarClock size={14} strokeWidth={2} />
      {tab === "upcoming" ? "See today's list" : "See upcoming surgeries"}
    </Link>
  );

  return (
    <>
      <PageHeader title="OT List" subtitle={subtitle} actions={planButton} />

      <Panel bodyClassName="p-0">
        <div className="border-b border-line px-[20px] py-[12px]">
          <nav aria-label="Surgery lists" className="flex flex-wrap gap-[6px]">
            {visibleTabs.map((t) => (
              <Link
                key={t}
                href={href({ tab: t })}
                aria-current={tab === t ? "page" : undefined}
                className={cn(
                  "inline-flex h-[30px] items-center gap-[6px] rounded-full border px-[12px] text-[12.5px]",
                  tab === t
                    ? "border-accent-border bg-accent-soft font-semibold text-accent"
                    : t === "overdue"
                      ? "border-warn-border text-warn hover:text-ink"
                      : "border-line text-ink-2 hover:border-line-2 hover:text-ink"
                )}
              >
                {LIST_TABS[t]}
                <span className="tnum text-[11.5px] opacity-75">{countFor(t)}</span>
              </Link>
            ))}
          </nav>
        </div>

        <form method="get" action="/surgeries" className="flex flex-wrap items-end gap-[12px] border-b border-line px-[20px] py-[14px]">
          {tab !== "today" && <input type="hidden" name="tab" value={tab} />}
          <label className="w-full sm:w-[260px]">
            <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Surgeon</span>
            <Select name="surgeon" defaultValue={surgeonId ? String(surgeonId) : ""}>
              <option value="">All surgeons</option>
              {surgeons.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} · {s.department}
                </option>
              ))}
            </Select>
          </label>
          {ranged && (
            <>
              <label className="w-[calc(50%-6px)] sm:w-[170px]">
                <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">From</span>
                <Input type="date" name="from" defaultValue={from ? isoDate(from) : ""} className="tnum" />
              </label>
              <label className="w-[calc(50%-6px)] sm:w-[170px]">
                <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">To</span>
                <Input type="date" name="to" defaultValue={to ? isoDate(to) : ""} className="tnum" />
              </label>
            </>
          )}
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && (
            <Link href={clearHref} className="self-center text-[13px] font-medium text-accent hover:underline">
              Clear filters
            </Link>
          )}
          <span className="ml-auto self-center text-[13px] text-ink-3">
            {tab === "planned"
              ? "Range: date planned"
              : tab === "cancelled"
                ? "Range: date cancelled"
                : ranged
                  ? "Range: scheduled date"
                  : surgeon
                    ? surgeon.name
                    : null}
          </span>
        </form>

        {rows.length === 0 ? (
          <EmptyState
            icon={<Scissors strokeWidth={1.5} />}
            title={EMPTY[tab].title}
            message={filtered ? `${EMPTY[tab].message} Try clearing the filters.` : EMPTY[tab].message}
            action={emptyAction}
          />
        ) : (
          <SurgeriesTable
            rows={rows}
            dateFirst={tab !== "today"}
            canOpen={canAccess(user.role, "/surgeries/0")}
            showReason={tab === "cancelled"}
          />
        )}
        {rows.length === LIST_LIMIT && (
          <p className="border-t border-line px-[20px] py-[10px] text-[12.5px] text-ink-3">
            Showing the first {LIST_LIMIT}. Narrow the dates or the surgeon to see the rest.
          </p>
        )}
      </Panel>
    </>
  );
}
