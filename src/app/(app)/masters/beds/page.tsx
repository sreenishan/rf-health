import { asc, eq } from "drizzle-orm";
import { BedDouble, Plus, Save } from "lucide-react";
import { db, bed, ward } from "@/lib/db";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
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
  count,
  editingRow,
  facts,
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

  const wardsWithBeds = new Set(rows.map((r) => r.bed.wardId)).size;
  const vacant = rows.filter((r) => r.bed.status === "vacant").length;
  const occupied = rows.filter((r) => r.bed.status === "occupied").length;

  return (
    <>
      <PageHeader
        title="Masters & Administration"
        subtitle={facts(
          rows.length > 0 && `${count(rows.length, "bed")} in ${count(wardsWithBeds, "ward")}`,
          rows.length > 0 && `${vacant.toLocaleString("en-IN")} vacant`,
          rows.length > 0 && `${occupied.toLocaleString("en-IN")} occupied`
        )}
      />
      <MastersNav active="/masters/beds" />

      <MasterColumns
        list={
          <Panel title="All Beds" bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<BedDouble strokeWidth={1.75} />}
                title="No beds"
                message="Add the first bed with the Add Bed form."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Bed No.</TH>
                    <TH>Ward</TH>
                    <TH>Status</TH>
                    <TH srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.bed.id} {...editingRow(editing?.id === r.bed.id)}>
                      <TD className="font-medium tnum">{r.bed.bedNumber}</TD>
                      <TD className="text-ink-2">{r.wardName}</TD>
                      <TD>
                        <Badge tone={BED_STATUS_TONE[r.bed.status] ?? "neutral"} dot>
                          {BED_STATUS_LABEL[r.bed.status] ?? r.bed.status}
                        </Badge>
                      </TD>
                      <TD className={ACTIONS_CELL}>
                        <EditLink section="/masters/beds" id={r.bed.id} name={r.bed.bedNumber} />
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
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
