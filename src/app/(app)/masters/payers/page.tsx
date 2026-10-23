import { asc } from "drizzle-orm";
import { Landmark, Plus, Save } from "lucide-react";
import { db, payer } from "@/lib/db";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { savePayer } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditLink,
  FormFooter,
  FormNote,
  MasterColumns,
  MastersHeader,
  count,
  editingRow,
  facts,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Cash",
  tpa: "TPA",
  corporate: "Corporate",
};

export default async function MastersPayersPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(payer).orderBy(asc(payer.type), asc(payer.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  // How many of each type, in the order the type list offers them.
  const byType = Object.entries(PAYER_TYPE_LABEL)
    .map(([type, label]) => ({ label, n: rows.filter((r) => r.type === type).length }))
    .filter((t) => t.n > 0)
    .map((t) => `${t.n.toLocaleString("en-IN")} ${t.label}`);

  return (
    <>
      <MastersHeader
        section="/masters/payers"
        subtitle={facts(rows.length > 0 && count(rows.length, "payer"), ...byType)}
      />
      <MastersNav active="/masters/payers" />

      <MasterColumns
        list={
          <Panel title="All Payers" bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Landmark strokeWidth={1.75} />}
                title="No payers"
                message="Add the first payer with the Add Payer form."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Payer</TH>
                    <TH>Type</TH>
                    <TH numeric>Patient Co-Pay</TH>
                    <TH numeric>Covered Room Rate</TH>
                    <TH srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id} {...editingRow(editing?.id === r.id)}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>
                        <Badge tone={r.type === "cash" ? "neutral" : "info"}>
                          {PAYER_TYPE_LABEL[r.type] ?? r.type}
                        </Badge>
                      </TD>
                      <TD numeric>{r.copayPercent}%</TD>
                      <TD numeric>{inr(r.coveredRoomRate)}/day</TD>
                      <TD className={ACTIONS_CELL}>
                        <EditLink section="/masters/payers" id={r.id} name={r.name} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        }
        form={
          <Panel title={editing ? `Edit ${editing.name}` : "Add Payer"}>
            <form action={savePayer} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Payer Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Type" required span={12}>
                  {/* A new payer starts with nothing chosen or filled in (UI-14). */}
                  <Select name="type" defaultValue={editing?.type ?? ""} required>
                    <option value="" disabled>
                      Choose a type…
                    </option>
                    <option value="cash">Cash</option>
                    <option value="tpa">TPA</option>
                    <option value="corporate">Corporate</option>
                  </Select>
                </Field>
                <Field label="Patient Co-Pay (%)" required span={6} hint="0 if the payer covers it all.">
                  <Input
                    name="copayPercent"
                    type="number"
                    min={0}
                    max={100}
                    defaultValue={editing?.copayPercent}
                    required
                  />
                </Field>
                <Field
                  label="Covered Room Rate (₹/day)"
                  required
                  span={6}
                  hint="0 puts all room rent on the patient."
                >
                  <Input
                    name="coveredRoomRate"
                    type="number"
                    min={0}
                    defaultValue={editing?.coveredRoomRate}
                    required
                  />
                </Field>
              </FieldGrid>
              <FormNote>Room rent above this rate becomes a patient-borne differential on the final bill.</FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Payer"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
