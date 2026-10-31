import Link from "next/link";
import { CalendarDays, ChevronRight, ListFilter, type LucideIcon } from "lucide-react";
import { and, asc, count, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { appointment, consultant, db, patient } from "@/lib/db";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/panel";
import { QuickViewButton } from "@/components/patient-quick-view";
import { APPT_STATUS_ICON, ApptStatus, DashCard, SegmentedNav } from "../_components/ui";
import { AppointmentsHeader } from "../_components/toolbar";
import { DepartmentFilter } from "../_components/day/department-filter";
import { ARRIVED, AWAITING, CANCELLED, NO_SHOW, SEEN, addDays, isoDate, parseIsoDate, withParams } from "./scheduling";

/** Which days the list covers. "next7" and "past7" both include today. */
export const RANGES = {
  today: "Today",
  next7: "Next 7 days",
  past7: "Past 7 days",
} as const;
type RangeKey = keyof typeof RANGES;

const STATUS_FILTERS = {
  all: { label: "All", statuses: null },
  awaiting: { label: "To arrive", statuses: AWAITING },
  arrived: { label: "Arrived", statuses: [ARRIVED] },
  seen: { label: "Seen", statuses: [SEEN] },
  no_show: { label: "No-show", statuses: [NO_SHOW] },
  cancelled: { label: "Cancelled", statuses: [CANCELLED] },
} as const;
type StatusKey = keyof typeof STATUS_FILTERS;

/** The icon each status filter wears beside its word (presentation only). */
const FILTER_ICON: Record<StatusKey, LucideIcon> = {
  all: ListFilter,
  awaiting: APPT_STATUS_ICON.booked,
  arrived: APPT_STATUS_ICON.arrived,
  seen: APPT_STATUS_ICON.seen,
  no_show: APPT_STATUS_ICON.no_show,
  cancelled: APPT_STATUS_ICON.cancelled,
};

const LIMIT = 300;

/*
 * Layout. From 1024px the list is a table (time, patient, consultant, reason,
 * status, open). Below that the same rows lay out as cards: the time down the
 * left, then the patient (with the UHID), the consultant and the reason, each
 * on the full width, and last the status with Open. One set of markup either
 * way (a CSS grid per row), so nothing is rendered twice. The table, its row
 * groups, rows and cells carry their roles explicitly: below 1024px they are
 * not laid out as a table, and some browsers then drop the implicit roles.
 * Class strings are built once, not per row.
 */
const ROW =
  "max-lg:grid max-lg:grid-cols-[60px_minmax(0,1fr)_auto] max-lg:gap-x-[12px] max-lg:gap-y-[4px] max-lg:px-gutter-sm max-lg:py-[12px] hover:bg-accent-soft/40 motion-safe:transition-colors";
const CELL = "lg:border-b lg:border-line lg:px-[12px] lg:py-[10px] lg:align-middle lg:first:pl-gutter lg:last:pr-gutter";
const HEAD = "border-b border-line bg-surface-3 px-[12px] py-[10px] text-left align-middle microlabel whitespace-nowrap first:pl-gutter last:pr-gutter";

/**
 * Appointments as one list: every booking in the chosen range, in slot order
 * (newest first for the past week), with a status filter. Complements the day
 * grid and week overview, which show capacity rather than people. Each row
 * opens the patient quick view or the appointment record.
 *
 * A department (`dept`, already checked against `departments` by page.tsx)
 * narrows the rows and the status counts to its consultants' bookings; the
 * header's total stays the whole range's. The range and status links keep it.
 */
export async function ListView({
  date,
  range: rawRange,
  status: rawStatus,
  canBook,
  departments,
  dept,
  toggle,
}: {
  date?: string;
  range?: string;
  status?: string;
  /** Only roles that can book see the Book Appointment button. */
  canBook: boolean;
  /** Every department a consultant is filed under, in the specialty master's order. */
  departments: string[];
  /** The department shown, or undefined for all of them. */
  dept?: string;
  toggle: React.ReactNode;
}) {
  const range: RangeKey = rawRange && rawRange in RANGES ? (rawRange as RangeKey) : "today";
  const status: StatusKey = rawStatus && rawStatus in STATUS_FILTERS ? (rawStatus as StatusKey) : "all";
  const today = new Date();
  const anchor = parseIsoDate(date, today);
  const day0 = parseIsoDate(isoDate(anchor), today);
  const [from, to] =
    range === "next7" ? [day0, addDays(day0, 7)] : range === "past7" ? [addDays(day0, -6), addDays(day0, 1)] : [day0, addDays(day0, 1)];

  const inRange = and(gte(appointment.slotAt, from), lt(appointment.slotAt, to));
  const statuses = STATUS_FILTERS[status].statuses;
  // A department is its consultants' bookings, as in the Day and Week views.
  const inDept = dept ? and(inRange, eq(consultant.department, dept)) : inRange;
  const where: SQL | undefined = statuses ? and(inDept, inArray(appointment.status, [...statuses])) : inDept;

  const statusCounts = async (scope: SQL | undefined) =>
    new Map(
      (
        await db
          .select({ status: appointment.status, n: count() })
          .from(appointment)
          .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
          .where(scope)
          .groupBy(appointment.status)
      ).map((r) => [r.status, Number(r.n)] as const)
    );
  // The chips count what they would show; the header counts the whole range.
  const counts = await statusCounts(inDept);
  const rangeCounts = dept ? await statusCounts(inRange) : counts;

  const countFor = (k: StatusKey) => {
    const s = STATUS_FILTERS[k].statuses;
    return s ? s.reduce((n, x) => n + (counts.get(x) ?? 0), 0) : [...counts.values()].reduce((a, b) => a + b, 0);
  };

  const rows = await db
    .select({
      id: appointment.id,
      slotAt: appointment.slotAt,
      status: appointment.status,
      department: appointment.department,
      reason: appointment.reason,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      age: patient.age,
      sex: patient.sex,
      consultantName: consultant.name,
    })
    .from(appointment)
    .innerJoin(patient, eq(patient.id, appointment.patientId))
    .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
    .where(where)
    .orderBy(range === "past7" ? desc(appointment.slotAt) : asc(appointment.slotAt), asc(appointment.id))
    .limit(LIMIT);

  const iso = isoDate(anchor);
  const href = (over: { range?: RangeKey; status?: StatusKey }) =>
    withParams("/appointments", {
      view: "list",
      date: iso === isoDate(today) ? undefined : iso,
      range: (over.range ?? range) === "today" ? undefined : (over.range ?? range),
      status: (over.status ?? status) === "all" ? undefined : (over.status ?? status),
      dept,
    });
  const span = range === "today" ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(addDays(to, -1))}`;

  // Group by calendar day so a 7-day list reads like a diary.
  const groups: { key: string; day: Date; items: typeof rows }[] = [];
  for (const r of rows) {
    const k = isoDate(r.slotAt);
    const g = groups.at(-1);
    if (g?.key === k) g.items.push(r);
    else groups.push({ key: k, day: r.slotAt, items: [r] });
  }
  const todayIso = isoDate(today);
  const total = [...rangeCounts.values()].reduce((a, b) => a + b, 0);

  return (
    <>
      {/* The same header as the Day and Week views, without date navigation
          (the List view never had it: its range and the date in the URL say
          which days it covers). */}
      <AppointmentsHeader
        view="list"
        subtitle={`${span} · ${total} ${total === 1 ? "booking" : "bookings"}`}
        iso={iso}
        canBook={canBook}
      >
        {toggle}
      </AppointmentsHeader>

      <DashCard aria-label="Appointment list">
        {/* Filters: the range as a segmented control, the status as chips with
            their counts. Both are plain links (GET), so Back and a shared URL
            keep the filter. */}
        <div className="flex flex-wrap items-center gap-x-[16px] gap-y-[10px] border-b border-line px-gutter-sm py-[12px] sm:px-gutter">
          <SegmentedNav
            label="Range"
            items={(Object.keys(RANGES) as RangeKey[]).map((k) => ({ href: href({ range: k }), label: RANGES[k], current: range === k }))}
          />
          <span aria-hidden className="hidden h-[24px] w-px bg-line sm:block" />
          <nav aria-label="Status" className="min-w-0">
            <ul className="flex flex-wrap gap-[6px]">
              {(Object.keys(STATUS_FILTERS) as StatusKey[]).map((k) => {
                const Icon = FILTER_ICON[k];
                const current = status === k;
                const n = countFor(k);
                return (
                  <li key={k}>
                    <Link
                      href={href({ status: k })}
                      aria-current={current ? "page" : undefined}
                      className={cn(
                        "inline-flex h-[30px] items-center gap-[6px] whitespace-nowrap rounded-full border px-[11px] text-label motion-safe:transition-colors pointer-coarse:h-[36px]",
                        current
                          ? "border-accent-border bg-accent-soft font-semibold text-accent"
                          : "border-line bg-surface text-ink-2 hover:border-line-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2"
                      )}
                    >
                      <Icon size={13} strokeWidth={2} aria-hidden className={current ? undefined : "text-ink-3"} />
                      {STATUS_FILTERS[k].label}
                      <span
                        className={cn(
                          "min-w-[20px] rounded-full px-[6px] text-center text-micro font-semibold tnum",
                          current ? "bg-surface text-accent" : n ? "bg-surface-2 text-ink-2" : "text-ink-3"
                        )}
                      >
                        {n}
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>

        {/* The department chips, the Day and Week views' own, keeping the range and status. */}
        {departments.length > 1 && (
          <DepartmentFilter
            departments={departments}
            current={dept}
            params={{
              view: "list",
              date: iso === isoDate(today) ? undefined : iso,
              range: range === "today" ? undefined : range,
              status: status === "all" ? undefined : status,
            }}
          />
        )}

        {rows.length === 0 ? (
          <EmptyState
            icon={<CalendarDays strokeWidth={1.5} />}
            title="No appointments"
            message={
              status === "all"
                ? `Nothing is booked for ${range === "today" ? "this day" : "these days"}${dept ? ` in ${dept}` : ""}.`
                : `No ${STATUS_FILTERS[status].label.toLowerCase()} appointments in this range. Try All.`
            }
            action={
              status !== "all" ? (
                <Link href={href({ status: "all" })} className={buttonVariants({ variant: "secondary" })}>
                  Show all
                </Link>
              ) : undefined
            }
          />
        ) : (
          <div className="table-scroll relative lg:overflow-x-auto">
            <table role="table" aria-label="Appointments" className="w-full border-separate border-spacing-0 text-body max-lg:block lg:min-w-[880px]">
              <thead role="rowgroup" className="max-lg:sr-only">
                <tr role="row">
                  <th scope="col" role="columnheader" className={cn(HEAD, "w-[104px]")}>
                    Time
                  </th>
                  <th scope="col" role="columnheader" className={HEAD}>
                    Patient
                  </th>
                  <th scope="col" role="columnheader" className={HEAD}>
                    Consultant
                  </th>
                  <th scope="col" role="columnheader" className={HEAD}>
                    Reason
                  </th>
                  <th scope="col" role="columnheader" className={cn(HEAD, "w-[140px]")}>
                    Status
                  </th>
                  <th scope="col" role="columnheader" className={cn(HEAD, "w-[88px]")}>
                    <span className="sr-only">Open</span>
                  </th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.key} role="rowgroup" className="max-lg:block max-lg:divide-y max-lg:divide-line">
                  {range !== "today" && (
                    <tr role="row" className="max-lg:block">
                      <th
                        scope="rowgroup"
                        role="rowheader"
                        colSpan={6}
                        className="border-b border-line bg-surface-2 px-gutter-sm py-[7px] text-left font-normal max-lg:block sm:px-gutter"
                      >
                        <span className="flex flex-wrap items-baseline gap-x-[8px]">
                          <span className="microlabel text-ink-2">
                            {g.day.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
                          </span>
                          {g.key === todayIso && (
                            <span className="rounded-chip bg-accent px-[5px] text-[10px] font-semibold uppercase leading-[16px] tracking-[0.06em] text-white">
                              Today
                            </span>
                          )}
                          <span className="text-micro text-ink-3 tnum">{g.items.length} booked</span>
                        </span>
                      </th>
                    </tr>
                  )}
                  {g.items.map((r, i) => (
                    <tr key={r.id} role="row" className={cn(ROW, i % 2 === 1 && "lg:bg-surface-3/50")}>
                      <td
                        role="cell"
                        className={cn(
                          CELL,
                          "whitespace-nowrap font-semibold text-ink tnum max-lg:col-start-1 max-lg:row-span-4 max-lg:row-start-1 max-lg:pt-[1px] max-lg:text-label"
                        )}
                      >
                        {fmtTime(r.slotAt)}
                      </td>
                      <td role="cell" className={cn(CELL, "max-lg:col-span-2 max-lg:col-start-2 max-lg:row-start-1 max-lg:min-w-0")}>
                        <span className="flex items-center gap-[6px]">
                          <span className="min-w-0">
                            <Link
                              href={`/patients/${r.patientId}`}
                              title={r.patientName}
                              className="block truncate font-semibold text-ink underline-offset-2 hover:text-accent hover:underline lg:whitespace-nowrap"
                            >
                              {r.patientName}
                            </Link>
                            <span className="block truncate font-mono text-micro text-ink-3 tnum">
                              {r.uhid} · {ageSex(r.age, r.sex)}
                            </span>
                          </span>
                          <QuickViewButton patientId={r.patientId} name={r.patientName} />
                        </span>
                      </td>
                      <td role="cell" className={cn(CELL, "text-ink-2 max-lg:col-span-2 max-lg:col-start-2 max-lg:row-start-2 max-lg:min-w-0")}>
                        <span className="block truncate lg:whitespace-nowrap" title={`${r.consultantName} · ${r.department}`}>
                          <span className="text-ink-2">{r.consultantName}</span>
                          <span className="text-label text-ink-3 lg:block max-lg:before:content-['_·_']">{r.department}</span>
                        </span>
                      </td>
                      <td
                        role="cell"
                        className={cn(
                          CELL,
                          "truncate text-label text-ink-2 max-lg:col-span-2 max-lg:col-start-2 max-lg:row-start-3 max-lg:min-w-0 lg:max-w-[260px] xl:max-w-[360px] 2xl:max-w-[480px]"
                        )}
                        title={r.reason ?? undefined}
                      >
                        {r.reason ?? "–"}
                      </td>
                      <td role="cell" className={cn(CELL, "whitespace-nowrap max-lg:col-start-2 max-lg:row-start-4 max-lg:self-center max-lg:justify-self-start")}>
                        <ApptStatus status={r.status} />
                      </td>
                      <td role="cell" className={cn(CELL, "text-right max-lg:col-start-3 max-lg:row-start-4 max-lg:self-center max-lg:justify-self-end")}>
                        <Link
                          href={`/appointments/${r.id}`}
                          className="inline-flex min-h-[32px] items-center gap-[2px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:min-h-[40px] max-lg:-mr-[8px]"
                        >
                          Open
                          <ChevronRight size={14} strokeWidth={2} aria-hidden />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        )}
        {rows.length === LIMIT && (
          <p className="border-t border-line px-gutter-sm py-[10px] text-label text-ink-3 sm:px-gutter">
            Showing the first {LIMIT}. Narrow the range or status to see the rest.
          </p>
        )}
      </DashCard>
    </>
  );
}
