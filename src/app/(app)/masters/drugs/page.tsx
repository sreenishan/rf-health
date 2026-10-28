import { asc } from "drizzle-orm";
import { Pill, Plus, Save } from "lucide-react";
import { db, drug } from "@/lib/db";
import { DRUG_FORMS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_600, stackCell } from "@/components/ui/stacked-table";
import { cn } from "@/lib/utils";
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
  editingRow,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table from 600px of list (STACK_600): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone and in a window of about 615-665px,
 * where a 550-600px card would scroll it sideways. The names wrap and Reorder At's heading takes two lines where it must, so
 * it needs at most about 590px (587 measured with a name like "Methylprednisolone" and seven-figure rates).
 */
const S = STACK_600;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[600px]:text-right";

export default async function MastersDrugsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(drug).orderBy(asc(drug.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  return (
    <>
      <MastersHeader section="/masters/drugs" subtitle="Every drug, its form, strength, rate and reorder level" />
      <MastersNav active="/masters/drugs" />

      <MasterColumns
        list={
          <Panel title={`Drug Formulary (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Pill strokeWidth={1.75} />}
                title="No drugs"
                message="Add the first formulary entry with the Add Drug form."
              />
            ) : (
              // A table from 600px of list, stacked records on a phone (STACK_600): the rate, the reorder level
              // and Edit never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Drug</TH>
                      <TH role="columnheader">Form</TH>
                      <TH role="columnheader">Strength</TH>
                      <TH role="columnheader" numeric>
                        Rate
                      </TH>
                      {/* Two lines only in a narrow card (the 609px card beside the form at 1536). */}
                      <TH role="columnheader" numeric className="@max-[700px]:whitespace-normal">
                        Reorder At
                      </TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(editing?.id === r.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          {r.name}
                        </td>
                        <td role="cell" data-label="Form" className={stackCell(S, { label: true })}>
                          <Badge tone="neutral">{r.form}</Badge>
                        </td>
                        <td role="cell" data-label="Strength" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {/* "228.5 mg / 5 mL": each side of " / " is one unit and the slash ends the first, so a
                              narrow line breaks only after it, never between a number and its unit. */}
                          {r.strength
                            ? r.strength.split(" / ").map((part, i, all) => (
                                <span key={i}>
                                  {i > 0 && " "}
                                  <span className="whitespace-nowrap">
                                    {part}
                                    {i < all.length - 1 && " /"}
                                  </span>
                                </span>
                              ))
                            : "–"}
                        </td>
                        <td role="cell" data-label="Rate" className={stackCell(S, { label: true }, NUM)}>
                          {inr(r.unitRate)}
                        </td>
                        <td role="cell" data-label="Reorder At" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                          {r.reorderLevel}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[600px]:w-[1%]")}>
                          <EditLink section="/masters/drugs" id={r.id} name={r.name} />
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
