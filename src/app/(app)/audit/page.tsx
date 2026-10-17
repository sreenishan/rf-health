import Link from "next/link";
import { ChevronLeft, ChevronRight, History, ShieldCheck } from "lucide-react";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, auditLog, db, patient, securityEvent, first } from "@/lib/db";
import { ACTION_LABEL, ENTITY_LABEL, type Change } from "@/lib/audit";
import {
  MASTER_LABEL,
  SECURITY_ACTIONS,
  SECURITY_CATEGORY_LABEL,
  actionsIn,
  isSecurityAction,
  isSecurityCategory,
  type SecurityCategory,
} from "@/lib/security-events";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const ACTION_TONE: Record<string, Tone> = {
  updated: "info",
  rescheduled: "info",
  addendum: "done",
  voided: "critical",
  closed: "warn",
  reversed: "warn",
  transferred: "info",
  consultant_changed: "info",
  corrected: "info",
  amended: "warn",
};

type SearchParams = { view?: string; user?: string; entity?: string; type?: string; page?: string };

/**
 * The Audit Log, administrator only (enforced by the shell's access rules).
 * Two views, filters as GET parameters:
 *
 * - Record corrections: every correction made anywhere in the hospital, newest
 *   first (patient details, reschedules, note addenda, voided bills, charges
 *   reversed on a voided bill, lab values corrected or amended, addenda to
 *   radiology reports).
 * - Security events (HMIS-019): sign-ins and refused sign-ins, sign-outs, user
 *   and role changes, passwords set or changed, demo mode, Reset Demo and every
 *   masters change, with who did it, which login it was about, and where the
 *   request came from. Never a password.
 */
export default async function AuditLogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requirePageAccess();
  const sp = await searchParams;
  const view = sp.view === "security" ? "security" : "corrections";
  const users = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).orderBy(asc(appUser.name));

  return (
    <>
      <PageHeader
        title="Audit Log"
        subtitle={
          view === "security"
            ? "Sign-ins, user accounts, passwords, security settings and masters: who, when and what"
            : "Every correction to a record: who, when, what changed and why"
        }
      />
      <nav aria-label="Audit Log views" className="-mx-[4px] mb-[20px] overflow-x-auto px-[4px]">
        <ul className="flex min-w-max gap-[4px] border-b border-line">
          {[
            { key: "corrections", label: "Record Corrections", href: "/audit", Icon: History },
            { key: "security", label: "Security Events", href: "/audit?view=security", Icon: ShieldCheck },
          ].map(({ key, label, href, Icon }) => {
            const on = view === key;
            return (
              <li key={key}>
                <Link
                  href={href}
                  aria-current={on ? "page" : undefined}
                  className={cn(
                    "-mb-px flex h-[44px] items-center gap-[8px] border-b-2 px-[14px] text-[13.5px] whitespace-nowrap",
                    on ? "border-accent font-semibold text-ink" : "border-transparent text-ink-2 hover:text-ink"
                  )}
                >
                  <Icon size={16} strokeWidth={1.75} className={on ? "text-accent" : "text-ink-3"} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {view === "security" ? <SecurityEvents sp={sp} users={users} /> : <Corrections sp={sp} users={users} />}
    </>
  );
}

type UserOption = { id: number; name: string };

/** Newer / Older links; at either end the control is plain text, not a dead link. */
function Pagination({ page, pages, href }: { page: number; pages: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-[20px] py-[12px] text-[13px] text-ink-3">
      <span>
        Page {page} of {pages}
      </span>
      <span className="flex gap-[6px]">
        {page === 1 ? (
          <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}>
            <ChevronLeft size={14} strokeWidth={2} aria-hidden />
            Newer
          </span>
        ) : (
          <Link href={href(page - 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            <ChevronLeft size={14} strokeWidth={2} aria-hidden />
            Newer
          </Link>
        )}
        {page === pages ? (
          <span aria-disabled="true" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}>
            Older
            <ChevronRight size={14} strokeWidth={2} aria-hidden />
          </span>
        ) : (
          <Link href={href(page + 1)} className={buttonVariants({ variant: "secondary", size: "sm" })}>
            Older
            <ChevronRight size={14} strokeWidth={2} aria-hidden />
          </Link>
        )}
      </span>
    </nav>
  );
}

/** Each field's old and new value. */
function ChangeList({ changes }: { changes: Change[] }) {
  if (changes.length === 0) return null;
  return (
    <ul className="mt-[4px] space-y-[2px] text-[12.5px] text-ink-3">
      {changes.map((c, i) => (
        <li key={i} className="break-words">
          {c.field}: <span className="line-through">{c.from ?? "empty"}</span> to{" "}
          <span className="font-medium text-ink">{c.to ?? "empty"}</span>
        </li>
      ))}
    </ul>
  );
}

function UserFilter({ users, userId }: { users: UserOption[]; userId: number | undefined }) {
  return (
    <label className="w-full sm:w-[240px]">
      <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">User</span>
      <Select name="user" defaultValue={userId ? String(userId) : ""}>
        <option value="">All users</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </Select>
    </label>
  );
}

/* ── Record corrections ──────────────────────────────────────────────────── */

async function Corrections({ sp, users }: { sp: SearchParams; users: UserOption[] }) {
  const userId = parseId(sp.user) ?? undefined;
  const entity = sp.entity && sp.entity in ENTITY_LABEL ? sp.entity : undefined;

  const where = and(
    userId ? eq(auditLog.userId, userId) : undefined,
    entity ? eq(auditLog.entity, entity) : undefined
  );
  const total = (await db.select({ n: sql<number>`count(*)::int` }).from(auditLog).where(where).then(first))?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));

  const rows = await db
      .select({
        id: auditLog.id,
        at: auditLog.at,
        entity: auditLog.entity,
        action: auditLog.action,
        summary: auditLog.summary,
        changes: auditLog.changes,
        reason: auditLog.reason,
        userName: appUser.name,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
      })
      .from(auditLog)
      .leftJoin(appUser, eq(appUser.id, auditLog.userId))
      .leftJoin(patient, eq(patient.id, auditLog.patientId))
      .where(where)
      .orderBy(desc(auditLog.at), desc(auditLog.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);

  const href = (p: number) => {
    const u = new URLSearchParams();
    if (userId) u.set("user", String(userId));
    if (entity) u.set("entity", entity);
    if (p > 1) u.set("page", String(p));
    const q = u.toString();
    return q ? `/audit?${q}` : "/audit";
  };

  return (
    <Panel bodyClassName="p-0">
      <form method="get" className="flex flex-wrap items-end gap-[12px] border-b border-line px-[20px] py-[14px]">
        <UserFilter users={users} userId={userId} />
        <label className="w-full sm:w-[220px]">
          <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Record type</span>
          <Select name="entity" defaultValue={entity ?? ""}>
            <option value="">All records</option>
            {Object.entries(ENTITY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </label>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>
          Apply
        </button>
        {(userId || entity) && (
          <Link href="/audit" className="text-[13px] font-medium text-accent hover:underline">
            Clear filters
          </Link>
        )}
        <span className="ml-auto text-[13px] text-ink-3">
          <span className="font-semibold text-ink tnum">{total}</span> {total === 1 ? "change" : "changes"}
        </span>
      </form>

      {rows.length === 0 ? (
        <EmptyState
          icon={<History strokeWidth={1.5} />}
          title="No changes recorded"
          message={
            userId || entity
              ? "Nothing matches these filters. Try all users or all record types."
              : "Corrections appear here as soon as someone edits patient details, reschedules an appointment, adds a note addendum or voids a bill."
          }
          action={
            userId || entity ? (
              <Link href="/audit" className={buttonVariants({ variant: "secondary" })}>
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Table className="min-w-[980px]">
          <THead>
            <tr>
              <TH>When</TH>
              <TH>User</TH>
              <TH>Record</TH>
              <TH>Patient</TH>
              <TH>What Changed</TH>
              <TH>Reason</TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.id} className="align-top">
                <TD className="whitespace-nowrap py-[12px] align-top text-[13px] tnum text-ink-2">{fmtDateTime(r.at)}</TD>
                <TD className="py-[12px] align-top font-medium">{r.userName ?? "Unknown"}</TD>
                <TD className="py-[12px] align-top">
                  <span className="flex flex-col items-start gap-[4px]">
                    <Badge tone={ACTION_TONE[r.action] ?? "neutral"}>{ACTION_LABEL[r.action] ?? r.action}</Badge>
                    <span className="text-[12.5px] text-ink-3">{ENTITY_LABEL[r.entity] ?? r.entity}</span>
                  </span>
                </TD>
                <TD className="py-[12px] align-top">
                  {r.patientId ? (
                    <Link href={`/patients/${r.patientId}?tab=history`} className="font-medium text-ink hover:text-accent">
                      {r.patientName}
                      <span className="block font-mono text-[11.5px] font-normal text-ink-3">{r.uhid}</span>
                    </Link>
                  ) : (
                    "–"
                  )}
                </TD>
                <TD className="max-w-[420px] py-[12px] align-top text-[13px]">
                  <p className="text-ink">{r.summary}</p>
                  <ChangeList changes={r.changes as Change[]} />
                </TD>
                <TD className="py-[12px] align-top text-[13px] text-ink-2">{r.reason ?? "–"}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      )}

      <Pagination page={page} pages={pages} href={href} />
    </Panel>
  );
}

/* ── Security events ─────────────────────────────────────────────────────── */

const actor = alias(appUser, "actor");
const target = alias(appUser, "target");

async function SecurityEvents({ sp, users }: { sp: SearchParams; users: UserOption[] }) {
  const userId = parseId(sp.user) ?? undefined;
  const type: SecurityCategory | undefined = sp.type && isSecurityCategory(sp.type) ? sp.type : undefined;

  const where = and(
    // A login's events: what it did, and what was done to it.
    userId ? or(eq(securityEvent.actorId, userId), eq(securityEvent.targetUserId, userId)) : undefined,
    type ? inArray(securityEvent.action, actionsIn(type)) : undefined
  );
  const total = (await db.select({ n: sql<number>`count(*)::int` }).from(securityEvent).where(where).then(first))?.n ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));

  const rows = await db
      .select({
        id: securityEvent.id,
        at: securityEvent.at,
        action: securityEvent.action,
        entity: securityEvent.entity,
        summary: securityEvent.summary,
        changes: securityEvent.changes,
        ip: securityEvent.ip,
        userAgent: securityEvent.userAgent,
        actorName: actor.name,
        targetName: target.name,
        targetUsername: target.username,
      })
      .from(securityEvent)
      .leftJoin(actor, eq(actor.id, securityEvent.actorId))
      .leftJoin(target, eq(target.id, securityEvent.targetUserId))
      .where(where)
      .orderBy(desc(securityEvent.at), desc(securityEvent.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);

  const href = (p: number) => {
    const u = new URLSearchParams({ view: "security" });
    if (userId) u.set("user", String(userId));
    if (type) u.set("type", type);
    if (p > 1) u.set("page", String(p));
    return `/audit?${u.toString()}`;
  };
  const filtered = !!(userId || type);

  return (
    <Panel bodyClassName="p-0">
      <form method="get" className="flex flex-wrap items-end gap-[12px] border-b border-line px-[20px] py-[14px]">
        <input type="hidden" name="view" value="security" />
        <UserFilter users={users} userId={userId} />
        <label className="w-full sm:w-[260px]">
          <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Event type</span>
          <Select name="type" defaultValue={type ?? ""}>
            <option value="">All events</option>
            {Object.entries(SECURITY_CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </label>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>
          Apply
        </button>
        {filtered && (
          <Link href="/audit?view=security" className="text-[13px] font-medium text-accent hover:underline">
            Clear filters
          </Link>
        )}
        <span className="ml-auto text-[13px] text-ink-3">
          <span className="font-semibold text-ink tnum" data-security-event-total={total}>
            {total}
          </span>{" "}
          {total === 1 ? "event" : "events"}
        </span>
      </form>

      {rows.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck strokeWidth={1.5} />}
          title="No security events recorded"
          message={
            filtered
              ? "Nothing matches these filters. Try all users or all event types."
              : "Sign-ins, refused screens and actions, user and role changes, passwords set or changed, demo mode and masters changes appear here as they happen."
          }
          action={
            filtered ? (
              <Link href="/audit?view=security" className={buttonVariants({ variant: "secondary" })}>
                Clear filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <Table className="min-w-[1080px]">
          <THead>
            <tr>
              <TH>When</TH>
              <TH>Event</TH>
              <TH>Done By</TH>
              <TH>Login</TH>
              <TH>Details</TH>
              <TH>Source</TH>
            </tr>
          </THead>
          <TBody>
            {rows.map((r) => {
              const meta = isSecurityAction(r.action) ? SECURITY_ACTIONS[r.action] : null;
              return (
                <TR key={r.id} className="align-top" data-security-event={r.action}>
                  <TD className="whitespace-nowrap py-[12px] align-top text-[13px] tnum text-ink-2">{fmtDateTime(r.at)}</TD>
                  <TD className="py-[12px] align-top">
                    <span className="flex flex-col items-start gap-[4px]">
                      <Badge tone={meta?.tone ?? "neutral"}>{meta?.label ?? r.action}</Badge>
                      {r.entity && <span className="text-[12.5px] text-ink-3">{MASTER_LABEL[r.entity] ?? r.entity}</span>}
                    </span>
                  </TD>
                  <TD className="py-[12px] align-top font-medium" data-actor>
                    {r.actorName ?? <span className="font-normal text-ink-3">Not signed in</span>}
                  </TD>
                  <TD className="py-[12px] align-top" data-target>
                    {r.targetName ? (
                      <>
                        {r.targetName}
                        {r.targetUsername && <span className="block font-mono text-[11.5px] text-ink-3">{r.targetUsername}</span>}
                      </>
                    ) : (
                      "–"
                    )}
                  </TD>
                  <TD className="max-w-[420px] py-[12px] align-top text-[13px]">
                    <p className="text-ink">{r.summary}</p>
                    <ChangeList changes={r.changes} />
                  </TD>
                  <TD className="max-w-[220px] py-[12px] align-top text-[12px] text-ink-3">
                    <span className="block font-mono text-ink-2">{r.ip ?? "Address not reported"}</span>
                    {r.userAgent && (
                      <span className="mt-[2px] block break-words" title={r.userAgent}>
                        {r.userAgent.length > 80 ? `${r.userAgent.slice(0, 80)}…` : r.userAgent}
                      </span>
                    )}
                  </TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
      )}

      <Pagination page={page} pages={pages} href={href} />
    </Panel>
  );
}
