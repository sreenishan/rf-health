import Link from "next/link";
import { BadgeIndianRupee, GitBranch, ListChecks } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { pendingRequestCount, requestDepartments, requestList } from "@/lib/request-data";
import { REQUEST_STATUS_LABEL, REQUEST_TYPE_LABEL, isRequestStatus, isRequestType, type RequestStatus, type RequestType } from "@/lib/requests";
import { RequestTable } from "../requests/_components/request-ui";

export const dynamic = "force-dynamic";

const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
/** The most rows the list shows; a filter narrows it. */
const LIMIT = 300;

/**
 * All Requests (hospital feedback step 5e, owner approval 18 Nov 2026):
 * every staff member's approval requests, for the administrator and a login
 * granted Requests (requirePageAccess opens it through the module,
 * MODULE_NAV). Open ones (pending or returned) by default, or one status,
 * one type, one department; each opens on its page with its steps. A
 * Requests-granted login reads them here; deciding stays with the managers
 * in each request's line and the administrator.
 */
export default async function AllRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; type?: string; department?: string }>;
}) {
  const me = await requirePageAccess();
  const sp = await searchParams;
  const status: RequestStatus | "open" | "all" =
    sp.status === "all" ? "all" : sp.status && isRequestStatus(sp.status) ? sp.status : "open";
  const type: RequestType | undefined = sp.type && isRequestType(sp.type) ? sp.type : undefined;
  const [depts, pending] = await Promise.all([requestDepartments(), pendingRequestCount()]);
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const rows = await requestList({
    status: status === "all" ? undefined : status === "open" ? ["pending", "returned"] : [status],
    type,
    departmentId,
    order: status === "open" || status === "pending" ? "submitted" : "raised",
    limit: LIMIT,
  });
  const filtered = status !== "open" || !!type || !!departmentId;

  return (
    <>
      <PageHeader
        title="All Requests"
        subtitle={`Every staff request and where it is in its approval line${pending > 0 ? ` · ${pending} awaiting approval` : ""}`}
        actions={
          me.role === "admin" ? (
            <>
              <Link href="/staff/reporting" className={buttonVariants({ variant: "secondary" })}>
                <GitBranch size={14} strokeWidth={2} aria-hidden />
                Reporting Lines
              </Link>
              <Link href="/staff/approval-limits" className={buttonVariants({ variant: "secondary" })}>
                <BadgeIndianRupee size={14} strokeWidth={2} aria-hidden />
                Approval Limits
              </Link>
            </>
          ) : undefined
        }
      />

      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="requests-status">Status</Label>
            <Select id="requests-status" name="status" defaultValue={status}>
              <option value="open">Open (awaiting approval or returned)</option>
              {(Object.keys(REQUEST_STATUS_LABEL) as RequestStatus[]).map((s) => (
                <option key={s} value={s}>
                  {REQUEST_STATUS_LABEL[s]}
                </option>
              ))}
              <option value="all">All</option>
            </Select>
          </div>
          <div className="w-full sm:w-[180px]">
            <Label htmlFor="requests-type">Type</Label>
            <Select id="requests-type" name="type" defaultValue={type ?? ""}>
              <option value="">All types</option>
              {(Object.keys(REQUEST_TYPE_LABEL) as RequestType[]).map((t) => (
                <option key={t} value={t}>
                  {REQUEST_TYPE_LABEL[t]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[220px]">
            <Label htmlFor="requests-department">Raiser&apos;s Department</Label>
            <Select id="requests-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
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
          {filtered && <ClearFiltersLink href="/staff-requests" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "request" : "requests"}
            {rows.length === LIMIT ? " (the latest)" : ""}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<ListChecks strokeWidth={1.75} />}
            title={filtered ? "No requests match these filters" : "No request is open"}
            message={filtered ? "Try another status, type or department." : "Every request has been decided or withdrawn. Choose All to see past requests."}
          />
        ) : (
          <RequestTable rows={rows} showRaiser label="All staff requests" />
        )}
      </Panel>
    </>
  );
}
