import Link from "next/link";
import { sql } from "drizzle-orm";
import { ArrowDown, ArrowUp, Info, Layers, ListPlus, PencilLine } from "lucide-react";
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
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD, TDCode } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { moveSpecialtyField, saveSpecialty, saveSpecialtyField } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** What a field holds, for the list: its type with its unit or its options. */
function fieldShape(f: SpecialtyField): string {
  const type = SPECIALTY_FIELD_TYPE_LABEL[f.type];
  if (f.type === "number" && f.unit) return `${type}, ${f.unit}`;
  if (f.type === "select") return `${type}: ${(f.options ?? []).join(", ")}`;
  return type;
}

/** A row's Edit link: a quiet accent action, 30px tall (40px on touch). Its name is "Edit <specialty>". */
const editLink =
  "-mx-[8px] inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]";

/** UI-38: the row whose form is open keeps the accent ground (and `data-editing`), so the edit reads as this row's. */
const EDITING_ROW = "bg-accent-soft/60 hover:bg-accent-soft/60";

/** A ticked choice drawn as a card: hairline at rest, the accent ground once ticked. */
const CHECK_CARD =
  "flex cursor-pointer items-start gap-[10px] rounded-control border border-line bg-surface p-[12px] hover:border-line-2 has-[:checked]:border-accent-border has-[:checked]:bg-accent-soft";

/** The quiet line under a form, with its decorative info icon. */
function FormNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="mt-[16px] flex items-start gap-[6px] text-caption text-ink-3">
      <Info size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * Specialties: the departments consultants, visits and appointments are filed
 * under. Each one names the template its clinical notes are written in, whether
 * it performs surgery, and the clinical fields its notes ask for beyond the
 * template. Nothing else in the system is specialty-specific.
 *
 * Presentation only: the columns (Specialty, Note Template, Surgery, Status,
 * Consultants, Note Fields), the forms, their fields and actions are as before.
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

  const perSpecialty = new Map<string, number>();
  for (const r of await db
      .select({ department: consultant.department, n: sql<number>`count(*)::int` })
      .from(consultant)
      .groupBy(consultant.department)) {
    perSpecialty.set(r.department, r.n);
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
      <PageHeader title="Specialties" subtitle="The departments consultants, visits and appointments are filed under" />
      <MastersNav active="/masters/specialties" />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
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
              <Table>
                <THead>
                  <TR>
                    <TH>Specialty</TH>
                    <TH>Note Template</TH>
                    <TH>Surgery</TH>
                    <TH>Status</TH>
                    <TH numeric>Consultants</TH>
                    <TH numeric>Note Fields</TH>
                    <TH srLabel="Actions" className="w-[1%]" />
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR
                      key={r.id}
                      data-editing={r.id === editing?.id || undefined}
                      className={r.id === editing?.id ? EDITING_ROW : undefined}
                    >
                      <TD className="font-medium">
                        <span className={r.active ? undefined : "text-ink-3"}>{r.name}</span>
                      </TD>
                      <TD className="text-label text-ink-2">{templateLabel(r.templateKey)}</TD>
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
                      <TD numeric>{parseSpecialtyFields(r.templateFields).filter((f) => f.active).length}</TD>
                      <TD>
                        <Link
                          href={`/masters/specialties?edit=${r.id}#edit-form`}
                          aria-label={`Edit ${r.name}`}
                          className={editLink}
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
                <Link href="/masters/services" className="font-medium text-accent underline-offset-2 hover:underline">
                  Services &amp; Tariffs
                </Link>
                . Add one for a new specialty.
                {!editing && " Once it is added, Edit opens the fields its notes ask for beyond the template."}
              </FormNote>
              <div className="mt-[16px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
                <SubmitButton>{editing ? "Save Changes" : "Add Specialty"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>

      {editing && (
        <div className="mt-[20px] grid grid-cols-12 gap-stack">
          {/* ── The specialty's own note fields ─────────────────────────── */}
          <div className="col-span-12 min-w-0 2xl:col-span-8">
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
                  <Table>
                    <THead>
                      <TR>
                        <TH numeric className="w-[48px]">
                          #
                        </TH>
                        <TH>Field</TH>
                        <TH>Key</TH>
                        <TH>Type</TH>
                        <TH>Required</TH>
                        <TH>Status</TH>
                        <TH>Order</TH>
                        <TH srLabel="Actions" className="w-[1%]" />
                      </TR>
                    </THead>
                    <TBody>
                      {fields.map((f, i) => (
                        <TR
                          key={f.key}
                          data-editing={f.key === editingField?.key || undefined}
                          className={f.key === editingField?.key ? EDITING_ROW : undefined}
                        >
                          <TD numeric className="text-ink-3">
                            {i + 1}
                          </TD>
                          <TD className="font-medium">
                            <span className={f.active ? undefined : "text-ink-3"}>{f.label}</span>
                          </TD>
                          <TDCode>{f.key}</TDCode>
                          <TD className="text-label text-ink-2">
                            <span className="block max-w-[280px] truncate" title={fieldShape(f)}>
                              {fieldShape(f)}
                            </span>
                          </TD>
                          <TD className={f.required ? "font-medium text-ink" : "text-ink-3"}>
                            {f.required ? "Required" : "Optional"}
                          </TD>
                          <TD>
                            <Badge tone={f.active ? "ok" : "neutral"} dot>
                              {f.active ? "Active" : "Inactive"}
                            </Badge>
                          </TD>
                          <TD>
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
                          </TD>
                          <TD>
                            <Link
                              href={`${fieldsHref}&field=${encodeURIComponent(f.key)}#field-form`}
                              aria-label={`Edit field ${f.label}`}
                              className={editLink}
                            >
                              <PencilLine size={13} strokeWidth={2} aria-hidden />
                              Edit
                            </Link>
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                  </Table>
                </>
              )}
            </Panel>
          </div>

          {/* UI-38: a field's Edit link lands here (#field-form), as the specialty's lands on #edit-form. */}
          <div id="field-form" className="col-span-12 max-w-[720px] scroll-mt-[80px] 2xl:col-span-4 2xl:max-w-none">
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
                <div className="mt-[20px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
                  {editingField && (
                    <Link href={fieldsHref} className={buttonVariants({ variant: "secondary" })}>
                      Cancel
                    </Link>
                  )}
                  <SubmitButton>{editingField ? "Save Field" : "Add Field"}</SubmitButton>
                </div>
              </form>
            </Panel>
          </div>
        </div>
      )}
    </>
  );
}
