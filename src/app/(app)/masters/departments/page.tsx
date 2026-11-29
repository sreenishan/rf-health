import { asc, eq } from "drizzle-orm";
import { Network, Plus, Save, UserCheck } from "lucide-react";
import { appUser, db, department, staff } from "@/lib/db";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Notice } from "@/components/ui/notice";
import { saveDepartment, saveDepartmentHeads } from "@/app/actions/administration";
import { hodWarning } from "@/lib/hod-rules";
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
 *
 * Head of Department (owner, 29 Nov 2026; 0033): the list shows each
 * department's head and optional deputy, with a warning where one cannot act
 * (no login, a disabled login, left, or moved: hodWarning in
 * @/lib/hod-rules). Editing a department also offers the Head of Department
 * form under its own: the staff of that department still working here
 * (saveDepartmentHeads, the administrator's only).
 */
export default async function MastersDepartmentsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(department).orderBy(asc(department.name));
  // Every staff record with its login's state: to count each department's
  // staff, name its head and deputy, and offer the pickers (a few hundred rows at most).
  const people: Person[] = await db
    .select({
      id: staff.id,
      name: staff.name,
      designation: staff.designation,
      departmentId: staff.departmentId,
      status: staff.status,
      userId: staff.userId,
      loginActive: appUser.active,
    })
    .from(staff)
    .leftJoin(appUser, eq(appUser.id, staff.userId))
    .orderBy(asc(staff.name), asc(staff.id));
  const byId = new Map(people.map((p) => [p.id, p]));
  const working = new Map<number, number>();
  for (const p of people) if (p.status === "active") working.set(p.departmentId, (working.get(p.departmentId) ?? 0) + 1);
  const named = (deptId: number, sid: number | null) => {
    const p = sid === null ? undefined : byId.get(sid);
    return p ? { name: p.name, warning: hodWarning(deptId, p) } : null;
  };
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
                      <TH role="columnheader">Head / Deputy</TH>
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
                        <td role="cell" data-label="Head / Deputy" className={stackCell(S, { label: true }, "text-ink-2")}>
                          <HeadCell head={named(r.id, r.headStaffId)} deputy={named(r.id, r.deputyStaffId)} />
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
          <>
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
          {editing && <HeadsPanel department={editing} people={people} />}
          </>
        }
      />
    </>
  );
}

/** A staff record as this screen reads it: for the counts, the Head / Deputy cell and the pickers. */
type Person = {
  id: number;
  name: string;
  designation: string;
  departmentId: number;
  status: "active" | "left";
  userId: number | null;
  loginActive: boolean | null;
};

type Named = { name: string; warning: string | null } | null;

/** One line of the Head / Deputy cell: the name, its role, and a warning pill when that person cannot act. */
function HeadLine({ who, role }: { who: NonNullable<Named>; role: "Head" | "Deputy" }) {
  return (
    <span className="block">
      <span className={role === "Head" ? "text-ink" : undefined}>{who.name}</span>
      <span className="text-caption text-ink-3">{` · ${role}`}</span>
      {who.warning && (
        <span className="mt-[2px] block" title={who.warning}>
          <Badge tone="warn" dot>
            {who.warning.includes("no login") ? "No login" : "Cannot act"}
          </Badge>
          <span className="sr-only">{who.warning}</span>
        </span>
      )}
    </span>
  );
}

/** The list's Head / Deputy cell. */
function HeadCell({ head, deputy }: { head: Named; deputy: Named }) {
  if (!head && !deputy) return <span className="text-ink-3">Not named</span>;
  return (
    <>
      {head ? <HeadLine who={head} role="Head" /> : <span className="block text-ink-3">No head named</span>}
      {deputy && <HeadLine who={deputy} role="Deputy" />}
    </>
  );
}

/**
 * The Head of Department form for the department being edited: its head and
 * optional deputy, each chosen from the staff of this department still
 * working here, or None to clear. A head or deputy already named who has
 * since left or moved stays in the list, marked, so the form shows who is
 * named; the action refuses to keep them (saveDepartmentHeads), so the
 * administrator names someone else or chooses None.
 */
function HeadsPanel({ department: d, people }: { department: typeof department.$inferSelect; people: Person[] }) {
  const current = new Set([d.headStaffId, d.deputyStaffId].filter((v): v is number => v !== null));
  const choices = people.filter((p) => (p.departmentId === d.id && p.status === "active") || current.has(p.id));
  const warnings = [d.headStaffId, d.deputyStaffId]
    .map((sid) => (sid === null ? undefined : people.find((p) => p.id === sid)))
    .map((p) => (p ? hodWarning(d.id, p) : null))
    .filter((w): w is string => w !== null);
  const note = (p: Person) =>
    p.status !== "active" ? " (has left)" : p.departmentId !== d.id ? " (another department)" : p.userId === null ? " (no login)" : "";
  const options = choices.map((p) => (
    <option key={p.id} value={p.id}>
      {`${p.name} · ${p.designation}${note(p)}`}
    </option>
  ));
  return (
    <Panel title={`Head of ${d.name}`} className="mt-stack">
      <form action={saveDepartmentHeads}>
        <NoImplicitSubmit />
        <SubmissionToken />
        <input type="hidden" name="departmentId" value={d.id} />
        {warnings.length > 0 && (
          <Notice tone="warn" title="Check who is named" className="mb-[16px]">
            {warnings.map((w) => (
              <span key={w} className="block">
                {w}
              </span>
            ))}
          </Notice>
        )}
        <FieldGrid>
          <Field label="Head of Department" span={6}>
            <Select name="headStaffId" defaultValue={d.headStaffId ?? ""}>
              <option value="">None</option>
              {options}
            </Select>
          </Field>
          <Field label="Deputy (optional)" span={6}>
            <Select name="deputyStaffId" defaultValue={d.deputyStaffId ?? ""}>
              <option value="">None</option>
              {options}
            </Select>
          </Field>
        </FieldGrid>
        <FormNote>
          The head, or the deputy acting for them, raises this department&apos;s replace and add requests, so each needs
          a login linked on their staff record. Only staff of {d.name} still working here can be named.
        </FormNote>
        <FormFooter>
          <SubmitButton>
            <UserCheck size={15} strokeWidth={2} aria-hidden />
            Save Head and Deputy
          </SubmitButton>
        </FormFooter>
      </form>
    </Panel>
  );
}
