import { asc } from "drizzle-orm";
import { Plus, Save, Users } from "lucide-react";
import { db, appUser, consultant } from "@/lib/db";
import { ROLE_LABEL } from "@/lib/role-labels";
import { Panel, EmptyState } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_600, stackCell } from "@/components/ui/stacked-table";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Badge } from "@/components/ui/badge";
import { clearSignInLock, saveUser } from "@/app/actions/masters";
import { MastersNav } from "../_lib/nav";
import {
  ACTIONS_CELL,
  EditLink,
  FormFooter,
  FormNote,
  MasterColumns,
  MastersHeader,
  editingRow,
} from "../_lib/section";
import { requirePageAccess } from "@/lib/auth";
import { isPublicDemo } from "@/lib/deployment";
import { LockedFieldset, PublicDemoLockNotice } from "@/components/public-demo-lock";
import { PASSWORD_MIN_LENGTH, PASSWORD_RULE } from "@/lib/passwords";
import { lockedUsernames } from "@/lib/sign-in-throttle";

export const dynamic = "force-dynamic";

const ROLES = Object.keys(ROLE_LABEL);
/**
 * A table from 600px of list (STACK_600): beside the settings rail at 1024 and 1280 (about 660px with a scrollbar, cells on 8px sides), at 1440, and
 * at 1536 where the form takes a third of the row (about 609px); stacked records on a phone and in a window of about 615-665px. For a locked login, Clear sign-in lock sits under Edit in the table; a username longer than its
 * column breaks inside it (on a 120px floor) with its password note after it, and Linked Consultant's heading takes two
 * lines where it must, so it needs at most about 600px (561 measured with the long seed).
 */
const S = STACK_600;

/**
 * Users & Roles: every login, its role and its state (disabled, locked out of sign-in, on a password someone
 * else chose), then the Add or Edit form (beside the list from 2xl, not pinned: it is taller than a small
 * window), on the Masters section pieces (_lib/section.tsx). Presentation only: the rows, their data-* hooks
 * (data-username, data-user-id, data-sign-in-locked, data-must-change-password), the Clear sign-in lock form,
 * the user form, its hints and its one-time submission token are as before.
 */
export default async function MastersUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ edit?: string }>;
}) {
  const me = await requirePageAccess();
  const { edit } = await searchParams;
  // The public demo locks logins and sign-in locks (saveUser and clearSignInLock refuse them there).
  const demoLocked = isPublicDemo();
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
      <MastersHeader section="/masters/users" subtitle="Every login, its role and whether it can sign in" />
      <MastersNav active="/masters/users" />

      <MasterColumns
        pin={false}
        list={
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
              // A table from 600px of list, stacked records on a phone (STACK_600): the role, the linked
              // consultant, Edit and Clear sign-in lock never go behind a sideways scroll.
              <div className="@container">
              <Table role="table" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <TR role="row">
                    <TH role="columnheader">Name</TH>
                    <TH role="columnheader" className="min-w-[120px]">
                      Username
                    </TH>
                    <TH role="columnheader">Role</TH>
                    <TH role="columnheader" className="whitespace-normal">
                      Linked Consultant
                    </TH>
                    <TH role="columnheader" srLabel="Actions" className={ACTIONS_CELL} />
                  </TR>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {rows.map((r) => {
                    const failures = r.username ? locked.get(r.username) : undefined;
                    return (
                      <TR
                        key={r.id}
                        role="row"
                        data-username={r.username ?? undefined}
                        data-user-id={r.id}
                        data-sign-in-locked={failures}
                        {...editingRow(r.id === editing?.id, S.row)}
                      >
                        <td role="cell" className={stackCell(S, { full: true }, "font-medium")}>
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
                        </td>
                        <td role="cell" data-label="Username" className={stackCell(S, { label: true }, "font-mono text-label text-ink-2")}>
                          {/* Under 820px of card a username longer than the column breaks inside it (whole from 820px); its note may go to the next line, starting flush (a
                              space, not a margin, sets it off from the username). */}
                          <span className="wrap-anywhere @min-[820px]:[overflow-wrap:normal]">{r.username ?? "–"}</span>
                          {!r.passwordHash && (
                            <>
                              {" "}
                              <span className="font-sans text-caption font-medium text-warn">no password</span>
                            </>
                          )}
                          {r.passwordHash && r.mustChangePassword && (
                            <>
                              {" "}
                              <span className="font-sans text-caption font-medium text-warn" data-must-change-password>
                                must change password
                              </span>
                            </>
                          )}
                        </td>
                        <td role="cell" data-label="Role" className={stackCell(S, { label: true })}>
                          <Badge tone="neutral">{ROLE_LABEL[r.role] ?? r.role}</Badge>
                        </td>
                        <td role="cell" data-label="Linked Consultant" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {r.consultantId ? (consultantName.get(r.consultantId) ?? "–") : "–"}
                        </td>
                        {/* Edit and, for a locked login, Clear sign-in lock: the record's full last line when stacked. */}
                        <td role="cell" className={stackCell(S, { full: true }, "@min-[600px]:w-[1%] @min-[600px]:text-right")}>
                          <span className="flex flex-wrap items-center gap-x-[12px] gap-y-[6px] @min-[600px]:justify-end">
                            <EditLink
                              section="/masters/users"
                              id={r.id}
                              name={r.name}
                              className={failures !== undefined ? "mr-0" : undefined}
                            />
                            {failures !== undefined && (
                              <form action={clearSignInLock}>
                                <input type="hidden" name="id" value={r.id} />
                                <SubmitButton
                                  variant="secondary"
                                  size="sm"
                                  disabled={demoLocked}
                                  aria-label={`Clear sign-in lock for ${r.name}`}
                                  title={`${failures} unsuccessful sign-ins in the last 15 minutes`}
                                >
                                  Clear sign-in lock
                                </SubmitButton>
                              </form>
                            )}
                          </span>
                        </td>
                      </TR>
                    );
                  })}
                </TBody>
              </Table>
              </div>
            )}
          </Panel>
        }
        form={
          <Panel title={editing ? `Edit ${editing.name}` : "Add User"}>
            {demoLocked && <PublicDemoLockNotice className="mb-[16px]" />}
            <form action={saveUser} key={editing?.id ?? "new"}>
              <LockedFieldset locked={demoLocked}>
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
              <FormNote>
                The role decides which screens this user can open. Passwords are stored hashed and are never
                shown. Every change here is recorded in the Audit Log.
              </FormNote>
              <FormFooter>
                <SubmitButton>
                  {editing ? <Save size={15} strokeWidth={2} aria-hidden /> : <Plus size={15} strokeWidth={2} aria-hidden />}
                  {editing ? "Save Changes" : "Add User"}
                </SubmitButton>
              </FormFooter>
              </LockedFieldset>
            </form>
          </Panel>
        }
      />
    </>
  );
}
