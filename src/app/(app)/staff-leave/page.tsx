import { CalendarRange } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { leaveDepartments, leaveList, leaveTypes, pendingCount, staffChoices } from "@/lib/leave-data";
import { LEAVE_STATUS_LABEL, isLeaveStatus, type LeaveStatus } from "@/lib/leave";
import { ApplyForm, LeaveTable } from "../leave/_components/leave-ui";
import { StaffLeaveTabs } from "./_components/staff-leave-tabs";

export const dynamic = "force-dynamic";

const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
/** The most rows the list shows; a filter narrows it. */
const LIMIT = 300;

/**
 * Staff Leave (hospital feedback step 5d, owner approval 18 Nov 2026): every
 * staff member's leave, for the administrator and a login granted Leave
 * (requirePageAccess opens it through the module, MODULE_NAV). Pending
 * requests first by default, or any status, for one department; each opens
 * on its page to decide or cancel. Beside it, applying on behalf of a staff
 * member without a login (ward boys, housekeeping, OT staff).
 */
export default async function StaffLeavePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; department?: string; leaveTypeId?: string; from?: string; to?: string; halfDay?: string; staffId?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const status: LeaveStatus | "all" = sp.status === "all" ? "all" : sp.status && isLeaveStatus(sp.status) ? sp.status : "pending";
  const [depts, types, noLogin, pending] = await Promise.all([
    leaveDepartments(),
    leaveTypes({ activeOnly: true }),
    staffChoices({ withoutLogin: true }),
    pendingCount(),
  ]);
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const rows = await leaveList({
    status: status === "all" ? undefined : [status],
    departmentId,
    order: status === "pending" ? "dates" : "applied",
    limit: LIMIT,
  });
  const filtered = status !== "pending" || !!departmentId;

  return (
    <>
      <PageHeader title="Staff Leave" subtitle="Every staff member's leave: decide, cancel and apply on behalf of staff without a login" />
      <StaffLeaveTabs current="requests" pending={pending} />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel bodyClassName="p-0">
            <form method="get" className={FILTER_BAR}>
              <div className="w-full sm:w-[200px]">
                <Label htmlFor="staff-leave-status">Status</Label>
                <Select id="staff-leave-status" name="status" defaultValue={status}>
                  {(Object.keys(LEAVE_STATUS_LABEL) as LeaveStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {LEAVE_STATUS_LABEL[s]}
                    </option>
                  ))}
                  <option value="all">All</option>
                </Select>
              </div>
              <div className="w-full sm:w-[220px]">
                <Label htmlFor="staff-leave-department">Department</Label>
                <Select id="staff-leave-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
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
              {filtered && <ClearFiltersLink href="/staff-leave" className="inline-flex h-[36px] items-center" />}
              <span className={TOTAL}>
                <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "request" : "requests"}
                {rows.length === LIMIT ? " (the latest)" : ""}
              </span>
            </form>
            {rows.length === 0 ? (
              <EmptyState
                icon={<CalendarRange strokeWidth={1.75} />}
                title={filtered ? "No leave requests match these filters" : "No leave is awaiting approval"}
                message={filtered ? "Try another status or department." : "Every request has been decided. Choose All to see past leave."}
              />
            ) : (
              <LeaveTable rows={rows} showStaff showRoute label="Staff leave requests" />
            )}
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Apply on Behalf">
            {noLogin.length === 0 ? (
              <p className="text-body-sm text-ink-3">Every active staff member has a login and applies for their own leave on My Leave.</p>
            ) : (
              <ApplyForm types={types} values={sp} staffChoices={noLogin} />
            )}
          </Panel>
        </div>
      </div>
    </>
  );
}
