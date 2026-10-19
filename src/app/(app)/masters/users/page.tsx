import Link from "next/link";
import { asc } from "drizzle-orm";
import { db, appUser, consultant } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/constants";
import { PageHeader, Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { clearSignInLock, saveUser } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import { requirePageAccess } from "@/lib/auth";
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE } from "@/lib/passwords";
import { lockedUsernames } from "@/lib/sign-in-throttle";

export const dynamic = "force-dynamic";

const ROLES = Object.keys(ROLE_LABEL);

export default async function MastersUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const me = await requirePageAccess();
  const { edit } = await searchParams;
  const rows = await db.select().from(appUser).orderBy(asc(appUser.role), asc(appUser.name));
  const consultants = await db.select().from(consultant).orderBy(asc(consultant.name));
  const editing = edit ? rows.find((r) => r.id === Number(edit)) : undefined;
  const consultantName = new Map(consultants.map((c) => [c.id, c.name]));
  const disabledCount = rows.filter((r) => !r.active).length;
  // Logins refused at sign-in for now: too many unsuccessful attempts (GAP-091).
  const locked = await lockedUsernames(rows.map((r) => r.username ?? ""));
  const lockedCount = rows.filter((r) => r.username && locked.has(r.username)).length;
  // The hospital always keeps an active administrator (saveUser enforces it).
  const activeAdmins = rows.filter((r) => r.role === "admin" && r.active).length;
  const editingActiveAdmin = !!editing && editing.role === "admin" && editing.active;
  const roleHint = !editingActiveAdmin
    ? undefined
    : activeAdmins <= 1
      ? "The only active administrator: this login stays an active Administrator until another administrator is added."
      : editing.id === me.id
        ? "This is your own account, so its role stays Administrator. Another administrator can change it."
        : "At least one active administrator must always remain.";

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters/users" />

      <div className="grid grid-cols-12 gap-4">
        <div className="col-span-12 2xl:col-span-8">
          <Panel
            title={`Logins (${rows.length})`}
            actions={
              disabledCount > 0 || lockedCount > 0 ? (
                <span className="text-[12.5px] text-ink-3">
                  {[disabledCount > 0 && `${disabledCount} disabled`, lockedCount > 0 && `${lockedCount} locked out of sign-in`]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState title="No users" message="Add the first login with the Add User form." />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Name</TH>
                    <TH>Username</TH>
                    <TH>Role</TH>
                    <TH>Linked Consultant</TH>
                    <TH>
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {rows.map((r) => {
                    const failures = r.username ? locked.get(r.username) : undefined;
                    return (
                    <TR
                      key={r.id}
                      data-username={r.username ?? undefined}
                      data-user-id={r.id}
                      data-sign-in-locked={failures}
                    >
                      <TD className="font-medium">
                        <span className={r.active ? undefined : "text-ink-3"}>{r.name}</span>
                        {!r.active && (
                          <Badge tone="critical" dot className="ml-[8px]">
                            Disabled
                          </Badge>
                        )}
                        {failures !== undefined && (
                          <Badge tone="warn" dot className="ml-[8px]">
                            Sign-in locked
                          </Badge>
                        )}
                      </TD>
                      <TD className="font-mono text-[12.5px] text-ink-2">
                        {r.username ?? "–"}
                        {!r.passwordHash && <span className="ml-[6px] font-sans text-[11.5px] text-warn">no password</span>}
                        {r.passwordHash && r.mustChangePassword && (
                          <span className="ml-[6px] font-sans text-[11.5px] text-warn" data-must-change-password>
                            must change password
                          </span>
                        )}
                      </TD>
                      <TD>
                        <Badge tone="neutral">{ROLE_LABEL[r.role] ?? r.role}</Badge>
                      </TD>
                      <TD className="text-ink-2">
                        {r.consultantId ? (consultantName.get(r.consultantId) ?? "–") : "–"}
                      </TD>
                      <TD>
                        <span className="flex items-center gap-[16px]">
                          <Link
                            href={`/masters/users?edit=${r.id}`}
                            aria-label={`Edit ${r.name}`}
                            className="-mx-[8px] inline-flex h-[32px] items-center rounded-[6px] px-[8px] text-[12.5px] font-medium text-accent hover:bg-accent-soft hover:underline"
                          >
                            Edit
                          </Link>
                          {failures !== undefined && (
                            <form action={clearSignInLock}>
                              <input type="hidden" name="id" value={r.id} />
                              <SubmitButton
                                variant="secondary"
                                size="sm"
                                aria-label={`Clear sign-in lock for ${r.name}`}
                                title={`${failures} unsuccessful sign-ins in the last 15 minutes`}
                              >
                                Clear sign-in lock
                              </SubmitButton>
                            </form>
                          )}
                        </span>
                      </TD>
                    </TR>
                    );
                  })}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        <div className="col-span-12 max-w-[720px] 2xl:col-span-4 2xl:max-w-none">
          <Panel title={editing ? `Edit ${editing.name}` : "Add User"}>
            <form action={saveUser} key={editing?.id ?? "new"}>
              <SubmissionToken />
              {editing && <input type="hidden" name="id" value={editing.id} />}
              <FieldGrid>
                <Field label="Name" required span={12}>
                  <Input name="name" defaultValue={editing?.name} required />
                </Field>
                <Field label="Username" required span={12} hint="Used to sign in. Lower case, no spaces.">
                  <Input
                    name="username"
                    defaultValue={editing?.username ?? ""}
                    required
                    pattern="[a-z0-9._\-]{3,32}"
                    autoCapitalize="none"
                    spellCheck={false}
                  />
                </Field>
                <Field
                  label={editing ? "New password" : "Password"}
                  required={!editing}
                  span={12}
                  hint={
                    editing
                      ? `${editing.username && locked.has(editing.username) ? "Locked out of sign-in after too many unsuccessful attempts: a new password also clears the lock. " : ""}${
                          editing.id === me.id
                            ? `Leave blank to keep your current password. ${PASSWORD_RULE}`
                            : `Leave blank to keep the current password. A new one must be changed by the user at their next sign-in. ${PASSWORD_RULE}`
                        }`
                      : `The user must change it at their first sign-in. ${PASSWORD_RULE}`
                  }
                >
                  <Input
                    name="password"
                    type="password"
                    autoComplete="new-password"
                    required={!editing}
                    minLength={PASSWORD_MIN_LENGTH}
                  />
                </Field>
                <Field label="Role" required span={12} hint={roleHint}>
                  {/* A new login starts with no role (UI-14): the access it gets is chosen. */}
                  <Select name="role" defaultValue={editing?.role ?? ""} required>
                    <option value="" disabled>
                      Select a role…
                    </option>
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABEL[r]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Account status"
                  required
                  span={12}
                  hint={
                    editing?.id === me.id
                      ? "This is your own account, so it cannot be disabled here."
                      : editingActiveAdmin && activeAdmins <= 1
                        ? "The only active administrator cannot be disabled."
                        : "A disabled login cannot sign in, and is signed out everywhere when saved."
                  }
                >
                  <Select name="active" defaultValue={editing && !editing.active ? "disabled" : "active"} required>
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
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
              <p className="mt-[12px] text-[12px] leading-[18px] text-ink-3">
                The role decides which screens this user can open. Passwords are stored hashed and
                are never shown. Every change here is recorded in the Audit Log.
              </p>
              <div className="mt-3 flex justify-end border-t border-line pt-3">
                <SubmitButton>{editing ? "Save Changes" : "Add User"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
