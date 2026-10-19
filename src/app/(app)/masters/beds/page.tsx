import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, bed, ward } from "@/lib/db";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge, type Tone } from "@/components/ui/badge";
import { saveBed } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

/** The stored bed status as the master list shows it. */
const BED_STATUS_LABEL: Record<string, string> = {
  vacant: "Vacant",
  occupied: "Occupied",
  reserved: "Reserved",
  cleaning: "Cleaning",
  maintenance: "Maintenance",
};
const BED_STATUS_TONE: Record<string, Tone> = {
  vacant: "ok",
  occupied: "info",
  reserved: "done",
  cleaning: "neutral",
  maintenance: "warn",
};

export const dynamic = "force-dynamic";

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
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/beds" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Beds (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No beds" message="Add the first bed with the Add Bed form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Bed No.</TH>
                    <TH>Ward</TH>
                    <TH>Status</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.bed.id}>
                      <TD className="font-medium">{r.bed.bedNumber}</TD>
                      <TD>{r.wardName}</TD>
                      <TD>
                        <Badge tone={BED_STATUS_TONE[r.bed.status] ?? "neutral"} dot>
                          {BED_STATUS_LABEL[r.bed.status] ?? r.bed.status}
                        </Badge>
                      </TD>
                      <TD>
                        <Link
                          href={`/masters/beds?edit=${r.bed.id}`}
                          aria-label={`Edit ${r.bed.bedNumber}`}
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
              <p className="mt-2 text-[11px] text-ink-3">
                Occupied/vacant is written by admission and discharge, never edited here.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Bed"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
