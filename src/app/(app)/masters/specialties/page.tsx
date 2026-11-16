import Link from "next/link";
import { sql } from "drizzle-orm";
import { ArrowDown, ArrowUp, Info, Layers, ListPlus, Plus, Save } from "lucide-react";
import { db, consultant } from "@/lib/db";
import { getSpecialties } from "@/lib/specialties";
import {
  FIELD_LIMITS,
  GENERIC_TEMPLATE_KEY,
  SPECIALTY_FIELD_TYPES,
  SPECIALTY_FIELD_TYPE_LABEL,
  noteTemplateOptions,
  parseSpecialtyFields,
  type SpecialtyField,
} from "@/lib/templates";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { cn } from "@/lib/utils";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { moveSpecialtyField, saveSpecialty, saveSpecialtyField } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditAction,
  EditLink,
  FormFooter,
  FormNote,
  MasterColumns,
  MastersHeader,
  editingRow,
} from "../_lib/section";
import { linksByConsultant } from "@/lib/consultant-specialties";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** What a field holds, for the list: its type with its unit or its options. */
function fieldShape(f: SpecialtyField): string {
  const type = SPECIALTY_FIELD_TYPE_LABEL[f.type];
  if (f.type === "number" && f.unit) return `${type}, ${f.unit}`;
  if (f.type === "select") return `${type}: ${(f.options ?? []).join(", ")}`;
  return type;
}

/** A ticked choice drawn as a card: hairline at rest, the accent edge and ground once ticked (as Security's sign-in cards). */
const CHECK_CARD =
  "flex cursor-pointer items-start gap-[10px] rounded-control border border-line bg-surface p-[12px] hover:border-line-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft";

/**
 * The specialties list and the note fields are tables from 652px of list (STACK_652, 12px over their 640): beside the settings rail at
 * 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides there), and at 1440; stacked records on a phone
 * and in a window of about 615-720px, where a 550-652px card would scroll it sideways or leave under 12px.
 * The surgery badge and the Note Fields heading take two lines where they must, and a field's type and whether it
 * is required share a cell (the type wraps in full instead of a one-line cut), so each needs at most about 640px
 * beside the rail. Both keep the row's width until 1700px (MasterColumns `wide`), rather than two thirds of it at 1536.
 * The badges, the counts, the order buttons and Edit never go behind a sideways scroll.
 */
const S = STACK_652;
const F = STACK_652;
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[652px]:text-right";

/**
 * Specialties: the departments consultants, visits and appointments are filed
 * under. Each one names the template its clinical notes are written in, whether
 * it performs surgery, and the clinical fields its notes ask for beyond the
 * template. Nothing else in the system is specialty-specific.
 *
 * Presentation only: the columns (Specialty, Note Template, Surgery, Status,
 * Consultants, Note Fields), the forms, their fields and actions are as before.
 * Laid out on the Masters section pieces (_lib/section.tsx); neither form is
 * pinned beside its list (each is taller than a small window).
 */
export default async function MastersSpecialtiesPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string; field?: string }>;
}) {
  await requirePageAccess();
  const { edit, field } = await searchParams;
  const rows = await getSpecialties();
  const options = noteTemplateOptions();

  // Consultants per specialty: filed under it as their primary, or practising
  // it as an additional specialty (0020), each counted once.
  const perSpecialty = new Map<string, number>();
  const links = await linksByConsultant();
  for (const c of await db.select({ id: consultant.id, department: consultant.department }).from(consultant)) {
    const names = new Set([c.department, ...(links.get(c.id) ?? []).filter((l) => l.active).map((l) => l.name)]);
    for (const n of names) perSpecialty.set(n, (perSpecialty.get(n) ?? 0) + 1);
  }

  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const editingCount = editing ? (perSpecialty.get(editing.name) ?? 0) : 0;
  const fields = editing ? parseSpecialtyFields(editing.templateFields) : [];
  const editingField = field ? fields.find((f) => f.key === field) : undefined;
  const activeFields = fields.filter((f) => f.active).length;
  const fieldsHref = editing ? `/masters/specialties?edit=${editing.id}` : "/masters/specialties";
  const inactiveCount = rows.filter((r) => !r.active).length;
  const templateLabel = (key: string) =>
    options.find((o) => o.key === key)?.label ?? "Not available: notes use the general consultation template";

  return (
    <>
      <MastersHeader
        section="/masters/specialties"
        subtitle="The departments consultants, visits and appointments are filed under"
      />
      <MastersNav active="/masters/specialties" />

      <MasterColumns
        pin={false}
        wide
        list={
          <Panel
            title={`Specialties (${rows.length})`}
            actions={
              inactiveCount > 0 ? (
                <Badge tone="neutral" dot>
                  {`${inactiveCount} inactive`}
                </Badge>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                icon={<Layers strokeWidth={1.75} />}
                title="No specialties"
                message="Add the first specialty with the Add Specialty form. Consultants and visits are filed under a specialty."
              />
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Specialty</TH>
                      <TH role="columnheader">Note Template</TH>
                      <TH role="columnheader">Surgery</TH>
                      <TH role="columnheader">Status</TH>
                      <TH role="columnheader" numeric>
                        Consultants
                      </TH>
                      <TH role="columnheader" numeric className="whitespace-normal">
                        Note Fields
                      </TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(r.id === editing?.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          <span className={r.active ? undefined : "text-ink-3"}>{r.name}</span>
                        </td>
                        <td role="cell" data-label="Note Template" className={stackCell(S, { label: true }, "text-label text-ink-2")}>
                          {templateLabel(r.templateKey)}
                        </td>
                        <td role="cell" data-label="Surgery" className={stackCell(S, { label: true })}>
                          {r.performsSurgery ? (
                            <Badge tone="info" className="@max-[760px]:whitespace-normal">
                              Performs surgery
                            </Badge>
                          ) : (
                            <span className="text-ink-3">No</span>
                          )}
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                          <Badge tone={r.active ? "ok" : "neutral"} dot>
                            {r.active ? "Active" : "Inactive"}
                          </Badge>
                        </td>
                        <td role="cell" data-label="Consultants" className={stackCell(S, { label: true }, NUM)}>
                          {perSpecialty.get(r.name) ?? 0}
                        </td>
                        <td role="cell" data-label="Note Fields" className={stackCell(S, { label: true }, NUM)}>
                          {parseSpecialtyFields(r.templateFields).filter((f) => f.active).length}
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                          <EditLink section="/masters/specialties" id={r.id} name={r.name} />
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
                      ? `${editingCount} ${editingCount === 1 ? "consultant is" : "consultants are"} filed under ${editing.name}. While inactive it is not offered for booking or for new consultants, and new notes use the general consultation template without its note fields.`
                      : "An inactive specialty is not offered for booking or for new consultants. Existing records keep it."
                  }
                >
                  <Select name="active" defaultValue={editing && !editing.active ? "inactive" : "active"} required>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </Field>
                <div className="col-span-12">
                  <label className={CHECK_CARD}>
                    <input
                      type="checkbox"
                      name="performsSurgery"
                      defaultChecked={editing?.performsSurgery ?? false}
                      className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                    />
                    <span>
                      <span className="block text-body font-medium text-ink">Performs surgery</span>
                      <span className="mt-[2px] block text-caption text-ink-3">
                        Tick for a specialty that operates or performs procedures. Leave clear for one that does not.
                      </span>
                    </span>
                  </label>
                </div>
              </FieldGrid>
              <FormNote>
                A visit bills its consultation fee from the service named after the specialty, such as
                &ldquo;{editing?.name ?? "Specialty"} Consultation&rdquo;, in{" "}
                <TextLink href="/masters/services">Services &amp; Tariffs</TextLink>
                . Add one for a new specialty.
                {!editing && " Once it is added, Edit opens the fields its notes ask for beyond the template."}
              </FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Specialty"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />

      {/* The specialty's own note fields; a field's Edit link lands on #field-form. */}
      {editing && (
        <MasterColumns
          className="mt-[20px]"
          formId="field-form"
          pin={false}
          wide
          list={
            <Panel
              title={`${editing.name} Note Fields (${fields.length})`}
              actions={
                <span className="text-label text-ink-3 tnum">
                  {activeFields} of {FIELD_LIMITS.active} active
                </span>
              }
              bodyClassName="p-0"
            >
              {fields.length === 0 ? (
                <EmptyState
                  icon={<ListPlus strokeWidth={1.75} />}
                  title="No note fields"
                  message={`${editing.name} notes have only their template's sections. Add a field with the Add Note Field form, such as a measurement this specialty records at every visit.`}
                />
              ) : (
                <>
                  <p className="flex items-start gap-[6px] border-b border-line bg-surface-3 px-gutter py-[10px] text-caption text-ink-3">
                    <Info size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                    <span>
                      Active fields appear on new {editing.name} consultation and ward round notes, in this
                      order, after the template&rsquo;s sections. Fields are never deleted: deactivate one to
                      stop asking for it. Notes already written keep the fields they were written with.
                    </span>
                  </p>
                  <div className="@container">
                  <Table role="table" className={F.table}>
                    <THead role="rowgroup" className={F.head}>
                      <TR role="row">
                        <TH role="columnheader" numeric className="w-[1%]">
                          #
                        </TH>
                        <TH role="columnheader">Field</TH>
                        <TH role="columnheader">Key</TH>
                        <TH role="columnheader" className="whitespace-normal">
                          <span className="whitespace-nowrap">Type /</span> Required
                        </TH>
                        <TH role="columnheader">Status</TH>
                        <TH role="columnheader">Order</TH>
                        <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                      </TR>
                    </THead>
                    <TBody role="rowgroup" className={F.body}>
                      {fields.map((f, i) => (
                        <TR key={f.key} role="row" {...editingRow(f.key === editingField?.key, F.row)}>
                          <td
                            role="cell"
                            data-label="#"
                            className={stackCell(F, { label: true }, "tnum tabular-nums text-ink-3 @min-[652px]:text-right")}
                          >
                            {i + 1}
                          </td>
                          {/* The field's name leads a stacked record (order applies to the grid only). */}
                          <td role="cell" className={stackCell(F, { full: true }, "order-first font-medium @min-[652px]:order-none")}>
                            <span className={f.active ? undefined : "text-ink-3"}>{f.label}</span>
                          </td>
                          <td
                            role="cell"
                            data-label="Key"
                            className={stackCell(F, { label: true }, "font-mono text-label tnum text-ink-2 @min-[652px]:whitespace-nowrap")}
                          >
                            {f.key}
                          </td>
                          {/* The type with its options, in full (it wraps), and whether the field is required under it. */}
                          <td role="cell" data-label="Type / Required" className={stackCell(F, { label: true }, "text-label text-ink-2")}>
                            <span className="block @min-[652px]:max-w-[280px]">{fieldShape(f)}</span>
                            <span className={cn("mt-[2px] block", f.required ? "font-medium text-ink" : "text-ink-3")}>
                              {f.required ? "Required" : "Optional"}
                            </span>
                          </td>
                          <td role="cell" data-label="Status" className={stackCell(F, { label: true })}>
                            <Badge tone={f.active ? "ok" : "neutral"} dot>
                              {f.active ? "Active" : "Inactive"}
                            </Badge>
                          </td>
                          <td role="cell" data-label="Order" className={stackCell(F, { label: true })}>
                            <div className="flex items-center gap-[4px]">
                              {(["up", "down"] as const).map((direction) => (
                                <form key={direction} action={moveSpecialtyField}>
                                  <SubmissionToken />
                                  <input type="hidden" name="specialtyId" value={editing.id} />
                                  <input type="hidden" name="key" value={f.key} />
                                  <input type="hidden" name="direction" value={direction} />
                                  <SubmitButton
                                    size="sm"
                                    variant="ghost"
                                    className="w-[30px] px-0 pointer-coarse:w-[40px]"
                                    aria-label={`Move ${f.label} ${direction}`}
                                    title={`Move ${direction}`}
                                    disabled={direction === "up" ? i === 0 : i === fields.length - 1}
                                  >
                                    {direction === "up" ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
                                  </SubmitButton>
                                </form>
                              ))}
                            </div>
                          </td>
                          <td role="cell" className={stackCell(F, { end: true }, "@min-[652px]:w-[1%]")}>
                            <EditAction
                              href={`${fieldsHref}&field=${encodeURIComponent(f.key)}#field-form`}
                              label={`Edit field ${f.label}`}
                            />
                          </td>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                  </div>
                </>
              )}
            </Panel>
          }
          form={
            <Panel title={editingField ? `Edit Field: ${editingField.label}` : "Add Note Field"}>
              <form action={saveSpecialtyField} key={editingField?.key ?? "new-field"}>
                <input type="hidden" name="specialtyId" value={editing.id} />
                {editingField && <input type="hidden" name="key" value={editingField.key} />}
                <FieldGrid>
                  <Field label="Label" required span={12} hint="What the doctor sees on the note.">
                    <Input
                      name="label"
                      required
                      maxLength={FIELD_LIMITS.label}
                      defaultValue={editingField?.label}
                      autoComplete="off"
                    />
                  </Field>
                  {editingField ? (
                    <Field
                      label="Type"
                      span={12}
                      hint="Cannot be changed: saved notes read their values as this type. Deactivate the field and add another to record something else."
                    >
                      <Input defaultValue={SPECIALTY_FIELD_TYPE_LABEL[editingField.type]} disabled />
                    </Field>
                  ) : (
                    <Field label="Type" required span={12}>
                      <Select name="type" defaultValue="text" required>
                        {SPECIALTY_FIELD_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {SPECIALTY_FIELD_TYPE_LABEL[t]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}
                  {(!editingField || editingField.type === "number") && (
                    <Field
                      label="Unit"
                      span={12}
                      hint={`${editingField ? "" : "Number fields only. "}Shown after the value, such as %, mmHg or kg.`}
                    >
                      <Input
                        name="unit"
                        maxLength={FIELD_LIMITS.unit}
                        defaultValue={editingField?.unit}
                        autoComplete="off"
                      />
                    </Field>
                  )}
                  {(!editingField || editingField.type === "select") && (
                    <Field
                      label="Options"
                      span={12}
                      hint={`${editingField ? "" : "List fields only. "}One option per line, at least two. Notes already written keep the option chosen.`}
                    >
                      <Textarea name="options" rows={4} defaultValue={editingField?.options?.join("\n")} />
                    </Field>
                  )}
                  {editingField && (
                    <Field
                      label="Status"
                      required
                      span={12}
                      hint="An inactive field is not asked for on new notes. Notes already written keep it and still show it."
                    >
                      <Select name="active" defaultValue={editingField.active ? "active" : "inactive"} required>
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </Select>
                    </Field>
                  )}
                  <div className="col-span-12">
                    <label className={CHECK_CARD}>
                      <input
                        type="checkbox"
                        name="required"
                        defaultChecked={editingField?.required ?? false}
                        className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                      />
                      <span>
                        <span className="block text-body font-medium text-ink">Required</span>
                        <span className="mt-[2px] block text-caption text-ink-3">
                          A note cannot be signed until the doctor fills it in.
                        </span>
                      </span>
                    </label>
                  </div>
                </FieldGrid>
                <FormFooter>
                  {editingField && (
                    <Link href={fieldsHref} className={buttonVariants({ variant: "secondary" })}>
                      Cancel
                    </Link>
                  )}
                  <SubmitButton>
                    {editingField ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                    {editingField ? "Save Field" : "Add Field"}
                  </SubmitButton>
                </FormFooter>
              </form>
            </Panel>
          }
        />
      )}
    </>
  );
}
