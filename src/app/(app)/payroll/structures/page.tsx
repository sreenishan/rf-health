import Link from "next/link";
import { IdCard } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { inr } from "@/lib/money";
import { payrollDepartments, structureList } from "@/lib/payroll-data";
import { deductionsOf, earningsOf } from "@/lib/payroll";
import { PayrollTabs } from "../_components/payroll-tabs";

export const dynamic = "force-dynamic";

const S = STACK_652;
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Salary Structures (hospital feedback step 5f): every staff member working
 * here (or every record), by department, with the structure in force today
 * (earnings, fixed deductions, the month's pay before leave) or "Not set",
 * and a structure starting later. Each opens on the staff member's
 * structures, to add one (a raise) or correct one.
 */
export default async function SalaryStructuresPage({
  searchParams,
}: {
  searchParams: Promise<{ department?: string; show?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const today = isoDate(new Date());
  const depts = await payrollDepartments();
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const all = sp.show === "all";
  const rows = await structureList(today, { departmentId, all });
  const notSet = rows.filter((r) => !r.current && r.status === "active").length;
  const filtered = !!departmentId || all;

  return (
    <>
      <PageHeader title="Payroll" subtitle="Each staff member's salary structure: earnings and the fixed deductions Accounts enters" />
      <PayrollTabs current="structures" />

      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="structures-department">Department</Label>
            <Select id="structures-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
              <option value="">All departments</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="structures-show">Staff</Label>
            <Select id="structures-show" name="show" defaultValue={all ? "all" : ""}>
              <option value="">Working here</option>
              <option value="all">Including those who left</option>
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && <ClearFiltersLink href="/payroll/structures" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> staff
            {notSet > 0 && <span className="text-warn">· {notSet} not set</span>}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<IdCard strokeWidth={1.75} />}
            title={filtered ? "No staff match these filters" : "No staff records yet"}
            message={filtered ? "Try another department, or include those who left." : "Staff records are added on Staff by the administrator."}
          />
        ) : (
          <div className="@container">
            <Table role="table" className={S.table} aria-label="Salary structures">
              <THead role="rowgroup" className={S.head}>
                <TR role="row">
                  <TH role="columnheader">Staff</TH>
                  <TH role="columnheader">In Force Today</TH>
                  <TH role="columnheader" className="text-right">
                    Earnings
                  </TH>
                  <TH role="columnheader" className="text-right">
                    Fixed Deductions
                  </TH>
                  <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                </TR>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((r) => (
                  <TR key={r.id} role="row" className={S.row}>
                    <td role="cell" className={stackCell(S, { full: true })}>
                      <Link href={`/payroll/structures/${r.id}`} className="font-medium text-ink hover:text-accent">
                        {r.name}
                      </Link>
                      <span className="block text-caption text-ink-3">
                        {r.employeeNo} · {r.designation} · {r.department}
                        {r.status === "left" ? " · Left" : ""}
                      </span>
                    </td>
                    <td role="cell" data-label="In Force Today" className={stackCell(S, { label: true }, "text-ink-2")}>
                      {r.current ? (
                        <>
                          From {fmtIsoDate(r.current.effectiveFrom)}
                          {r.count > 1 && <span className="block text-caption text-ink-3">{r.count} structures on file</span>}
                        </>
                      ) : (
                        <Badge tone="warn">Not set</Badge>
                      )}
                      {r.upcoming && <span className="block text-caption text-info">Next from {fmtIsoDate(r.upcoming.effectiveFrom)}</span>}
                    </td>
                    <td role="cell" data-label="Earnings" className={stackCell(S, { label: true }, "tnum @min-[652px]:text-right")}>
                      {r.current ? inr(earningsOf(r.current)) : "–"}
                    </td>
                    <td role="cell" data-label="Fixed Deductions" className={stackCell(S, { label: true }, "tnum @min-[652px]:text-right")}>
                      {r.current ? inr(deductionsOf(r.current)) : "–"}
                    </td>
                    <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                      <Link href={`/payroll/structures/${r.id}`} aria-label={`Open ${r.name}'s salary structures`} className={ROW_ACTION}>
                        {r.current || r.upcoming ? "Open" : "Set"}
                      </Link>
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
        <p className="border-t border-line px-gutter-sm py-[12px] text-caption text-ink-3 sm:px-gutter">
          Doctors are consultants: their fees are not paid through this register unless a structure is set for them. Someone working with no
          structure is listed on the register as &quot;structure not set&quot; and is not paid.
        </p>
      </Panel>
    </>
  );
}
