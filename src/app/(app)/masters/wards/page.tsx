import Link from "next/link";
import { asc, eq, sql } from "drizzle-orm";
import { db, ward, bed } from "@/lib/db";
import { inr } from "@/lib/money";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { saveWard } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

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
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/wards" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Wards (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No wards" message="Add the first ward with the Add Ward form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Ward</TH>
                    <TH>Room Type</TH>
                    <TH numeric>Daily Rate</TH>
                    <TH numeric>Beds</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>{r.roomType}</TD>
                      <TD numeric>{inr(r.dailyRate)}</TD>
                      <TD numeric>{counts.get(r.id) ?? 0}</TD>
                      <TD>
                        <Link
                          href={`/masters/wards?edit=${r.id}`}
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
              <p className="mt-2 text-[11px] text-ink-3">
                A rate change applies to the next bed-day posted, never to a charge already billed.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Ward"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
