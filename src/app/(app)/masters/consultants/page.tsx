import { asc } from "drizzle-orm";
import { Plus, Save, Stethoscope } from "lucide-react";
import { db, consultant } from "@/lib/db";
import { getSpecialties } from "@/lib/specialties";
import { linksByConsultant } from "@/lib/consultant-specialties";
import { DESIGNATIONS } from "@/lib/designations";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { RefUnits } from "@/components/nowrap-units";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveConsultant } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditLink,
  FormFooter,
  MasterColumns,
  MastersHeader,
  editingRow,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table from 550px of list (STACK_550): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone. The name and the qualification wrap, a department longer than its column wraps inside its pill,
 * and the registration number may break after a "/", so it needs at most about 560px.
 */
const S = STACK_550;

export default async function MastersConsultantsPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(consultant).orderBy(asc(consultant.department), asc(consultant.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  // Active specialties, plus the one an edited consultant is already filed
  // under if it has since been deactivated, so saving never moves them silently.
  // Matched ignoring case, as saveConsultant matches it: a consultant filed
  // under another casing is offered the master's name.
  const specialties = (await getSpecialties({ activeOnly: true })).map((s) => s.name);
  const editingDepartment = editing
    ? (specialties.find((s) => s.toLowerCase() === editing.department.toLowerCase()) ?? editing.department)
    : undefined;
  const departments =
    editingDepartment && !specialties.includes(editingDepartment) ? [...specialties, editingDepartment] : specialties;
  // Each consultant's specialties (0020): the primary, then the additional ones still practised.
  const links = await linksByConsultant();
  const additionalOf = (id: number, primary: string) =>
    (links.get(id) ?? []).filter((l) => l.active && !l.isPrimary && l.name.toLowerCase() !== primary.toLowerCase()).map((l) => l.name);
  const editingAdditional = editing ? additionalOf(editing.id, editing.department) : [];
  // Offered as additional: the active specialties, and any this consultant already practises.
  const additionalChoices = [...new Set([...specialties, ...editingAdditional])];

  return (
    <>
      <MastersHeader
        section="/masters/consultants"
        subtitle="Every consultant, their department, qualification and registration number"
      />
      <MastersNav active="/masters/consultants" />

      <MasterColumns
        list={
          <Panel title={`Consultants (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState
                icon={<Stethoscope strokeWidth={1.75} />}
                title="No consultants"
                message="Add the first consultant with the Add Consultant form."
              />
            ) : (
              // A table from 550px of list, stacked records on a phone (STACK_550): the qualification, the
              // registration number and Edit never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Name</TH>
                      <TH role="columnheader">Department</TH>
                      <TH role="columnheader">Qualification</TH>
                      <TH role="columnheader">Reg. No.</TH>
                      <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {rows.map((r) => (
                      <TR key={r.id} role="row" {...editingRow(editing?.id === r.id, S.row)}>
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
                          {r.name}
                          {(r.designation || !r.active) && (
                            <span className="mt-[2px] flex flex-wrap items-center gap-[6px] text-caption font-normal text-ink-3">
                              {r.designation}
                              {!r.active && (
                                <Badge tone="done" dot>
                                  Inactive
                                </Badge>
                              )}
                            </span>
                          )}
                        </td>
                        <td role="cell" data-label="Department" className={stackCell(S, { label: true })}>
                          <span className="inline-flex flex-wrap gap-[4px]">
                            <Badge tone="neutral" className="whitespace-normal">
                              {r.department}
                            </Badge>
                            {additionalOf(r.id, r.department).map((d) => (
                              <Badge key={d} tone="info" className="whitespace-normal">
                                {d}
                              </Badge>
                            ))}
                          </span>
                        </td>
                        <td role="cell" data-label="Qualification" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {r.qualification}
                        </td>
                        <td role="cell" data-label="Reg. No." className={stackCell(S, { label: true }, "tnum text-ink-2")}>
                          <RefUnits value={r.regNo} />
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[550px]:w-[1%]")}>
                          <EditLink section="/masters/consultants" id={r.id} name={r.name} />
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Consultant"}>
            <form action={saveConsultant} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required placeholder="Dr. …" />
                </Field>
                <Field
                  label="Department (Primary Specialty)"
                  required
                  span={12}
                  hint={
                    departments.length === 0
                      ? "No active specialty yet. Add one in Specialties first."
                      : "The specialty the consultant is filed under; new visits default to it."
                  }
                >
                  <Select name="department" defaultValue={editingDepartment ?? departments[0]} required>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {specialties.includes(d) ? d : `${d} (inactive)`}
                      </option>
                    ))}
                  </Select>
                </Field>
                {additionalChoices.length > 0 && (
                  <fieldset className="col-span-12 min-w-0">
                    <legend className="mb-[6px] text-label font-medium text-ink-2">Additional Specialties</legend>
                    <p className="mb-[8px] text-caption text-ink-3">
                      Optional. The consultant also sees patients in these, and the desk is asked which one when
                      booking. Ticking the primary specialty here adds nothing.
                    </p>
                    <div className="grid grid-cols-1 gap-[6px] min-[420px]:grid-cols-2">
                      {additionalChoices.map((d) => (
                        <label key={d} className="flex min-w-0 items-start gap-[8px] text-body text-ink">
                          <input
                            type="checkbox"
                            name="additional"
                            value={d}
                            defaultChecked={editingAdditional.includes(d)}
                            className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                          />
                          <span className="min-w-0">{specialties.includes(d) ? d : `${d} (inactive)`}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>
                )}
                <Field label="Designation" span={6}>
                  <Select name="designation" defaultValue={editing?.designation ?? ""}>
                    <option value="">Not recorded</option>
                    {DESIGNATIONS.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Status"
                  span={6}
                  hint="An inactive consultant is not offered for new bookings, visits or surgeries; their records stay."
                >
                  <Select name="status" defaultValue={editing && !editing.active ? "inactive" : "active"}>
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </Select>
                </Field>
                <Field label="Qualification" required span={12}>
                  <Input name="qualification" defaultValue={editing?.qualification} required />
                </Field>
                <Field label="Registration No." required span={12}>
                  <Input name="regNo" defaultValue={editing?.regNo} required />
                </Field>
                <Field label="Photo URL" span={12} hint="Optional. A path on this site, such as /consultants/ramesh-varma.png; an initial disc shows without one.">
                  <Input name="photoUrl" defaultValue={editing?.photoUrl ?? ""} />
                </Field>
              </FieldGrid>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add Consultant"}
                </SubmitButton>
              </FormFooter>
            </form>
          </Panel>
        }
      />
    </>
  );
}
