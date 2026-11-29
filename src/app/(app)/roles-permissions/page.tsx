import Link from "next/link";
import { asc, eq, isNull } from "drizzle-orm";
import { Check, KeyRound } from "lucide-react";
import { appUser, db, moduleAccessGrant } from "@/lib/db";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { ROLE_LABEL } from "@/lib/role-labels";
import { ADMIN_MODULES, ADMIN_MODULE_HINT, ADMIN_MODULE_LABEL, grantRefusal, isAdminModule } from "@/lib/modules";
import {
  MATRIX_ROLES,
  actionMatrix,
  screenMatrix,
  type ActionCell,
  type ScreenCell,
  type ScreenKind,
} from "@/lib/roles-permissions";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * Roles & Permissions (0033, owner 29 Nov 2026): who may open which screen
 * and run which action, by role, and who holds each administration module,
 * in one place. Read-only by the owner's decision: the matrix is built from
 * the configuration the server enforces (@/lib/roles-permissions), the
 * clinical and billing safety rules stay fixed in code, and module grants are
 * changed on Module Access. The administrator's only: the screen is in no
 * other role's menu, so canAccess refuses it to every other role.
 *
 * At phone width each matrix scrolls sideways inside its own panel (the
 * shared Table), with the screen or action name pinned on the left; the page
 * itself never scrolls sideways.
 */
export default async function RolesPermissionsPage() {
  await requirePageAccess();
  const screens = screenMatrix((role, module) => (isAdminModule(module) ? grantRefusal(role, module) : null));
  const groups = actionMatrix();
  const grants = await db
    .select({ id: moduleAccessGrant.id, module: moduleAccessGrant.module, name: appUser.name, role: appUser.role, active: appUser.active })
    .from(moduleAccessGrant)
    .innerJoin(appUser, eq(appUser.id, moduleAccessGrant.userId))
    .where(isNull(moduleAccessGrant.revokedAt))
    .orderBy(asc(appUser.name));
  const actionCount = groups.reduce((n, g) => n + g.rows.length, 0);

  return (
    <>
      <PageHeader
        title="Roles & Permissions"
        subtitle="Every role's screens and actions, and who holds each module. Read only: the safety rules are fixed, and modules are granted on Module Access."
        actions={
          <Link href="/module-access" className={buttonVariants({ variant: "secondary", size: "md" })}>
            <KeyRound size={15} strokeWidth={2} aria-hidden />
            Module Access
          </Link>
        }
      />

      <div className="flex min-w-0 flex-col gap-stack">
        <Panel title="Modules" note={`${ADMIN_MODULES.length} modules`}>
          <ul className="grid gap-[16px] md:grid-cols-2 2xl:grid-cols-3">
            {ADMIN_MODULES.map((m) => {
              const holders = grants.filter((g) => g.module === m);
              return (
                <li key={m} data-module={m} className="min-w-0 rounded-card border border-line p-[14px]">
                  <span className="block font-medium text-ink">{ADMIN_MODULE_LABEL[m]}</span>
                  <span className="mt-[2px] block text-caption text-ink-3">{ADMIN_MODULE_HINT[m]}</span>
                  <span className="mt-[10px] block text-label text-ink-2">Held by</span>
                  <ul className="mt-[4px] flex flex-wrap gap-[6px]">
                    <li>
                      <Badge tone="info">Administrator (always)</Badge>
                    </li>
                    {holders.map((h) => (
                      <li key={h.id}>
                        <Badge tone={h.active ? "neutral" : "warn"}>
                          {`${h.name} · ${ROLE_LABEL[h.role] ?? h.role}${h.active ? "" : " · login disabled"}`}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                  {holders.length === 0 && <span className="mt-[6px] block text-caption text-ink-3">No other login is granted it.</span>}
                </li>
              );
            })}
          </ul>
          <p className="mt-[12px] text-caption text-ink-3">
            Payroll is never granted to a clinical role. To grant or revoke a module, use{" "}
            <Link href="/module-access" className="font-medium text-accent hover:underline">
              Module Access
            </Link>
            .
          </p>
        </Panel>

        <Panel title="Screens by role" note={`${screens.length} screens`} bodyClassName="p-0">
          <Legend
            items={[
              ["yes", "In the role's menu"],
              ["grant", "Only while a login of that role is granted the module"],
              ["no", "Not open to the role"],
            ]}
          />
          <Table density="compact" className={MATRIX} aria-label="Screens by role">
            <MatrixHead first="Screen" />
            <TBody>
              {(["role", "module", "self"] as ScreenKind[]).map((kind) => {
                const rows = screens.filter((s) => s.kind === kind);
                if (rows.length === 0) return null;
                return [
                  <GroupRow key={`h-${kind}`} title={SCREEN_GROUP[kind]} />,
                  ...rows.map((s) => (
                    <TR key={s.href} data-screen={s.href}>
                      <TD className={FIRST}>
                        <span className="block font-medium text-ink">{s.label}</span>
                        <span className="block font-mono text-caption text-ink-3">{s.href}</span>
                      </TD>
                      {MATRIX_ROLES.map((r) => (
                        <TD key={r} className={CELL}>
                          <ScreenMark cell={s.cells[r]} />
                        </TD>
                      ))}
                    </TR>
                  )),
                ];
              })}
            </TBody>
          </Table>
        </Panel>

        <Panel title="Actions by role" note={`${actionCount} actions`} bodyClassName="p-0">
          <Legend
            items={[
              ["yes", "The role may run it"],
              ["rule", "Every login passes the role check; a module grant or the action's own rule decides"],
              ["refused", "Refused to the administrator for clinical or billing safety"],
              ["no", "Not open to the role"],
            ]}
          />
          <Table density="compact" className={MATRIX} aria-label="Actions by role">
            <MatrixHead first="Action" />
            <TBody>
              {groups.map((g) => [
                <GroupRow key={`h-${g.title}`} title={g.title} />,
                ...g.rows.map((a) => (
                  <TR key={a.action} data-action={a.action}>
                    <TD className={FIRST}>
                      <span className="block font-medium text-ink">{a.label}</span>
                      {a.anyLogin && <span className="block text-caption text-ink-3">Decided by module grant or the action&apos;s own rule</span>}
                      {a.moduleGated && <span className="block text-caption text-ink-3">Only while the login holds Payroll</span>}
                      {a.adminRefused && <span className="block text-caption text-ink-3">Refused to the administrator (safety)</span>}
                    </TD>
                    {MATRIX_ROLES.map((r) => (
                      <TD key={r} className={CELL}>
                        <ActionMark cell={a.cells[r]} />
                      </TD>
                    ))}
                  </TR>
                )),
              ])}
            </TBody>
          </Table>
        </Panel>
      </div>
    </>
  );
}

/** The pinned first column: stays in view while the role columns scroll sideways inside the panel. */
const FIRST = "sticky left-0 z-[1] min-w-[200px] max-w-[280px] bg-surface";
/** A matrix needs every role column: wider than a phone or a narrow panel, it scrolls inside its panel (the shared Table). */
const MATRIX = "min-w-[1080px]";
const CELL = "text-center";

const SCREEN_GROUP: Record<ScreenKind, string> = {
  role: "Role screens: in each role's own menu",
  module: "Module screens: the administrator, and logins granted the module",
  self: "Self-service screens: every login",
};

function MatrixHead({ first }: { first: string }) {
  return (
    <THead>
      <TR className="hover:bg-transparent">
        <TH className="sticky left-0 z-[1] bg-surface-3">{first}</TH>
        {MATRIX_ROLES.map((r) => (
          <TH key={r} className="text-center">
            {ROLE_LABEL[r] ?? r}
          </TH>
        ))}
      </TR>
    </THead>
  );
}

/** A group's heading row, across every column; its words stay pinned on the left. */
function GroupRow({ title }: { title: string }) {
  return (
    <TR className="bg-surface-2 hover:bg-surface-2">
      <th scope="colgroup" colSpan={MATRIX_ROLES.length + 1} className="h-[32px] px-gutter-sm text-left text-label font-semibold text-ink-2">
        <span className="sticky left-gutter-sm">{title}</span>
      </th>
    </TR>
  );
}

function Yes({ label }: { label: string }) {
  return (
    <span className="inline-flex text-ok">
      <Check size={15} strokeWidth={2.5} aria-hidden />
      <span className="sr-only">{label}</span>
    </span>
  );
}

function No() {
  return (
    <span className="text-ink-3">
      <span aria-hidden>·</span>
      <span className="sr-only">No</span>
    </span>
  );
}

function ScreenMark({ cell }: { cell: ScreenCell }) {
  if (cell === "yes") return <Yes label="Yes" />;
  if (cell === "grant") return <Badge tone="info">Grant</Badge>;
  return <No />;
}

function ActionMark({ cell }: { cell: ActionCell }) {
  if (cell === "yes") return <Yes label="Yes" />;
  if (cell === "rule") return <Badge tone="neutral">Rule</Badge>;
  if (cell === "refused") return <Badge tone="critical">Refused</Badge>;
  return <No />;
}

/** What each mark means, above a matrix. */
function Legend({ items }: { items: [ScreenCell | ActionCell, string][] }) {
  return (
    <ul className="flex flex-wrap gap-x-[20px] gap-y-[8px] border-b border-line px-gutter py-[12px] text-caption text-ink-3">
      {items.map(([cell, text]) => (
        <li key={cell} className={cn("flex min-w-0 items-center gap-[8px]")}>
          <span className="flex w-[52px] shrink-0 justify-center">
            {cell === "grant" ? <ScreenMark cell="grant" /> : <ActionMark cell={cell as ActionCell} />}
          </span>
          <span className="min-w-0">{text}</span>
        </li>
      ))}
    </ul>
  );
}
