import { asc, sql } from "drizzle-orm";
import { CalendarOff, Plus, Save } from "lucide-react";
import { db, leaveRequest, leaveType } from "@/lib/db";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveLeaveType } from "@/app/actions/leave";
import { MastersNav } from "../_lib/nav";
import { ACTIONS_CELL, EditLink, FormFooter, FormNote, MasterColumns, MastersHeader, editingRow } from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";
import { fmtBalance } from "@/lib/leave";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const S = STACK_550;
const NUM = "tnum tabular-nums @min-[550px]:text-right";

/**
 * Leave types (hospital feedback step 5d, owner approval 18 Nov 2026): the
 * kinds of leave staff apply for (Casual, Sick, Earned, Leave without pay),
 * each with its annual entitlement, the days a staff member's balance opens
 * with each year. Leave without pay tracks no balance. Never deleted: an
 * inactive type is not offered for new applications, and its requests and
 * balances keep it. The administrator's only (saveLeaveType).
 */
export default async function MastersLeaveTypesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(leaveType).orderBy(asc(leaveType.name));
  const counts = await db
    .select({ leaveTypeId: leaveRequest.leaveTypeId, n: sql<number>`count(*)::int` })
    .from(leaveRequest)
    .groupBy(leaveRequest.leaveTypeId);
  const requests = new Map(counts.map((c) => [c.leaveTypeId, c.n]));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const inactiveCount = rows.filter((r) => !r.active).length;

  return (
    <>
      <MastersHeader section="/masters/leave-types" subtitle="The kinds of leave staff apply for, and the days each one allows a year" />
      <MastersNav active="/masters/leave-types" />

      <MasterColumns
        list={
          <Panel
            title={`Leave Types (${rows.length})`}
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
                icon={<CalendarOff strokeWidth={1.75} />}
                title="No leave types"
                message="Add the first leave type with the Add Leave Type form. Staff can apply for leave once one is active."
              />
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Leave type</TH>
                      <TH role="columnheader" numeric>
                        Days a year
                      </TH>
                      <TH role="columnheader">Status</TH>
                      <TH role="columnheader" numeric>
                        Requests
                      </TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(r.id === editing?.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          {r.name}
                          {!r.tracksBalance && <span className="block text-caption font-normal text-ink-3">No balance: unpaid</span>}
                        </td>
                        <td role="cell" data-label="Days a year" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                          {r.tracksBalance && r.annualEntitlement !== null ? fmtBalance(r.annualEntitlement) : <span className="text-ink-3">None</span>}
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                          <Badge tone={r.active ? "ok" : "neutral"} dot>
                            {r.active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td role="cell" data-label="Requests" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                          {requests.get(r.id) ?? 0}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/leave-types" id={r.id} name={r.name} />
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Leave Type"}>
            <form action={saveLeaveType} key={editing?.id ?? "new"}>
              <NoImplicitSubmit />
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required maxLength={60} placeholder="e.g. Casual leave" />
                </Field>
                {editing ? (
                  <Field label="Balance" span={6} hint="Chosen when the type was added; it does not change.">
                    <Input value={editing.tracksBalance ? "Tracks a balance" : "No balance (unpaid)"} readOnly disabled />
                  </Field>
                ) : (
                  <Field label="Balance" required span={6}>
                    <Select name="kind" defaultValue="balance" required>
                      <option value="balance">Tracks a balance</option>
                      <option value="unpaid">No balance (leave without pay)</option>
                    </Select>
                  </Field>
                )}
                <Field
                  label="Days a Year"
                  span={6}
                  hint={
                    editing
                      ? editing.tracksBalance
                        ? "Whole or half days, e.g. 12 or 7.5."
                        : "Leave without pay has no entitlement."
                      : "Whole or half days, e.g. 12 or 7.5. Leave blank for leave without pay."
                  }
                >
                  <Input
                    name="entitlement"
                    inputMode="decimal"
                    defaultValue={editing?.annualEntitlement !== null && editing?.annualEntitlement !== undefined ? fmtBalance(editing.annualEntitlement) : ""}
                    disabled={!!editing && !editing.tracksBalance}
                    maxLength={5}
                    autoComplete="off"
                  />
                </Field>
                <Field label="Status" required span={6}>
                  <Select name="active" defaultValue={editing && !editing.active ? "inactive" : "active"} required>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </Field>
              </FieldGrid>
              <FormNote>
                Each staff member&apos;s balance opens at the days a year for the type. A change applies to balances opened after it; a balance
                already opened is adjusted on Staff Leave, Balances. An inactive type is not offered for new applications.
              </FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Leave Type"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
