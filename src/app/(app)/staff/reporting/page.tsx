import Link from "next/link";
import { GitBranch } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { requirePageAccess } from "@/lib/auth";
import { departments, staffList } from "@/lib/staff-data";
import { reportingTree } from "@/lib/staff";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const FILTER_BAR = "flex flex-wrap items-end gap-[12px] text-body-sm";

/**
 * Reporting Lines (hospital feedback step 5a): each department's staff still
 * working here as an indented tree, each person under their reporting
 * manager. Someone whose manager is in another department heads a tree here,
 * with the manager named beside them. One department, or all of them.
 */
export default async function ReportingLinesPage({ searchParams }: { searchParams: Promise<{ department?: string }> }) {
  await requirePageAccess();
  const sp = await searchParams;
  const depts = await departments();
  const chosen = depts.find((d) => String(d.id) === sp.department);
  const rows = await staffList({ departmentId: chosen?.id, status: "active" });
  const shown = (chosen ? [chosen] : depts).filter((d) => rows.some((r) => r.departmentId === d.id));
  const deptName = new Map(depts.map((d) => [d.id, d.name]));

  return (
    <>
      <PageHeader
        title="Reporting Lines"
        subtitle="Who reports to whom, department by department (staff still working here)"
        actions={<BackLink href="/staff">Back to Staff</BackLink>}
      />
      <form method="get" className={cn(FILTER_BAR, "mb-[20px]")}>
        <div className="w-full sm:w-[240px]">
          <Label htmlFor="lines-department">Department</Label>
          <Select id="lines-department" name="department" defaultValue={chosen ? String(chosen.id) : ""}>
            <option value="">All departments</option>
            {depts.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>
          Show
        </button>
      </form>

      {shown.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<GitBranch strokeWidth={1.75} />}
            title="No staff to show"
            message={chosen ? `Nobody works in ${chosen.name} now.` : "Add staff records on the Staff screen."}
          />
        </Panel>
      ) : (
        <div className="grid grid-cols-1 gap-stack xl:grid-cols-2">
          {shown.map((d) => {
            const people = rows.filter((r) => r.departmentId === d.id);
            const tree = reportingTree(people);
            return (
              <Panel key={d.id} title={`${d.name} (${people.length})`}>
                <ul className="flex flex-col gap-[2px]" aria-label={`${d.name} reporting lines`}>
                  {tree.map(({ item: p, depth }) => (
                    <li
                      key={p.id}
                      className="flex min-w-0 items-baseline gap-[8px] py-[4px]"
                      style={{ paddingLeft: `${Math.min(depth, 6) * 20}px` }}
                    >
                      {depth > 0 && (
                        <span aria-hidden className="text-ink-3">
                          └
                        </span>
                      )}
                      <span className="min-w-0">
                        <Link href={`/staff/${p.id}`} className="font-medium text-ink hover:text-accent">
                          {p.name}
                        </Link>
                        <span className="text-caption text-ink-3"> · {p.designation}</span>
                        {depth === 0 && p.managerName && (
                          <span className="block text-caption text-ink-3">
                            Reports to {p.managerName}
                            {p.managerDepartmentId && p.managerDepartmentId !== d.id ? ` (${deptName.get(p.managerDepartmentId) ?? "another department"})` : " (has left)"}
                          </span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </Panel>
            );
          })}
        </div>
      )}
    </>
  );
}
