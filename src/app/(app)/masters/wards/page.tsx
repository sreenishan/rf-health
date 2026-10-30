import { asc, sql } from "drizzle-orm";
import { Hotel, Plus, Save } from "lucide-react";
import { db, ward, bed } from "@/lib/db";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { cn } from "@/lib/utils";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { saveWard } from "@/app/actions/masters";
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
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. Its names wrap, so it needs about 480px.
 */
const S = STACK_550;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[550px]:text-right";

/**
 * Wards: each ward's room type, its daily bed rate and how many beds it holds. The list, then the Add or Edit
 * form (beside it from 2xl), on the Masters section pieces (_lib/section.tsx). Presentation only: the rows, the
 * form, its fields and its one-time submission token are as before.
 */
export default async function MastersWardsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(ward).orderBy(asc(ward.dailyRate));
  const bedCounts = await db
      .select({ wardId: bed.wardId, n: sql<number>`count(*)::int` })
      .from(bed)
      .groupBy(bed.wardId);
  const counts = new Map(bedCounts.map((r) => [r.wardId, r.n]));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  return (
    <>
      <MastersHeader section="/masters/wards" subtitle="Each ward's room type, daily rate and beds" />
      <MastersNav active="/masters/wards" />

      <MasterColumns
        list={
          <Panel title={`Wards (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Hotel strokeWidth={1.75} />}
                title="No wards"
                message="Add the first ward with the Add Ward form."
              />
            ) : (
              // A table from 550px of list, stacked records on a phone (STACK_550): Edit never goes behind a
              // sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Ward</TH>
                      <TH role="columnheader">Room Type</TH>
                      <TH role="columnheader" numeric>
                        Daily Rate
                      </TH>
                      <TH role="columnheader" numeric>
                        Beds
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
                        <td role="cell" data-label="Room Type" className={stackCell(S, { label: true }, "text-ink-2 @min-[550px]:whitespace-nowrap")}>
                          {r.roomType}
                        </td>
                        <td role="cell" data-label="Daily Rate" className={stackCell(S, { label: true }, cn(NUM, "font-medium"))}>
                          {inr(r.dailyRate)}
                        </td>
                        <td role="cell" data-label="Beds" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                          {counts.get(r.id) ?? 0}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/wards" id={r.id} name={r.name} />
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Ward"}>
            <form action={saveWard} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Ward Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Room Type" required span={7}>
                  <Input name="roomType" defaultValue={editing?.roomType} required />
                </Field>
                <Field label="Daily Rate (₹)" required span={5}>
                  <Input name="dailyRate" type="number" min={0} defaultValue={editing?.dailyRate} required />
                </Field>
              </FieldGrid>
              <FormNote>A rate change applies to the next bed-day posted, never to a charge already billed.</FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Ward"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
