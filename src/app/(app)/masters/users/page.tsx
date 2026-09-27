import { asc } from "drizzle-orm";
import { db, appUser, consultant } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/constants";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { saveUser } from "@/app/actions/masters";
import { MastersNav, SavedNote } from "../_lib/nav";

export const dynamic = "force-dynamic";

const ROLES = Object.keys(ROLE_LABEL);

export default async function MastersUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; edit?: string }>;
}) {
  const { saved, edit } = await searchParams;
  const rows = db.select().from(appUser).orderBy(asc(appUser.role), asc(appUser.name)).all();
  const consultants = db.select().from(consultant).orderBy(asc(consultant.name)).all();
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const consultantName = new Map(consultants.map((c) => [c.id, c.name]));

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/users" />
      <SavedNote saved={saved} />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 xl:col-span-8">
          <Panel title={`Logins (${rows.length})`} bodyClassName="p-0">
            {rows.length === 0 ? (
              <EmptyState title="No users" message="Add the first login on the right." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Name</TH>
                    <TH>Role</TH>
                    <TH>Linked Consultant</TH>
                    <TH></TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id}>
                      <TD className="font-medium">{r.name}</TD>
                      <TD>
                        <Badge tone="neutral">{ROLE_LABEL[r.role] ?? r.role}</Badge>
                      </TD>
                      <TD className="text-ink-2">
                        {r.consultantId ? (consultantName.get(r.consultantId) ?? "–") : "–"}
                      </TD>
                      <TD>
                        <a
                          href={`/masters/users?edit=${r.id}`}
                          className="text-[11.5px] font-medium text-accent hover:underline"
                        >
                          Edit
                        </a>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        <div className="col-span-12 xl:col-span-4">
          <Panel title={editing ? `Edit ${editing.name}` : "Add User"}>
            <form action={saveUser} key={editing?.id ?? "new"}>
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Role" required span={12}>
                  <Select name="role" defaultValue={editing?.role ?? "front_desk"} required>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Linked Consultant"
                  span={12}
                  hint="Doctor logins only. This is who consultations get attributed to."
                >
                  <Select name="consultantId" defaultValue={editing?.consultantId ?? ""}>
                    <option value="">None</option>
                    {consultants.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.department}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FieldGrid>
              <p className="mt-2 text-[11px] text-ink-3">
                Authentication is cosmetic throughout this application: this is a name and a role,
                never a password.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <Button type="submit">{editing ? "Save Changes" : "Add User"}</Button>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
