import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { db, service } from "@/lib/db";
import { BILL_CATEGORIES } from "@/lib/constants";
import { inr } from "@/lib/money";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveService } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function MastersServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(service).orderBy(asc(service.category), asc(service.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/services" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Service Master (${rows.length} items)`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No services" message="Add the first chargeable service with the Add Service form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Service</TH>
                    <TH>Category</TH>
                    <TH numeric>Rate</TH>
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
                        <Badge tone="neutral">{r.category}</Badge>
                      </TD>
                      <TD numeric>{inr(r.rate)}</TD>
                      <TD>
                        <Link
                          href={`/masters/services?edit=${r.id}`}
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Service"}>
            <form action={saveService} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Category" required span={7}>
                  {/* A new service starts with no category chosen (UI-14). */}
                  <Select name="category" defaultValue={editing?.category ?? ""} required>
                    <option value="" disabled>
                      Choose a category…
                    </option>
                    {BILL_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Rate (₹)" required span={5}>
                  <Input name="rate" type="number" min={0} defaultValue={editing?.rate} required />
                </Field>
              </FieldGrid>
              <div className="mt-4 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Service"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
