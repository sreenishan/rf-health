import { asc } from "drizzle-orm";
import { Plus, ReceiptText, Save } from "lucide-react";
import { db, service } from "@/lib/db";
import { BILL_CATEGORIES } from "@/lib/constants";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveService } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { ACTIONS_CELL, EditLink, FormFooter, MasterColumns, MastersHeader, editingRow } from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table from 550px of list (STACK_550): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. Its names wrap, so it needs about 450px.
 */
const S = STACK_550;

/**
 * Services & Tariffs: every chargeable service, its bill category and its rate. The list, then the Add or Edit
 * form (beside it from 2xl), on the Masters section pieces (_lib/section.tsx). Presentation only: the rows, the
 * form, its fields and its one-time submission token are as before.
 */
export default async function MastersServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(service).orderBy(asc(service.category), asc(service.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  return (
    <>
      <MastersHeader section="/masters/services" subtitle="Every chargeable service, its bill category and its rate" />
      <MastersNav active="/masters/services" />

      <MasterColumns
        list={
          <Panel title={`Service Master (${rows.length} items)`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<ReceiptText strokeWidth={1.75} />}
                title="No services"
                message="Add the first chargeable service with the Add Service form."
              />
            ) : (
              // A table from 550px of list (a tablet and wider), stacked records on a phone (STACK_550), so the
              // rate and Edit never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Service</TH>
                      <TH role="columnheader">Category</TH>
                      <TH role="columnheader" numeric>
                        Rate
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
                        <td role="cell" data-label="Category" className={stackCell(S, { label: true })}>
                          <Badge tone="neutral">{r.category}</Badge>
                        </td>
                        <td role="cell" data-label="Rate" className={stackCell(S, { label: true }, "font-medium tnum tabular-nums @min-[550px]:text-right")}>
                          {inr(r.rate)}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/services" id={r.id} name={r.name} />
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Service"}>
            <form action={saveService} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Category" required span={7}>
                  {/* A new service starts with no category chosen (UI-14). */}
                  <Select name="category" defaultValue={editing?.category ?? ""} required>
                    <option value="" disabled>
                      Choose a category…
                    </option>
                    {BILL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Rate (₹)" required span={5}>
                  <Input name="rate" type="number" min={0} defaultValue={editing?.rate} required />
                </Field>
              </FieldGrid>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Service"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
