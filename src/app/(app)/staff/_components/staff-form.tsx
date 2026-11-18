import { Save, UserPlus } from "lucide-react";
import Link from "next/link";
import { Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveStaff } from "@/app/actions/administration";
import { ROLE_LABEL } from "@/lib/role-labels";
import type { Department, Staff } from "@/lib/db";

/** What a refused form sent back (saveStaff's `carried`): its choices, never the name or the phone. */
export type StaffCarried = {
  employeeNo?: string;
  departmentId?: string;
  designation?: string;
  joiningDate?: string;
  reportsTo?: string;
  userId?: string;
};

/**
 * Add Staff and Edit Staff: one form (saveStaff). Departments: the active
 * ones, and the record's own if it is inactive. Reports to: staff still
 * working here (and the record's current manager), never the record itself.
 * Login: enabled logins with no staff record, and the record's own. The
 * action checks every one of these again under its lock.
 */
export function StaffForm({
  record,
  departments,
  managers,
  logins,
  carried = {},
}: {
  record?: Staff;
  departments: Department[];
  managers: { id: number; name: string; designation: string; department: string }[];
  logins: { id: number; name: string; role: string; username: string | null }[];
  carried?: StaffCarried;
}) {
  const offered = departments.filter((d) => d.active || d.id === record?.departmentId);
  const pick = (c: string | undefined, own: string | number | null | undefined) => c ?? (own === null || own === undefined ? "" : String(own));

  return (
    <form action={saveStaff}>
      {/* Enter never saves the record: only a click does. */}
      <NoImplicitSubmit />
      <SubmissionToken />
      {record && <input type="hidden" name="id" value={record.id} />}
      <Panel title="Staff member" className="mb-[20px]">
        <FieldGrid>
          <Field label="Full Name" required span={6}>
            <Input name="name" defaultValue={record?.name} required maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Employee Number" required span={3} hint="Unique, e.g. RFH-0042">
            <Input name="employeeNo" defaultValue={pick(carried.employeeNo, record?.employeeNo)} required maxLength={30} autoComplete="off" />
          </Field>
          <Field label="Phone" span={3}>
            <Input name="phone" type="tel" defaultValue={record?.phone ?? ""} maxLength={20} autoComplete="off" />
          </Field>
          <Field label="Department" required span={4}>
            <Select name="departmentId" required defaultValue={pick(carried.departmentId, record?.departmentId)}>
              <option value="" disabled>
                Choose a department…
              </option>
              {offered.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Designation" required span={5}>
            <Input name="designation" defaultValue={pick(carried.designation, record?.designation)} required maxLength={80} />
          </Field>
          <Field label="Joining Date" required span={3}>
            <Input name="joiningDate" type="date" defaultValue={pick(carried.joiningDate, record?.joiningDate)} required />
          </Field>
        </FieldGrid>
      </Panel>

      <Panel title="Reporting and login" className="mb-[20px]">
        <FieldGrid>
          <Field label="Reports To" span={6} hint="The reporting manager. Staff who have left are not offered.">
            <Select name="reportsTo" defaultValue={pick(carried.reportsTo, record?.reportsTo)}>
              <option value="">No manager</option>
              {managers
                .filter((m) => m.id !== record?.id)
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} · {m.designation}, {m.department}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="Login" span={6} hint="Only if the person signs in. One login per staff record.">
            <Select name="userId" defaultValue={pick(carried.userId, record?.userId)}>
              <option value="">No login</option>
              {logins.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} · {ROLE_LABEL[l.role] ?? l.role}
                  {l.username ? ` (${l.username})` : ""}
                </option>
              ))}
            </Select>
          </Field>
        </FieldGrid>
      </Panel>

      <Panel title="Status" className="mb-[20px]">
        <FieldGrid>
          <Field label="Status" required span={4}>
            <Select name="status" required defaultValue={record?.status ?? "active"}>
              <option value="active">Active</option>
              <option value="left">Left</option>
            </Select>
          </Field>
          <Field label="Left On" span={4} hint="Needed only when the status is Left.">
            <Input name="leftOn" type="date" defaultValue={record?.leftOn ?? ""} />
          </Field>
        </FieldGrid>
      </Panel>

      <div className="flex flex-wrap items-center justify-end gap-[8px]">
        <Link href="/staff" className={buttonVariants({ variant: "secondary", size: "lg" })}>
          Cancel
        </Link>
        <SubmitButton size="lg">
          {record ? <Save size={15} strokeWidth={2} aria-hidden /> : <UserPlus size={15} strokeWidth={2} aria-hidden />}
          {record ? "Save Changes" : "Add Staff"}
        </SubmitButton>
      </div>
    </form>
  );
}
