import { redirect } from "next/navigation";
import { PackageSearch } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { deptRequestDepartments, deptRequestList, openDeptRequestCount } from "@/lib/department-request-data";
import {
  DEPT_KIND_SHORT,
  DEPT_OPEN_STATUSES,
  DEPT_STATUS_LABEL,
  isDeptKind,
  isDeptStatus,
  type DeptRequestKind,
  type DeptRequestStatus,
} from "@/lib/department-requests";
import { DeptRequestTable } from "../dept-requests/_components/dept-request-ui";

export const dynamic = "force-dynamic";

const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
/** The most rows the list shows; a filter narrows it. */
const LIMIT = 300;

/**
 * All Department Requests (owner decisions, 29 Nov 2026): every department's
 * replace and add requests, for the administrator and a login granted
 * Department Requests (requirePageAccess opens it through the module,
 * MODULE_NAV; the page asks hasModule again). Open ones (with the
 * maintenance team, an approver or the raiser) by default, or one status,
 * one kind, one department; each opens on its page with its steps. A
 * module holder reads them here; deciding stays with the maintenance team,
 * the approvers up each raiser's line and the administrator, who may decide
 * any pending request from its page.
 */
export default async function AllDepartmentRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; kind?: string; department?: string }>;
}) {
  const me = await requirePageAccess();
  if (!(await hasModule(me, "department_requests"))) redirect("/no-access");
  const sp = await searchParams;
  const status: DeptRequestStatus | "open" | "all" = sp.status === "all" ? "all" : sp.status && isDeptStatus(sp.status) ? sp.status : "open";
  const kind: DeptRequestKind | undefined = sp.kind && isDeptKind(sp.kind) ? sp.kind : undefined;
  const [depts, open] = await Promise.all([deptRequestDepartments(), openDeptRequestCount()]);
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const rows = await deptRequestList({
    status: status === "all" ? undefined : status === "open" ? DEPT_OPEN_STATUSES : [status],
    kind,
    departmentIds: departmentId ? [departmentId] : undefined,
    order: status === "open" ? "oldest" : "raised",
    limit: LIMIT,
  });
  const filtered = status !== "open" || !!kind || !!departmentId;

  return (
    <>
      <PageHeader
        title="All Department Requests"
        subtitle={`Every department's replace and add requests, and where each stands${open > 0 ? ` · ${open} open` : ""}`}
      />

      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[220px]">
            <Label htmlFor="dept-requests-status">Status</Label>
            <Select id="dept-requests-status" name="status" defaultValue={status}>
              <option value="open">Open (checking, awaiting approval or returned)</option>
              {(Object.keys(DEPT_STATUS_LABEL) as DeptRequestStatus[]).map((s) => (
                <option key={s} value={s}>
                  {DEPT_STATUS_LABEL[s]}
                </option>
              ))}
              <option value="all">All</option>
            </Select>
          </div>
          <div className="w-full sm:w-[180px]">
            <Label htmlFor="dept-requests-kind">Kind</Label>
            <Select id="dept-requests-kind" name="kind" defaultValue={kind ?? ""}>
              <option value="">Both kinds</option>
              {(Object.keys(DEPT_KIND_SHORT) as DeptRequestKind[]).map((k) => (
                <option key={k} value={k}>
                  {DEPT_KIND_SHORT[k]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[220px]">
            <Label htmlFor="dept-requests-department">Department</Label>
            <Select id="dept-requests-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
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
          {filtered && <ClearFiltersLink href="/all-department-requests" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "request" : "requests"}
            {rows.length === LIMIT ? " (the latest)" : ""}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<PackageSearch strokeWidth={1.75} />}
            title={filtered ? "No requests match these filters" : "No request is open"}
            message={filtered ? "Try another status, kind or department." : "Every request has been decided or withdrawn. Choose All to see past requests."}
          />
        ) : (
          <DeptRequestTable rows={rows} showDepartment label="All department requests" />
        )}
      </Panel>
      {me.role === "admin" && (
        <p className="mt-[12px] text-caption text-ink-3">As the administrator, you may decide any pending request from its page, at any step.</p>
      )}
    </>
  );
}
