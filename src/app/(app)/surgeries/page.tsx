import Link from "next/link";
import { Plus, Scissors } from "lucide-react";
import { asc } from "drizzle-orm";
import { consultant, db } from "@/lib/db";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { parsePositiveId } from "@/lib/surgery";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { isoDate, parseIsoDate, withParams } from "../appointments/_lib/scheduling";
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
 * Doctors plan and run surgery cases; front desk and nurses read this list.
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
  const tab: ListTab = isListTab(sp.tab) ? sp.tab : "awaiting";
  const from = parseDay(sp.from);
  const to = parseDay(sp.to);
  // A positive whole id or no filter at all: "abc", "-3", "1.5" and "1e3" are ignored.
  const surgeonId = parsePositiveId(sp.surgeon) ?? undefined;

  const mayPlan = canAct(user.role, "planSurgery") && canAccess(user.role, "/surgeries/new");
  const [surgeons, rows, counts, plannable] = await Promise.all([
    db.select({ id: consultant.id, name: consultant.name, department: consultant.department }).from(consultant).orderBy(asc(consultant.name)),
    listSurgeries({ tab, from, to, surgeonId }),
    countSurgeries({ from, to, surgeonId }),
    mayPlan ? plannableSurgeons() : Promise.resolve([]),
  ]);
  // Planning needs at least one consultant in a specialty that performs surgery.
  const canPlan = mayPlan && plannable.length > 0;
  const surgeon = surgeons.find((s) => s.id === surgeonId);
  const filtered = !!surgeonId || !!from || !!to;
  const href = (over: { tab?: ListTab }) =>
    withParams("/surgeries", {
      tab: (over.tab ?? tab) === "awaiting" ? undefined : (over.tab ?? tab),
      from: from ? isoDate(from) : undefined,
      to: to ? isoDate(to) : undefined,
      surgeon: surgeonId,
    });
  const clearHref = withParams("/surgeries", { tab: tab === "awaiting" ? undefined : tab });
  const now = new Date();

  const planButton = canPlan ? (
    <Link href="/surgeries/new" className={buttonVariants({ size: "md" })}>
      <Plus size={14} strokeWidth={2} />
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
      <Plus size={14} strokeWidth={2} />
      Plan Surgery
    </Link>
  ) : (
    <Link href={href({ tab: tab === "scheduled" ? "awaiting" : "scheduled" })} className={buttonVariants({ variant: "secondary" })}>
      {tab === "scheduled" ? "See cases awaiting review" : "See scheduled surgeries"}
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

      <Panel bodyClassName="p-0">
        <div className="border-b border-line px-[20px] py-[12px]">
          <nav aria-label="Surgery lists" className="flex flex-wrap gap-[6px]">
            {(Object.keys(LIST_TABS) as ListTab[]).map((t) => (
              <Link
                key={t}
                href={href({ tab: t })}
                aria-current={tab === t ? "page" : undefined}
                className={cn(
                  "inline-flex h-[30px] items-center gap-[6px] rounded-full border px-[12px] text-[12.5px]",
                  tab === t
                    ? "border-accent-border bg-accent-soft font-semibold text-accent"
                    : "border-line text-ink-2 hover:border-line-2 hover:text-ink"
                )}
              >
                {LIST_TABS[t]}
                <span className="tnum text-[11.5px] opacity-75">{counts[t]}</span>
              </Link>
            ))}
          </nav>
        </div>

        <form method="get" action="/surgeries" className="flex flex-wrap items-end gap-[12px] border-b border-line px-[20px] py-[14px]">
          {tab !== "awaiting" && <input type="hidden" name="tab" value={tab} />}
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
          <label className="w-[calc(50%-6px)] sm:w-[170px]">
            <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">From</span>
            <Input type="date" name="from" defaultValue={from ? isoDate(from) : ""} className="tnum" />
          </label>
          <label className="w-[calc(50%-6px)] sm:w-[170px]">
            <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">To</span>
            <Input type="date" name="to" defaultValue={to ? isoDate(to) : ""} className="tnum" />
          </label>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && rows.length > 0 && <ClearFiltersLink href={clearHref} className="self-center" />}
          <span className="self-center text-[13px] text-ink-3 sm:ml-auto">{TAB_RANGE_LABEL[tab]}</span>
        </form>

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
          <p className="border-t border-line px-[20px] py-[10px] text-[12.5px] text-ink-3">
            Showing the first {LIST_LIMIT}. Narrow the dates or the surgeon to see the rest.
          </p>
        )}
      </Panel>
    </>
  );
}

