import { asc } from "drizzle-orm";
import { Pill, Plus, Save } from "lucide-react";
import { db, drug } from "@/lib/db";
import { DRUG_FORMS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveDrug } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditLink,
  FormFooter,
  MasterColumns,
  MastersHeader,
  count,
  editingRow,
  facts,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function MastersDrugsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(drug).orderBy(asc(drug.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  const forms = new Set(rows.map((r) => r.form)).size;

  return (
    <>
      <MastersHeader
        section="/masters/drugs"
        subtitle={facts(rows.length > 0 && count(rows.length, "drug"), rows.length > 0 && count(forms, "form"))}
      />
      <MastersNav active="/masters/drugs" />

      <MasterColumns
        list={
          <Panel title="All Drugs" bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Pill strokeWidth={1.75} />}
                title="No drugs"
                message="Add the first formulary entry with the Add Drug form."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Drug</TH>
                    <TH>Form</TH>
                    <TH>Strength</TH>
                    <TH numeric>Rate</TH>
                    <TH numeric>Reorder At</TH>
                    <TH srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id} {...editingRow(editing?.id === r.id)}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>
                        <Badge tone="neutral">{r.form}</Badge>
                      </TD>
                      <TD className="text-ink-2">{r.strength ?? "–"}</TD>
                      <TD numeric>{inr(r.unitRate)}</TD>
                      <TD numeric className="text-ink-2">
                        {r.reorderLevel}
                      </TD>
                      <TD className={ACTIONS_CELL}>
                        <EditLink section="/masters/drugs" id={r.id} name={r.name} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        }
        form={
          <Panel title={editing ? `Edit ${editing.name}` : "Add Drug"}>
            <form action={saveDrug} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Drug Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required placeholder="Tab. Paracetamol" />
                </Field>
                <Field label="Form" required span={6}>
                  <Select name="form" defaultValue={editing?.form ?? DRUG_FORMS[0]} required>
                    {DRUG_FORMS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Strength" span={6}>
                  <Input name="strength" defaultValue={editing?.strength ?? ""} placeholder="650mg" />
                </Field>
                <Field label="Unit Rate (₹)" required span={6}>
                  <Input name="unitRate" type="number" min={0} defaultValue={editing?.unitRate} required />
                </Field>
                <Field label="Reorder Level" required span={6}>
                  <Input
                    name="reorderLevel"
                    type="number"
                    min={0}
                    defaultValue={editing?.reorderLevel ?? 20}
                    required
                  />
                </Field>
                <Field label="Schedule" span={12} hint="e.g. Schedule H (optional).">
                  <Input name="scheduleClass" defaultValue={editing?.scheduleClass ?? ""} />
                </Field>
              </FieldGrid>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Drug"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
