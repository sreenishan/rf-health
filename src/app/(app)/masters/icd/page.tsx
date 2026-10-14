import Link from "next/link";
import { asc, ilike, or } from "drizzle-orm";
import { db, icdCode } from "@/lib/db";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveIcdCode } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function MastersIcdPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; q?: string; clash?: string }>;
}) {
  await requirePageAccess();
  const { edit, q = "", clash } = await searchParams;

  const rows = await db
      .select()
      .from(icdCode)
      .where(q ? or(ilike(icdCode.code, `${q}%`), ilike(icdCode.title, `%${q}%`)) : undefined)
      .orderBy(asc(icdCode.code))
      .limit(80);
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/icd" />
      {clash && (
        <p className="mb-3 rounded border border-critical-border bg-critical-soft px-2.5 py-1.5 text-[12px] font-medium text-critical">
          {clash} already exists in the master. Codes are unique.
        </p>
      )}

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel
            title="ICD-10 Master"
            actions={
              <form method="get" className="flex gap-1.5">
                <Input
                  name="q"
                  defaultValue={q}
                  placeholder="Search code or title…"
                  aria-label="Search ICD-10 codes by code or title"
                  className="h-[36px] w-56"
                />
                <Button type="submit" size="sm" variant="secondary">
                  Search
                </Button>
              </form>
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                title="No codes"
                message={q ? `Nothing matches "${q}".` : "Add the first code with the Add ICD-10 Code form."}
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Code</TH>
                    <TH>Title</TH>
                    <TH>Chapter</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD className="tnum font-semibold">{r.code}</TD>
                      <TD>{r.title}</TD>
                      <TD className="text-ink-3">{r.chapter}</TD>
                      <TD>
                        <Link
                          href={`/masters/icd?edit=${r.id}`}
                          aria-label={`Edit ${r.code}`}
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
          <Panel title={editing ? `Edit ${editing.code}` : "Add ICD-10 Code"}>
            <form action={saveIcdCode} key={editing?.id ?? "new"}>
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Code" required span={12} hint="e.g. E11.9">
                  <Input name="code" defaultValue={editing?.code} required className="uppercase" />
                </Field>
                <Field label="Title" required span={12}>
                  <Input name="title" defaultValue={editing?.title} required />
                </Field>
                <Field label="Chapter" required span={12}>
                  <Input name="chapter" defaultValue={editing?.chapter} required />
                </Field>
              </FieldGrid>
              <div className="mt-4 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Code"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
