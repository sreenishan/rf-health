import Link from "next/link";
import { asc, sql } from "drizzle-orm";
import { Hotel, Info, PencilLine } from "lucide-react";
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

/** A row's Edit link: a quiet accent action, 30px tall (40px on touch). Its name is "Edit <ward>". */
const EDIT_LINK =
  "-mx-[8px] inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]";

/** UI-38: the row whose form is open keeps the accent ground (and `data-editing`), so the edit reads as this row's. */
const EDITING_ROW = "bg-accent-soft/60 hover:bg-accent-soft/60";

/**
 * Wards: each ward's room type, its daily bed rate and how many beds it holds. The list on the left (the full
 * width below 1536px), the Add or Edit form beside it. Presentation only: the rows, the form, its fields and
 * its one-time submission token are as before.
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
      <PageHeader title="Wards" subtitle="Each ward's room type, daily rate and beds" />
      <MastersNav active="/masters/wards" />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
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
                    <TH className="w-[1%]">
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR
                      key={r.id}
                      data-editing={r.id === editing?.id || undefined}
                      className={r.id === editing?.id ? EDITING_ROW : undefined}
                    >
                      <TD className="font-medium">{r.name}</TD>
                      <TD className="text-ink-2">{r.roomType}</TD>
                      <TD numeric className="font-medium">
                        {inr(r.dailyRate)}
                      </TD>
                      <TD numeric className="text-ink-2">
                        {counts.get(r.id) ?? 0}
                      </TD>
                      <TD>
                        <Link
                          href={`/masters/wards?edit=${r.id}#edit-form`}
                          aria-label={`Edit ${r.name}`}
                          className={EDIT_LINK}
                        >
                          <PencilLine size={13} strokeWidth={2} aria-hidden />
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

        {/* UI-38: every Edit link lands here (#edit-form), clear of the sticky app header. */}
        <div id="edit-form" className="col-span-12 max-w-[720px] scroll-mt-[80px] 2xl:col-span-4 2xl:max-w-none">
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
              <p className="mt-[16px] flex items-start gap-[6px] text-caption text-ink-3">
                <Info size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                <span>A rate change applies to the next bed-day posted, never to a charge already billed.</span>
              </p>
              <div className="mt-[16px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
                <SubmitButton>{editing ? "Save Changes" : "Add Ward"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
