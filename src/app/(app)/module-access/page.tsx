import { and, asc, desc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { KeyRound, ShieldCheck, ShieldOff } from "lucide-react";
import { appUser, db, moduleAccessGrant } from "@/lib/db";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_600, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { grantModuleAccess, revokeModuleAccess } from "@/app/actions/administration";
import { requirePageAccess } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/role-labels";
import { ADMIN_MODULES, ADMIN_MODULE_HINT, ADMIN_MODULE_LABEL, CLINICAL_ROLES } from "@/lib/modules";
import { fmtDateTime } from "@/lib/utils";

export const dynamic = "force-dynamic";

const S = STACK_600;
const NOTE = "mt-[12px] text-caption text-ink-3";

/**
 * Module Access (hospital feedback step 5a, owner approval 18 Nov 2026): the
 * administrator grants a login one of the administration modules (every
 * entry of ADMIN_MODULES: Assets, Inventory Overview, Payroll, Leave
 * approvals, Requests, and since 0033 Maintenance and Department Requests)
 * and revokes it. The
 * administrator has every module without a grant. Payroll is never granted to
 * a clinical role; the action refuses it (and the database refuses it again).
 * Every grant and revocation is on the Audit Log. The administrator's only:
 * Module Access is in no other role's menu, and both actions are ["admin"].
 */
export default async function ModuleAccessPage() {
  await requirePageAccess();
  const logins = await db
    .select({ id: appUser.id, name: appUser.name, role: appUser.role, username: appUser.username })
    .from(appUser)
    .where(and(eq(appUser.active, true), ne(appUser.role, "admin")))
    .orderBy(asc(appUser.name));
  // Every login by id, to name the grantee, the granter and the revoker (a handful of rows).
  const users = new Map(
    (await db.select({ id: appUser.id, name: appUser.name, role: appUser.role, active: appUser.active }).from(appUser)).map((u) => [u.id, u])
  );
  const named = (g: typeof moduleAccessGrant.$inferSelect) => {
    const u = users.get(g.userId);
    return {
      ...g,
      userName: u?.name ?? "Unknown login",
      userRole: u?.role ?? "",
      userActive: u?.active ?? false,
      grantedByName: users.get(g.grantedBy)?.name ?? "unknown",
      revokedByName: g.revokedBy ? (users.get(g.revokedBy)?.name ?? "unknown") : null,
    };
  };
  const active = (await db.select().from(moduleAccessGrant).where(isNull(moduleAccessGrant.revokedAt)))
    .map(named)
    .sort((x, y) => x.userName.localeCompare(y.userName) || ADMIN_MODULES.indexOf(x.module) - ADMIN_MODULES.indexOf(y.module));
  const revoked = (
    await db
      .select()
      .from(moduleAccessGrant)
      .where(isNotNull(moduleAccessGrant.revokedAt))
      .orderBy(desc(moduleAccessGrant.revokedAt), desc(moduleAccessGrant.id))
      .limit(30)
  ).map(named);

  return (
    <>
      <PageHeader
        title="Module Access"
        subtitle="Who may use each administration module. The administrator has every module."
      />

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title={`Active grants (${active.length})`} bodyClassName="p-0">
            {active.length === 0 ? (
              <EmptyState
                icon={<KeyRound strokeWidth={1.75} />}
                title="No module granted"
                message="Only the administrator has the administration modules. Grant one with the Grant Module form."
              />
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Login</TH>
                      <TH role="columnheader">Module</TH>
                      <TH role="columnheader">Granted</TH>
                      <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {active.map((g) => (
                      <TR key={g.id} role="row" className={S.row}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="block font-medium text-ink">{g.userName}</span>
                          <span className="block text-caption text-ink-3">
                            {ROLE_LABEL[g.userRole] ?? g.userRole}
                            {g.userActive ? "" : " · login disabled"}
                          </span>
                        </td>
                        <td role="cell" data-label="Module" className={stackCell(S, { label: true })}>
                          <Badge tone="info">{ADMIN_MODULE_LABEL[g.module]}</Badge>
                        </td>
                        <td role="cell" data-label="Granted" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {fmtDateTime(g.grantedAt)}
                          <span className="block text-caption text-ink-3">by {g.grantedByName}</span>
                        </td>
                        <td role="cell" className={stackCell(S, { end: true }, "@min-[600px]:w-[1%]")}>
                          <form action={revokeModuleAccess}>
                            <SubmissionToken />
                            <input type="hidden" name="grantId" value={g.id} />
                            <SubmitButton
                              variant="danger-outline"
                              size="sm"
                              aria-label={`Revoke ${ADMIN_MODULE_LABEL[g.module]} from ${g.userName}`}
                            >
                              <ShieldOff size={13} strokeWidth={2} aria-hidden />
                              Revoke
                            </SubmitButton>
                          </form>
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel title="Recently revoked" className="mt-stack" bodyClassName={revoked.length ? "p-0" : undefined}>
            {revoked.length === 0 ? (
              <p className="text-body-sm text-ink-3">No grant has been revoked.</p>
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Login</TH>
                      <TH role="columnheader">Module</TH>
                      <TH role="columnheader">Granted</TH>
                      <TH role="columnheader">Revoked</TH>
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {revoked.map((g) => (
                      <TR key={g.id} role="row" className={S.row}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="block font-medium text-ink">{g.userName}</span>
                          <span className="block text-caption text-ink-3">{ROLE_LABEL[g.userRole] ?? g.userRole}</span>
                        </td>
                        <td role="cell" data-label="Module" className={stackCell(S, { label: true })}>
                          <Badge tone="neutral">{ADMIN_MODULE_LABEL[g.module]}</Badge>
                        </td>
                        <td role="cell" data-label="Granted" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {fmtDateTime(g.grantedAt)}
                          <span className="block text-caption text-ink-3">by {g.grantedByName}</span>
                        </td>
                        <td role="cell" data-label="Revoked" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {fmtDateTime(g.revokedAt)}
                          <span className="block text-caption text-ink-3">by {g.revokedByName ?? "unknown"}</span>
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Grant Module">
            <form action={grantModuleAccess}>
              <NoImplicitSubmit />
              <SubmissionToken />
              <FieldGrid>
                <Field label="Login" required span={12}>
                  <Select name="userId" required defaultValue="">
                    <option value="" disabled>
                      Choose a login…
                    </option>
                    {logins.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} · {ROLE_LABEL[l.role] ?? l.role}
                        {l.username ? ` (${l.username})` : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Module" required span={12}>
                  <Select name="module" required defaultValue="">
                    <option value="" disabled>
                      Choose a module…
                    </option>
                    {ADMIN_MODULES.map((m) => (
                      <option key={m} value={m}>
                        {ADMIN_MODULE_LABEL[m]}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FieldGrid>
              <p className={NOTE}>
                Payroll is never granted to a clinical role (
                {CLINICAL_ROLES.map((r) => ROLE_LABEL[r] ?? r).join(", ")}). A grant takes effect at once; revoking it
                keeps the record.
              </p>
              <div className="mt-[20px] flex justify-end border-t border-line pt-[16px]">
                <SubmitButton>
                  <ShieldCheck size={15} strokeWidth={2} aria-hidden />
                  Grant Module
                </SubmitButton>
              </div>
            </form>
          </Panel>

          <Panel title="The modules" className="mt-stack">
            <ul className="flex flex-col gap-[10px]">
              {ADMIN_MODULES.map((m) => (
                <li key={m}>
                  <span className="block font-medium text-ink">{ADMIN_MODULE_LABEL[m]}</span>
                  <span className="block text-caption text-ink-3">{ADMIN_MODULE_HINT[m]}</span>
                </li>
              ))}
            </ul>
            <p className={NOTE}>Every module appears in the menu of each login granted it (Leave approvals as Staff Leave, Requests as All Requests, which shows every request; deciding stays with the managers up each request's reporting line and the administrator; Department Requests as All Dept Requests, read the same way). Maintenance is for the maintenance team: it works the breakdown tickets and checks each replacement request. Payroll holds salary structures, the monthly salary register and payslips: grant it only to the logins that run payroll.</p>
          </Panel>
        </div>
      </div>
    </>
  );
}
