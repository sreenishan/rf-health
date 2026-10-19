import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, payer } from "@/lib/db";
import { inr } from "@/lib/money";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { savePayer } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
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

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/payers" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Payers (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No payers" message="Add the first payer with the Add Payer form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Payer</TH>
                    <TH>Type</TH>
                    <TH numeric>Patient Co-Pay</TH>
                    <TH numeric>Covered Room Rate</TH>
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
                        <Badge tone={r.type === "cash" ? "neutral" : "info"}>
                          {PAYER_TYPE_LABEL[r.type] ?? r.type}
                        </Badge>
                      </TD>
                      <TD numeric>{r.copayPercent}%</TD>
                      <TD numeric>{inr(r.coveredRoomRate)}/day</TD>
                      <TD>
                        <Link
                          href={`/masters/payers?edit=${r.id}`}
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
              <p className="mt-2 text-[11px] text-ink-3">
                Room rent above this rate becomes a patient-borne differential on the final bill.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Payer"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
