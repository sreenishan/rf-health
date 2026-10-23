import Link from "next/link";
import { asc } from "drizzle-orm";
import { PencilLine, ReceiptText } from "lucide-react";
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

/** A row's Edit link: a quiet accent action, 30px tall (40px on touch). Its name is "Edit <service>". */
const EDIT_LINK =
  "-mx-[8px] inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]";

/** UI-38: the row whose form is open keeps the accent ground (and `data-editing`), so the edit reads as this row's. */
const EDITING_ROW = "bg-accent-soft/60 hover:bg-accent-soft/60";

/**
 * Services & Tariffs: every chargeable service, its bill category and its rate. The list on the left (the full
 * width below 1536px), the Add or Edit form beside it. Presentation only: the rows, the form, its fields and
 * its one-time submission token are as before.
 */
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
      <PageHeader title="Services & Tariffs" subtitle="Every chargeable service, its bill category and its rate" />
      <MastersNav active="/masters/services" />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title={`Service Master (${rows.length} items)`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<ReceiptText strokeWidth={1.75} />}
                title="No services"
                message="Add the first chargeable service with the Add Service form."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Service</TH>
                    <TH>Category</TH>
                    <TH numeric>Rate</TH>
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
                      <TD>
                        <Badge tone="neutral">{r.category}</Badge>
                      </TD>
                      <TD numeric className="font-medium">
                        {inr(r.rate)}
                      </TD>
                      <TD>
                        <Link
                          href={`/masters/services?edit=${r.id}#edit-form`}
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
              <div className="mt-[20px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
                <SubmitButton>{editing ? "Save Changes" : "Add Service"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
