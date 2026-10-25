import { asc } from "drizzle-orm";
import { Plus, ReceiptText, Save } from "lucide-react";
import { db, service } from "@/lib/db";
import { BILL_CATEGORIES } from "@/lib/constants";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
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
              <Table>
                <THead>
                  <TR>
                    <TH>Service</TH>
                    <TH>Category</TH>
                    <TH numeric>Rate</TH>
                    <TH srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id} {...editingRow(r.id === editing?.id)}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>
                        <Badge tone="neutral">{r.category}</Badge>
                      </TD>
                      <TD numeric className="font-medium">
                        {inr(r.rate)}
                      </TD>
                      <TD className={ACTIONS_CELL}>
                        <EditLink section="/masters/services" id={r.id} name={r.name} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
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
