import { asc, eq } from "drizzle-orm";
import { BedDouble, Plus, Save } from "lucide-react";
import { db, bed, ward } from "@/lib/db";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { saveBed } from "@/app/actions/masters";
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

/** The stored bed status as the master list shows it. */
const BED_STATUS_LABEL: Record<string, string> = {
  vacant: "Vacant",
  occupied: "Occupied",
  reserved: "Reserved",
  cleaning: "Cleaning",
  maintenance: "Maintenance",
};
/** The Bed Board's tones for the same states (housekeeping in its own tone, out of service neutral). */
const BED_STATUS_TONE: Record<string, BadgeTone> = {
  vacant: "ok",
  occupied: "info",
  reserved: "done",
  cleaning: "clean",
  maintenance: "neutral",
};

export const dynamic = "force-dynamic";

/**
 * A table from 550px of list (STACK_550): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. It needs about 480px.
 */
const S = STACK_550;

export default async function MastersBedsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const wards = await db.select().from(ward).orderBy(asc(ward.dailyRate));
  const rows = await db
      .select({ bed, wardName: ward.name })
      .from(bed)
      .innerJoin(ward, eq(ward.id, bed.wardId))
      .orderBy(asc(ward.dailyRate), asc(bed.bedNumber));
  const editing = edit ? rows.find((r) => r.bed.id === Number(edit))?.bed : undefined;

  return (
    <>
      <MastersHeader section="/masters/beds" subtitle="Every bed, its ward and its state" />
      <MastersNav active="/masters/beds" />

      <MasterColumns
        list={
          <Panel title={`Beds (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<BedDouble strokeWidth={1.75} />}
                title="No beds"
                message="Add the first bed with the Add Bed form."
              />
            ) : (
              // A table from 550px of list, stacked records on a phone (STACK_550): the status and Edit never
              // go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Bed No.</TH>
                      <TH role="columnheader">Ward</TH>
                      <TH role="columnheader">Status</TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.bed.id} role="row" {...editingRow(editing?.id === r.bed.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium tnum @min-[550px]:whitespace-nowrap")}>
                          {r.bed.bedNumber}
                        </td>
                        <td role="cell" data-label="Ward" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {r.wardName}
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                          <Badge tone={BED_STATUS_TONE[r.bed.status] ?? "neutral"} dot>
                            {BED_STATUS_LABEL[r.bed.status] ?? r.bed.status}
                          </Badge>
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/beds" id={r.bed.id} name={r.bed.bedNumber} />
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
          <Panel title={editing ? `Edit ${editing.bedNumber}` : "Add Bed"}>
            <form action={saveBed} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Bed Number" required span={12}>
                  <Input name="bedNumber" defaultValue={editing?.bedNumber} required />
                </Field>
                <Field
                  label="Ward"
                  required={!editing || editing.status === "vacant"}
                  span={12}
                  hint={
                    editing && editing.status === "occupied"
                      ? "This bed is currently occupied, so its ward stays fixed until it is vacated."
                      : undefined
                  }
                >
                  <Select
                    name="wardId"
                    defaultValue={editing?.wardId}
                    disabled={!!editing && editing.status === "occupied"}
                  >
                    {wards.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FieldGrid>
              <FormNote>Occupied/vacant is written by admission and discharge, never edited here.</FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Bed"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
