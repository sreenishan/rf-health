import Link from "next/link";
import { sql } from "drizzle-orm";
import { db, consultant } from "@/lib/db";
import { getSpecialties } from "@/lib/specialties";
import { GENERIC_TEMPLATE_KEY, noteTemplateOptions } from "@/lib/templates";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { saveSpecialty } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Specialties: the departments consultants, visits and appointments are filed
 * under. Each one names the template its clinical notes are written in and
 * whether it performs surgery. Nothing else in the system is specialty-specific.
 */
export default async function MastersSpecialtiesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await getSpecialties();
  const options = noteTemplateOptions();

  const perSpecialty = new Map<string, number>();
  for (const r of await db
      .select({ department: consultant.department, n: sql<number>`count(*)::int` })
      .from(consultant)
      .groupBy(consultant.department)) {
    perSpecialty.set(r.department, r.n);
  }

  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const editingCount = editing ? (perSpecialty.get(editing.name) ?? 0) : 0;
  const inactiveCount = rows.filter((r) => !r.active).length;
  const templateLabel = (key: string) =>
    options.find((o) => o.key === key)?.label ?? "Not available: notes use the general consultation template";

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/specialties" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel
            title={`Specialties (${rows.length})`}
            actions={inactiveCount > 0 ? <span className="text-[12.5px] text-ink-3">{inactiveCount} inactive</span> : undefined}
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                title="No specialties"
                message="Add the first specialty with the Add Specialty form. Consultants and visits are filed under a specialty."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Specialty</TH>
                    <TH>Note Template</TH>
                    <TH>Surgery</TH>
                    <TH>Status</TH>
                    <TH numeric>Consultants</TH>
                    <TH srLabel="Actions" />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">
                        <span className={r.active ? undefined : "text-ink-3"}>{r.name}</span>
                      </TD>
                      <TD className="text-ink-2">{templateLabel(r.templateKey)}</TD>
                      <TD>
                        {r.performsSurgery ? (
                          <Badge tone="info">Performs surgery</Badge>
                        ) : (
                          <span className="text-ink-3">No</span>
                        )}
                      </TD>
                      <TD>
                        <Badge tone={r.active ? "ok" : "neutral"} dot>
                          {r.active ? "Active" : "Inactive"}
                        </Badge>
                      </TD>
                      <TD numeric>{perSpecialty.get(r.name) ?? 0}</TD>
                      <TD>
                        <Link
                          href={`/masters/specialties?edit=${r.id}`}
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Specialty"}>
            <form action={saveSpecialty} key={editing?.id ?? "new"}>
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field
                  label="Name"
                  required
                  span={12}
                  hint={
                    editing
                      ? "A specialty's name cannot be changed: consultants and visits are filed under it."
                      : "Cannot be changed later: consultants and visits are filed under it."
                  }
                >
                  {editing ? (
                    <Input defaultValue={editing.name} disabled />
                  ) : (
                    <Input name="name" required maxLength={60} autoComplete="off" />
                  )}
                </Field>
                <Field
                  label="Note template"
                  required
                  span={12}
                  hint="The sections its consultation and ward round notes are written in. A signed note keeps the template it was written with."
                >
                  <Select name="templateKey" defaultValue={editing?.templateKey ?? GENERIC_TEMPLATE_KEY} required>
                    {options.map((o) => (
                      <option key={o.key} value={o.key}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Status"
                  required
                  span={12}
                  hint={
                    editing && editingCount > 0
                      ? `${editingCount} ${editingCount === 1 ? "consultant is" : "consultants are"} filed under ${editing.name}. While inactive it is not offered for booking or for new consultants, and new notes use the general consultation template.`
                      : "An inactive specialty is not offered for booking or for new consultants. Existing records keep it."
                  }
                >
                  <Select name="active" defaultValue={editing && !editing.active ? "inactive" : "active"} required>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </Field>
                <div className="col-span-12">
                  <label className="flex cursor-pointer items-start gap-[10px] rounded-[8px] border border-line bg-white p-[12px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                    <input
                      type="checkbox"
                      name="performsSurgery"
                      defaultChecked={editing?.performsSurgery ?? false}
                      className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                    />
                    <span>
                      <span className="block text-[13.5px] font-medium text-ink">Performs surgery</span>
                      <span className="mt-[2px] block text-[12px] leading-[16px] text-ink-3">
                        Tick for a specialty that operates or performs procedures. Leave clear for one that does not.
                      </span>
                    </span>
                  </label>
                </div>
              </FieldGrid>
              <p className="mt-[12px] text-[12px] leading-[18px] text-ink-3">
                A visit bills its consultation fee from the service named after the specialty, such as
                &ldquo;{editing?.name ?? "Specialty"} Consultation&rdquo;, in{" "}
                <Link href="/masters/services" className="font-medium text-accent hover:underline">
                  Services &amp; Tariffs
                </Link>
                . Add one for a new specialty.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <Button type="submit">{editing ? "Save Changes" : "Add Specialty"}</Button>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
