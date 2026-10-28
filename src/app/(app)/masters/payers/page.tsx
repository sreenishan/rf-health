import { asc } from "drizzle-orm";
import { Landmark, Plus, Save } from "lucide-react";
import { db, payer } from "@/lib/db";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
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
  editingRow,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table from 550px of list (STACK_550): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. The name wraps and the two figure headings take two lines where they must, so it needs about 450px.
 */
const S = STACK_550;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[550px]:text-right";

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

  return (
    <>
      <MastersHeader
        section="/masters/payers"
        subtitle="Every payer, its type, the patient's co-pay and the room rate it covers"
      />
      <MastersNav active="/masters/payers" />

      <MasterColumns
        list={
          <Panel title={`Payers (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Landmark strokeWidth={1.75} />}
                title="No payers"
                message="Add the first payer with the Add Payer form."
              />
            ) : (
              // A table from 550px of list, stacked records on a phone (STACK_550): the co-pay, the covered room
              // rate and Edit never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Payer</TH>
                      <TH role="columnheader">Type</TH>
                      <TH role="columnheader" numeric className="whitespace-normal">
                        Patient <span className="whitespace-nowrap">Co-Pay</span>
                      </TH>
                      <TH role="columnheader" numeric className="whitespace-normal">
                        Covered Room Rate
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
                        <td role="cell" data-label="Type" className={stackCell(S, { label: true })}>
                          <Badge tone={r.type === "cash" ? "neutral" : "info"}>
                            {PAYER_TYPE_LABEL[r.type] ?? r.type}
                          </Badge>
                        </td>
                        <td role="cell" data-label="Patient Co-Pay" className={stackCell(S, { label: true }, NUM)}>
                          {r.copayPercent}%
                        </td>
                        <td role="cell" data-label="Covered Room Rate" className={stackCell(S, { label: true }, NUM)}>
                          {inr(r.coveredRoomRate)}/day
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/payers" id={r.id} name={r.name} />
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
