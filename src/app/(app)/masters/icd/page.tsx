import { asc, ilike, or } from "drizzle-orm";
import { AlertCircle, FileCode2, Plus, Save, Search } from "lucide-react";
import { db, icdCode } from "@/lib/db";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveIcdCode } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditLink,
  FormFooter,
  MasterColumns,
  MastersHeader,
  count,
  editingRow,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** The most codes the list reads at once: the query's limit below, said in the subtitle. */
const SHOWN = 80;
/**
 * A table from 550px of list (STACK_550): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. The title and the chapter wrap, so it needs about 450px.
 */
const S = STACK_550;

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

  // What the list holds: the first SHOWN codes in code order, or what a search found.
  const shown =
    rows.length === 0
      ? undefined
      : q
        ? rows.length >= SHOWN
          ? `First ${SHOWN} codes matching "${q}"`
          : `${count(rows.length, "code")} matching "${q}"`
        : rows.length >= SHOWN
          ? `First ${SHOWN} codes, in code order`
          : `${count(rows.length, "code")}, in code order`;

  return (
    <>
      <MastersHeader section="/masters/icd" subtitle={shown} />
      <MastersNav active="/masters/icd" />
      {clash && (
        <p className="mb-[16px] flex items-start gap-[8px] rounded-card border border-critical-border bg-critical-soft px-[14px] py-[10px] text-label font-medium text-critical">
          <AlertCircle size={16} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
          <span className="min-w-0">{clash} already exists in the master. Codes are unique.</span>
        </p>
      )}

      <MasterColumns
        list={
          <Panel
            title="ICD-10 Master"
            actions={
              <form method="get" className="flex min-w-0 gap-[8px]">
                <span className="relative w-[180px] min-w-0 sm:w-[240px]">
                  <Search
                    size={15}
                    strokeWidth={2}
                    aria-hidden
                    className="pointer-events-none absolute left-[10px] top-1/2 -translate-y-1/2 text-ink-3"
                  />
                  <Input
                    name="q"
                    defaultValue={q}
                    placeholder="Search code or title…"
                    aria-label="Search ICD-10 codes by code or title"
                    className="pl-[32px]"
                  />
                </span>
                <Button type="submit" variant="secondary" className="shrink-0">
                  Search
                </Button>
              </form>
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                icon={<FileCode2 strokeWidth={1.75} />}
                title="No codes"
                message={q ? `Nothing matches "${q}".` : "Add the first code with the Add ICD-10 Code form."}
              />
            ) : (
              // A table from 550px of list, stacked records on a phone (STACK_550): the title, the chapter and
              // Edit never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Code</TH>
                      <TH role="columnheader">Title</TH>
                      <TH role="columnheader">Chapter</TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(editing?.id === r.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "tnum font-semibold")}>
                          {r.code}
                        </td>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          {r.title}
                        </td>
                        <td role="cell" data-label="Chapter" className={stackCell(S, { label: true }, "text-label text-ink-3")}>
                          {r.chapter}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/icd" id={r.id} name={r.code} />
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
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Code"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
