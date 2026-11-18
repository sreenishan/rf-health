import { asc, sql } from "drizzle-orm";
import { Network, Plus, Save } from "lucide-react";
import { db, department, staff } from "@/lib/db";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveDepartment } from "@/app/actions/administration";
import { MastersNav } from "../_lib/nav";
import { ACTIONS_CELL, EditLink, FormFooter, FormNote, MasterColumns, MastersHeader, editingRow } from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const S = STACK_550;
const NUM = "tnum tabular-nums @min-[550px]:text-right";

/**
 * Departments (hospital feedback step 5a, owner approval 18 Nov 2026): where
 * staff work (Administration, Nursing, Pharmacy, OT, Housekeeping, Accounts),
 * as distinct from a consultant's clinical specialty. The list with each
 * department's staff still working there, then the Add or Edit form. Never
 * deleted: an inactive department is not offered for new staff, and its staff
 * keep it. The administrator's only (saveDepartment).
 */
export default async function MastersDepartmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(department).orderBy(asc(department.name));
  const counts = await db
    .select({ departmentId: staff.departmentId, n: sql<number>`count(*) filter (where ${staff.status} = 'active')::int` })
    .from(staff)
    .groupBy(staff.departmentId);
  const working = new Map(counts.map((c) => [c.departmentId, c.n]));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const inactiveCount = rows.filter((r) => !r.active).length;

  return (
    <>
      <MastersHeader section="/masters/departments" subtitle="Where staff work: each department and how many staff work there" />
      <MastersNav active="/masters/departments" />

      <MasterColumns
        list={
          <Panel
            title={`Departments (${rows.length})`}
            actions={
              inactiveCount > 0 ? (
                <Badge tone="neutral" dot>
                  {`${inactiveCount} inactive`}
                </Badge>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                icon={<Network strokeWidth={1.75} />}
                title="No departments"
                message="Add the first department with the Add Department form."
              />
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Department</TH>
                      <TH role="columnheader">Status</TH>
                      <TH role="columnheader" numeric>
                        Staff
                      </TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(r.id === editing?.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          {r.name}
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                          <Badge tone={r.active ? "ok" : "neutral"} dot>
                            {r.active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td role="cell" data-label="Staff" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                          {working.get(r.id) ?? 0}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/departments" id={r.id} name={r.name} />
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>
        }
        form={
          <Panel title={editing ? `Edit ${editing.name}` : "Add Department"}>
            <form action={saveDepartment} key={editing?.id ?? "new"}>
              <NoImplicitSubmit />
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Department Name" required span={8}>
                  <Input name="name" defaultValue={editing?.name} required maxLength={80} />
                </Field>
                <Field label="Status" required span={4}>
                  <Select name="active" defaultValue={editing && !editing.active ? "inactive" : "active"} required>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </Field>
              </FieldGrid>
              <FormNote>An inactive department is not offered for new staff. Staff already in it keep it.</FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Department"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
