import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { cn } from "@/lib/utils";
import { leaveDepartments, leaveList, leaveViewer, type LeaveRow } from "@/lib/leave-data";
import { fmtDays, fmtLeaveDates, monthLabel, monthOf, monthRange, monthWeeks, shiftMonth } from "@/lib/leave";
import { LeaveTabs } from "../_components/leave-ui";

export const dynamic = "force-dynamic";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
/** The most names a day cell lists before "+N more". */
const PER_DAY = 3;
const NAV_BTN = buttonVariants({ variant: "secondary", size: "sm" });

/**
 * Team Calendar (hospital feedback step 5d): a month of who is on leave,
 * approved leave solid and leave awaiting approval outlined. Every login with
 * a staff record sees its own department, by name and status only (not the
 * type or the reason: those stay with the staff member, their manager and
 * the administrator). The administrator and a Leave-granted login see every
 * department, with a department filter, and each entry's type.
 */
export default async function LeaveCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; department?: string }>;
}) {
  const me = await requirePageAccess();
  const sp = await searchParams;
  const viewer = await leaveViewer(me);
  const approver = viewer.allLeave || viewer.isManager;
  const today = isoDate(new Date());
  const month = monthOf(sp.month, today);
  const { first, last } = monthRange(month);
  const depts = viewer.allLeave ? await leaveDepartments() : [];
  const departmentId = viewer.allLeave
    ? depts.find((d) => String(d.id) === sp.department)?.id
    : viewer.staff?.departmentId;
  const canSee = viewer.allLeave || !!viewer.staff;
  const rows = canSee
    ? await leaveList({ status: ["pending", "approved"], between: { first, last }, departmentId, order: "dates" })
    : [];
  const deptName = viewer.allLeave
    ? (depts.find((d) => d.id === departmentId)?.name ?? "All departments")
    : (viewer.staff?.department ?? "");
  const showType = viewer.allLeave;
  const href = (m: string) => {
    const p = new URLSearchParams({ month: m });
    if (viewer.allLeave && departmentId) p.set("department", String(departmentId));
    return `/leave/calendar?${p.toString()}`;
  };
  const onDay = (day: string) => rows.filter((r) => r.fromDate <= day && day <= r.toDate);
  const people = new Set(rows.map((r) => r.staffId)).size;

  return (
    <>
      <PageHeader title="My Leave" subtitle="Who is on leave, month by month" />
      <LeaveTabs current="calendar" approver={approver} awaiting={viewer.awaiting} />

      {!canSee ? (
        <Panel>
          <EmptyState
            icon={<CalendarDays strokeWidth={1.75} />}
            title="No staff record is linked to your login"
            message="The team calendar shows your department's leave. Ask the administrator to link your login to your staff record on Staff."
          />
        </Panel>
      ) : (
        <Panel
          title={
            <div className="flex min-w-0 flex-wrap items-center gap-[8px]">
              <h2 className="text-card-title font-semibold text-ink">{monthLabel(month)}</h2>
              <span className="text-body-sm text-ink-3">· {deptName}</span>
            </div>
          }
          actions={
            <>
              <Link href={href(shiftMonth(month, -1))} className={NAV_BTN} aria-label="Previous month">
                <ChevronLeft size={15} strokeWidth={2} aria-hidden />
              </Link>
              {month !== today.slice(0, 7) && (
                <Link href={href(today.slice(0, 7))} className={NAV_BTN}>
                  This Month
                </Link>
              )}
              <Link href={href(shiftMonth(month, 1))} className={NAV_BTN} aria-label="Next month">
                <ChevronRight size={15} strokeWidth={2} aria-hidden />
              </Link>
            </>
          }
          bodyClassName="p-0"
        >
          {viewer.allLeave && (
            <form method="get" className="flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter">
              <input type="hidden" name="month" value={month} />
              <div className="w-full sm:w-[240px]">
                <Label htmlFor="leave-calendar-department">Department</Label>
                <Select id="leave-calendar-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
                  <option value="">All departments</option>
                  {depts.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                      {d.active ? "" : " (inactive)"}
                    </option>
                  ))}
                </Select>
              </div>
              <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                Apply
              </button>
            </form>
          )}

          <div className="flex flex-wrap items-center gap-[12px] px-gutter-sm py-[10px] text-caption text-ink-3 sm:px-gutter">
            <span className="inline-flex items-center gap-[6px]">
              <span aria-hidden className="h-[12px] w-[18px] rounded-[3px] border border-ok-border bg-ok-soft" />
              Approved
            </span>
            <span className="inline-flex items-center gap-[6px]">
              <span aria-hidden className="h-[12px] w-[18px] rounded-[3px] border border-dashed border-warn bg-surface" />
              Awaiting approval
            </span>
            <span className="ml-auto">
              <span className="font-semibold text-ink tnum">{people}</span> {people === 1 ? "person" : "people"} on leave this month
            </span>
          </div>

          {/* The month as a grid from 768px, for the eye; the list beneath says the same to everyone (and is all a phone shows). */}
          <div aria-hidden className="hidden border-t border-line md:block">
            <div className="grid grid-cols-7 border-b border-line bg-surface-2 text-micro font-semibold uppercase tracking-[0.06em] text-ink-3">
              {WEEKDAYS.map((d) => (
                <div key={d} className="px-[8px] py-[6px]">
                  {d}
                </div>
              ))}
            </div>
            {monthWeeks(month).map((week, wi) => (
              <div key={wi} className="grid grid-cols-7 border-b border-line last:border-b-0">
                {week.map((day, di) => {
                  if (!day) return <div key={di} className="min-h-[96px] border-r border-line bg-surface-2/60 last:border-r-0" />;
                  const entries = onDay(day);
                  return (
                    <div
                      key={day}
                      className={cn(
                        "min-h-[96px] min-w-0 border-r border-line px-[6px] py-[6px] last:border-r-0",
                        di >= 5 && "bg-surface-2/40",
                        day === today && "bg-accent-soft/50"
                      )}
                    >
                      <p className={cn("text-caption tnum", day === today ? "font-semibold text-accent" : "text-ink-3")}>
                        {Number(day.slice(8))}
                      </p>
                      <ul className="mt-[4px] flex flex-col gap-[3px]">
                        {entries.slice(0, PER_DAY).map((r) => (
                          <li key={r.id}>
                            <Chip r={r} showType={showType} />
                          </li>
                        ))}
                        {entries.length > PER_DAY && (
                          <li className="px-[4px] text-micro text-ink-3">+{entries.length - PER_DAY} more</li>
                        )}
                      </ul>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="border-t border-line">
            {rows.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<CalendarDays strokeWidth={1.75} />}
                title={`Nobody is on leave in ${monthLabel(month)}`}
                message={viewer.allLeave ? "Try another month or department." : `No approved or pending leave in ${deptName} this month.`}
              />
            ) : (
              <ul className="divide-y divide-line" aria-label={`Leave in ${monthLabel(month)}`}>
                {rows.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-[12px] gap-y-[4px] px-gutter-sm py-[10px] sm:px-gutter">
                    <div className="min-w-0">
                      <p className="font-medium text-ink">{r.staffName}</p>
                      <p className="text-caption text-ink-3">
                        {fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)} · {fmtDays(r.days)}
                        {showType ? ` · ${r.typeName}` : ""}
                        {viewer.allLeave && !departmentId ? ` · ${r.department}` : ""}
                      </p>
                    </div>
                    <Badge tone={r.status === "approved" ? "ok" : "warn"} dot>
                      {r.status === "approved" ? "Approved" : "Awaiting approval"}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      )}
    </>
  );
}

/** One person's leave on a day: solid when approved, outlined while awaiting approval. */
function Chip({ r, showType }: { r: LeaveRow; showType: boolean }) {
  const pending = r.status === "pending";
  const words = `${r.staffName}, ${pending ? "awaiting approval" : "approved"}${showType ? `, ${r.typeName}` : ""}${r.halfDay ? ", half day" : ""}`;
  return (
    <span
      title={words}
      className={cn(
        "block truncate rounded-[4px] border px-[5px] py-[1px] text-micro font-medium",
        pending ? "border-dashed border-warn bg-surface text-warn" : "border-ok-border bg-ok-soft text-ok"
      )}
    >
      {r.staffName}
    </span>
  );
}
