import Link from "next/link";
import { BadgeIndianRupee, GitBranch, IdCard, UserPlus } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/role-labels";
import { departments, staffList } from "@/lib/staff-data";
import { fmtIsoDate } from "@/lib/staff";

export const dynamic = "force-dynamic";

const S = STACK_652;
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

type Status = "active" | "left" | "all";

/**
 * Staff (hospital feedback step 5a, owner approval 18 Nov 2026): every staff
 * record, with or without a login, filtered by department and status (those
 * still working here by default). Each row opens the record to edit. The
 * administrator's only: Staff is in no other role's menu.
 */
export default async function StaffPage({
  searchParams,
}: {
  searchParams: Promise<{ department?: string; status?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const depts = await departments();
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const status: Status = sp.status === "left" || sp.status === "all" ? sp.status : "active";
  const rows = await staffList({ departmentId, status });
  const filtered = !!departmentId || status !== "active";

  return (
    <>
      <PageHeader
        title="Staff"
        subtitle="Staff records, their departments and who they report to"
        actions={
          <>
            <Link href="/staff/reporting" className={buttonVariants({ variant: "secondary" })}>
              <GitBranch size={14} strokeWidth={2} aria-hidden />
              Reporting Lines
            </Link>
            <Link href="/staff/approval-limits" className={buttonVariants({ variant: "secondary" })}>
              <BadgeIndianRupee size={14} strokeWidth={2} aria-hidden />
              Approval Limits
            </Link>
            <Link href="/staff/new" className={buttonVariants({ variant: "primary" })}>
              <UserPlus size={15} strokeWidth={2} aria-hidden />
              Add Staff
            </Link>
          </>
        }
      />
      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[220px]">
            <Label htmlFor="staff-department">Department</Label>
            <Select id="staff-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
              <option value="">All departments</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[180px]">
            <Label htmlFor="staff-status">Status</Label>
            <Select id="staff-status" name="status" defaultValue={status}>
              <option value="active">Active</option>
              <option value="left">Left</option>
              <option value="all">All</option>
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && <ClearFiltersLink href="/staff" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "person" : "people"}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<IdCard strokeWidth={1.75} />}
            title={filtered ? "No staff match these filters" : "No staff records yet"}
            message={filtered ? "Try another department or status." : "Add the first staff record with Add Staff."}
          />
        ) : (
          <div className="@container">
            <Table role="table" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <TR role="row">
                  <TH role="columnheader">Name</TH>
                  <TH role="columnheader">Department</TH>
                  <TH role="columnheader">Reports To</TH>
                  <TH role="columnheader">Login</TH>
                  <TH role="columnheader">Status</TH>
                  <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                </TR>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((r) => (
                  <TR key={r.id} role="row" className={S.row}>
                    <td role="cell" className={stackCell(S, { full: true })}>
                      <span className="block font-medium text-ink">{r.name}</span>
                      <span className="block text-caption text-ink-3">
                        {r.employeeNo} · {r.designation}
                      </span>
                    </td>
                    <td role="cell" data-label="Department" className={stackCell(S, { label: true }, "text-ink-2")}>
                      {r.department}
                    </td>
                    <td role="cell" data-label="Reports To" className={stackCell(S, { label: true }, "text-ink-2")}>
                      {r.managerName ?? <span className="text-ink-3">None</span>}
                    </td>
                    <td role="cell" data-label="Login" className={stackCell(S, { label: true }, "text-ink-2")}>
                      {r.loginName ? (
                        <span>
                          {r.loginName}
                          <span className="block text-caption text-ink-3">{ROLE_LABEL[r.loginRole ?? ""] ?? r.loginRole}</span>
                        </span>
                      ) : (
                        <span className="text-ink-3">No login</span>
                      )}
                    </td>
                    <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                      {r.status === "left" ? (
                        <Badge tone="neutral" dot>{`Left ${fmtIsoDate(r.leftOn)}`}</Badge>
                      ) : (
                        <Badge tone="ok" dot>
                          Active
                        </Badge>
                      )}
                    </td>
                    <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                      <Link href={`/staff/${r.id}`} aria-label={`Edit ${r.name}`} className={ROW_ACTION}>
                        Edit
                      </Link>
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
