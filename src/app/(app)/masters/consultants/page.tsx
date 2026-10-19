import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, consultant } from "@/lib/db";
import { getSpecialties } from "@/lib/specialties";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { saveConsultant } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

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
  const specialties = (await getSpecialties({ activeOnly: true })).map((s) => s.name);
  const departments =
    editing && !specialties.includes(editing.department) ? [...specialties, editing.department] : specialties;

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/consultants" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel title={`Consultants (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No consultants" message="Add the first consultant with the Add Consultant form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Name</TH>
                    <TH>Department</TH>
                    <TH>Qualification</TH>
                    <TH>Reg. No.</TH>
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
                        <Badge tone="neutral">{r.department}</Badge>
                      </TD>
                      <TD className="text-ink-2">{r.qualification}</TD>
                      <TD className="tnum">{r.regNo}</TD>
                      <TD>
                        <Link
                          href={`/masters/consultants?edit=${r.id}`}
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
          <Panel title={editing ? `Edit ${editing.name}` : "Add Consultant"}>
            <form action={saveConsultant} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required placeholder="Dr. …" />
                </Field>
                <Field
                  label="Department"
                  required
                  span={12}
                  hint={departments.length === 0 ? "No active specialty yet. Add one in Specialties first." : undefined}
                >
                  <Select name="department" defaultValue={editing?.department ?? departments[0]} required>
                    {departments.map((d) => (
                      <option key={d} value={d}>
                        {specialties.includes(d) ? d : `${d} (inactive)`}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Qualification" required span={12}>
                  <Input name="qualification" defaultValue={editing?.qualification} required />
                </Field>
                <Field label="Registration No." required span={12}>
                  <Input name="regNo" defaultValue={editing?.regNo} required />
                </Field>
                <Field label="Photo URL" span={12} hint="Optional. An initial disc shows without one.">
                  <Input name="photoUrl" defaultValue={editing?.photoUrl ?? ""} />
                </Field>
              </FieldGrid>
              <div className="mt-4 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add Consultant"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
