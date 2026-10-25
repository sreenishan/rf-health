import { asc, sql } from "drizzle-orm";
import { Hotel, Plus, Save } from "lucide-react";
import { db, ward, bed } from "@/lib/db";
import { inr } from "@/lib/money";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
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
              <Table>
                <THead>
                  <TR>
                    <TH>Ward</TH>
                    <TH>Room Type</TH>
                    <TH numeric>Daily Rate</TH>
                    <TH numeric>Beds</TH>
                    <TH srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id} {...editingRow(r.id === editing?.id)}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD className="text-ink-2">{r.roomType}</TD>
                      <TD numeric className="font-medium">
                        {inr(r.dailyRate)}
                      </TD>
                      <TD numeric className="text-ink-2">
                        {counts.get(r.id) ?? 0}
                      </TD>
                      <TD className={ACTIONS_CELL}>
                        <EditLink section="/masters/wards" id={r.id} name={r.name} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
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
