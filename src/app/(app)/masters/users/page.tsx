import Link from "next/link";
import { asc } from "drizzle-orm";
import { Info, PencilLine, Users } from "lucide-react";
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

/** A row's Edit link: a quiet accent action, 30px tall (40px on touch). Its name is "Edit <name>". */
const EDIT_LINK =
  "-mx-[8px] inline-flex h-[30px] items-center gap-[5px] whitespace-nowrap rounded-control px-[8px] text-label font-medium text-accent hover:bg-accent-soft active:bg-accent-soft/70 pointer-coarse:h-[40px]";

/** UI-38: the row whose form is open keeps the accent ground (and `data-editing`), so the edit reads as this row's. */
const EDITING_ROW = "bg-accent-soft/60 hover:bg-accent-soft/60";

/**
 * Users & Roles: every login, its role and its state (disabled, locked out of sign-in, on a password someone
 * else chose), with the Add or Edit form beside the list (the full width below 1536px). Presentation only: the
 * rows, their data-* hooks (data-username, data-user-id, data-sign-in-locked, data-must-change-password), the
 * Clear sign-in lock form, the user form, its hints and its one-time submission token are as before.
 */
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
      <PageHeader title="Users & Roles" subtitle="Every login, its role and whether it can sign in" />
      <MastersNav active="/masters/users" />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel
            title={`Logins (${rows.length})`}
            actions={
              disabledCount > 0 || lockedCount > 0 ? (
                <span className="flex flex-wrap items-center gap-[6px]">
                  {disabledCount > 0 && (
                    <Badge tone="critical" dot>
                      {`${disabledCount} disabled`}
                    </Badge>
                  )}
                  {lockedCount > 0 && (
                    <Badge tone="warn" dot>
                      {`${lockedCount} locked out of sign-in`}
                    </Badge>
                  )}
                </span>
              ) : undefined
            }
            bodyClassName="p-0"
          >
            {rows.length === 0 ? (
              <EmptyState
                icon={<Users strokeWidth={1.75} />}
                title="No users"
                message="Add the first login with the Add User form."
              />
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Name</TH>
                    <TH>Username</TH>
                    <TH>Role</TH>
                    <TH>Linked Consultant</TH>
                    <TH className="w-[1%]">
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
                        data-editing={r.id === editing?.id || undefined}
                        className={r.id === editing?.id ? EDITING_ROW : undefined}
                      >
                        <TD className="font-medium">
                          <span className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
                            <span className={r.active ? undefined : "text-ink-3"}>{r.name}</span>
                            {!r.active && (
                              <Badge tone="critical" dot>
                                Disabled
                              </Badge>
                            )}
                            {failures !== undefined && (
                              <Badge tone="warn" dot>
                                Sign-in locked
                              </Badge>
                            )}
                          </span>
                        </TD>
                        <TD className="font-mono text-label text-ink-2">
                          {r.username ?? "–"}
                          {!r.passwordHash && (
                            <span className="ml-[8px] font-sans text-caption font-medium text-warn">no password</span>
                          )}
                          {r.passwordHash && r.mustChangePassword && (
                            <span className="ml-[8px] font-sans text-caption font-medium text-warn" data-must-change-password>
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
                          <span className="flex items-center gap-[12px]">
                            <Link
                              href={`/masters/users?edit=${r.id}#edit-form`}
                              aria-label={`Edit ${r.name}`}
                              className={EDIT_LINK}
                            >
                              <PencilLine size={13} strokeWidth={2} aria-hidden />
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

        {/* UI-38: every Edit link lands here (#edit-form), clear of the sticky app header. */}
        <div id="edit-form" className="col-span-12 max-w-[720px] scroll-mt-[80px] 2xl:col-span-4 2xl:max-w-none">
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
              <p className="mt-[16px] flex items-start gap-[6px] text-caption text-ink-3">
                <Info size={14} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                <span>
                  The role decides which screens this user can open. Passwords are stored hashed and are never
                  shown. Every change here is recorded in the Audit Log.
                </span>
              </p>
              <div className="mt-[16px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
                <SubmitButton>{editing ? "Save Changes" : "Add User"}</SubmitButton>
              </div>
            </form>
          </Panel>
        </div>
      </div>
    </>
  );
}
