import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, drug } from "@/lib/db";
import { DRUG_FORMS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveDrug } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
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

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/drugs" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Drug Formulary (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No drugs" message="Add the first formulary entry with the Add Drug form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Drug</TH>
                    <TH>Form</TH>
                    <TH>Strength</TH>
                    <TH numeric>Rate</TH>
                    <TH numeric>Reorder At</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>
                        <Badge tone="neutral">{r.form}</Badge>
                      </TD>
                      <TD className="text-ink-2">{r.strength ?? "–"}</TD>
                      <TD numeric>{inr(r.unitRate)}</TD>
                      <TD numeric>{r.reorderLevel}</TD>
                      <TD>
                        <Link
                          href={`/masters/drugs?edit=${r.id}`}
                          aria-label={`Edit ${r.name}`}
                          className="-mx-[8px] inline-flex h-[32px] items-center rounded-[6px] px-[8px] text-[12.5px] font-medium text-accent hover:bg-accent-soft hover:underline"
                        >
                          Edit
                        </Link>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        <div className="col-span-12 max-w-[720px] 2xl:col-span-4 2xl:max-w-none">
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
              <div className="mt-4 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Drug"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
