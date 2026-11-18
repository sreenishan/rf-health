import Link from "next/link";
import { ChevronLeft, ChevronRight, History, ShieldCheck } from "lucide-react";
import { and, asc, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, auditLog, db, patient, securityEvent, first } from "@/lib/db";
import { ACTION_LABEL, ENTITY_LABEL, PAYROLL_ENTITIES, type Change } from "@/lib/audit";
import { hasModule } from "@/lib/modules";
import {
  MASTER_LABEL,
  SECURITY_ACTIONS,
  SECURITY_CATEGORY_LABEL,
  actionsIn,
  isSecurityAction,
  isSecurityCategory,
  type SecurityCategory,
} from "@/lib/security-events";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { browserSummary, maskIp } from "@/lib/request-display";
import { Badge, type Tone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { TabNav } from "@/components/ui/tab-nav";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { PILLS_WRAP_NARROW, STACK_660, stackCell } from "@/components/ui/stacked-table";
import { PatientCell } from "@/components/patient-cell";
import { readableChange } from "@/components/audit-trail";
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
  created: "info",
  accepted: "done",
  declined: "warn",
  revoked: "warn",
  reconsented: "info",
  signed: "done",
  verified: "done",
  refuted: "warn",
  handed_over: "info",
  returned: "info",
  discontinued: "warn",
  entered_in_error: "critical",
  allergy_override: "critical",
  printed: "neutral",
  confirmed: "done",
  cancelled: "warn",
  // Assets (0026).
  condition_changed: "info",
  disposed: "warn",
  approved: "done",
  rejected: "warn",
  received: "done",
  // Leave management (0027).
  applied: "info",
  adjusted: "info",
  // Approval requests (0028).
  raised: "info",
  resubmitted: "info",
  withdrawn: "neutral",
  limit_changed: "info",
  // Payroll (0029).
  generated: "info",
  regenerated: "info",
  finalised: "done",
  exported: "neutral",
  adjustment_added: "info",
};

type SearchParams = { view?: string; user?: string; entity?: string; type?: string; page?: string };

/**
 * The Audit Log, administrator only (enforced by the shell's access rules).
 * Payroll's rows (PAYROLL_ENTITIES: structures with their amounts, the
 * register, payslips) are read only for a viewer who may open Payroll
 * (hasModule), should the log ever open to anyone else.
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
 *
 * Laid out on the shared set: the views are the underline tabs (TabNav), each
 * view one panel with its filters and total on top, then the rows, then the
 * pages. Test hooks (keep): the nav "Audit Log views"; select[name=user],
 * select[name=entity], select[name=type] and Apply; the corrections total as
 * `<span class="... tnum">N</span> changes` (access-matrix.spec.ts reads that
 * markup from the HTML, so the span carries no other attribute and the number
 * is unformatted); `data-security-event-total`; `tr[data-security-event]` with
 * its `[data-actor]` cell (the name alone) and `[data-target]` cell; the nav
 * "Pagination".
 */
export default async function AuditLogPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const me = await requirePageAccess();
  // Salary structures, the register and payslips (step 5f) carry salary
  // amounts: their rows are read only for a viewer who may open Payroll (the
  // administrator always may). Anyone else is never sent them, nor offered
  // them as a record type.
  const payroll = await hasModule(me, "payroll");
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
      <TabNav
        label="Audit Log views"
        pendingIndicator
        items={[
          { href: "/audit", label: "Record Corrections", icon: History, current: view === "corrections" },
          { href: "/audit?view=security", label: "Security Events", icon: ShieldCheck, current: view === "security" },
        ]}
      />
      {view === "security" ? <SecurityEvents sp={sp} users={users} /> : <Corrections sp={sp} users={users} payroll={payroll} />}
    </>
  );
}

type UserOption = { id: number; name: string };

/** Newer / Older links; at either end the control is plain text, not a dead link. */
function Pagination({ page, pages, href }: { page: number; pages: number; href: (p: number) => string }) {
  if (pages <= 1) return null;
  const off = cn(buttonVariants({ variant: "secondary", size: "sm" }), "pointer-events-none opacity-50 shadow-none");
  return (
    <nav
      aria-label="Pagination"
      className="flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px] border-t border-line px-gutter-sm py-[12px] text-label text-ink-3 sm:px-gutter"
    >
      <span className="tnum">
        Page {page} of {pages}
      </span>
      <span className="flex gap-[8px]">
        {page === 1 ? (
          <span aria-disabled="true" className={off}>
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
          <span aria-disabled="true" className={off}>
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

/**
 * Each field's old and new value. With the entry's `entity` (Record Corrections), a stored status reads in the
 * app's words, as in the history panel (readableChange, @/components/audit-trail); a value with no label is shown
 * as stored. Display only: the stored entry is unchanged.
 */
function ChangeList({ changes, entity }: { changes: Change[]; entity?: string }) {
  if (changes.length === 0) return null;
  const shown = entity ? changes.map((c) => readableChange(entity, c)) : changes;
  return (
    <ul className="mt-[6px] space-y-[2px] text-label text-ink-3">
      {shown.map((c, i) => (
        <li key={i} className="wrap-anywhere">
          {c.field}: <span className="line-through">{c.from ?? "empty"}</span> to{" "}
          <span className="font-medium text-ink">{c.to ?? "empty"}</span>
        </li>
      ))}
    </ul>
  );
}

function UserFilter({ users, userId }: { users: UserOption[]; userId: number | undefined }) {
  return (
    <div className="w-full sm:w-[240px]">
      <Label htmlFor="audit-user">User</Label>
      <Select id="audit-user" name="user" defaultValue={userId ? String(userId) : ""}>
        <option value="">All users</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
          </option>
        ))}
      </Select>
    </div>
  );
}

/**
 * A view's filter bar: the filters, Apply, Clear Filters, and the total at the end. The bar sets the 13px body
 * size its links and total inherit (labels, fields and buttons keep their own), so no size token goes through
 * cn() beside a colour.
 */
const FILTER_BAR =
  "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";

/** Clear Filters: the shared ClearFiltersLink, as tall as the controls beside it. */
const CLEAR_LINK = "inline-flex h-[36px] items-center";

/**
 * Both views' tables are tables on a tablet and every laptop (from 660px of card, STACK_660) and stacked
 * records on a phone, so the badge, the patient and what changed never go behind a sideways scroll. They no
 * longer hold a 980 or 1,080px minimum: the prose wraps under a 140px floor for what changed and the details (a
 * word longer than that, a login's username, breaks inside it), the patient under a 120px one, the reason is the
 * change's last line ("What Changed / Reason") and the source the details' ("Details / Source"), a username, an
 * address or a long value may break anywhere, and in a card under 860px an event's pill may take two lines. So
 * each needs at most about 650px: it fits a 768 tablet's card (about 703px with a scrollbar) and the 1024
 * window's with the labelled rail kept open (about 679px).
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Rows read from the top, on 12px of padding, in the table; a stacked record sets its own rhythm. */
const TOP = "@min-[660px]:py-[12px] @min-[660px]:align-top";
/** What changed, or the details: the row's prose, never squeezed under 140px in the table. */
const PROSE = "@min-[660px]:min-w-[140px] @min-[660px]:max-w-[420px]";

/** The total at the bar's end; the number itself keeps `font-semibold text-ink tnum`. */
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";

/** When: the date, and the time under it. */
function When({ at }: { at: Date }) {
  return (
    <>
      <span className="block text-body-sm text-ink-2">{fmtDate(at)}</span>
      <span className="mt-[2px] block text-caption text-ink-3">{fmtTime(at)}</span>
    </>
  );
}

/* ── Record corrections ──────────────────────────────────────────────────── */

async function Corrections({ sp, users, payroll }: { sp: SearchParams; users: UserOption[]; payroll: boolean }) {
  const userId = parseId(sp.user) ?? undefined;
  const hidden: readonly string[] = payroll ? [] : PAYROLL_ENTITIES;
  const entityLabels = Object.entries(ENTITY_LABEL).filter(([k]) => !hidden.includes(k));
  const entity = sp.entity && sp.entity in ENTITY_LABEL && !hidden.includes(sp.entity) ? sp.entity : undefined;

  const where = and(
    userId ? eq(auditLog.userId, userId) : undefined,
    entity ? eq(auditLog.entity, entity) : undefined,
    hidden.length > 0 ? notInArray(auditLog.entity, [...hidden]) : undefined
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
      <form method="get" className={FILTER_BAR}>
        <UserFilter users={users} userId={userId} />
        <div className="w-full sm:w-[220px]">
          <Label htmlFor="audit-entity">Record type</Label>
          <Select id="audit-entity" name="entity" defaultValue={entity ?? ""}>
            <option value="">All records</option>
            {entityLabels.map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>
          Apply
        </button>
        {/* D-50 (UI-49): the shared Clear Filters, one at a time (the empty state's when nothing matches). */}
        {(userId || entity) && rows.length > 0 && <ClearFiltersLink href="/audit" className={CLEAR_LINK} />}
        <span className={TOTAL}>
          <span className="font-semibold text-ink tnum">{total}</span> {total === 1 ? "change" : "changes"}
        </span>
      </form>

      {rows.length === 0 ? (
        <EmptyState
          icon={<History strokeWidth={1.75} />}
          title="No changes recorded"
          message={
            userId || entity
              ? "Nothing matches these filters. Try all users or all record types."
              : "Corrections appear here as soon as someone edits patient details, reschedules an appointment, adds a note addendum or voids a bill."
          }
          action={
            userId || entity ? (
              <Link href="/audit" className={buttonVariants({ variant: "secondary" })}>
                Clear Filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="@container">
          <Table role="table" className={S.table} aria-label="Record corrections">
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="w-[1%]">
                  When
                </TH>
                <TH role="columnheader">User</TH>
                <TH role="columnheader">Record</TH>
                <TH role="columnheader" className="min-w-[120px]">
                  Patient
                </TH>
                <TH role="columnheader" className="whitespace-normal">
                  What <span className="whitespace-nowrap">Changed /</span> Reason
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => (
                <TR key={r.id} role="row" className={cn(S.row, "align-top")}>
                  <td role="cell" data-label="When" className={cell(cn(TOP, "whitespace-nowrap tnum"), { label: true })}>
                    <When at={r.at} />
                  </td>
                  <td role="cell" data-label="User" className={cell(cn(TOP, "font-medium"), { label: true })}>
                    {r.userName ?? "Unknown"}
                  </td>
                  <td role="cell" data-label="Record" className={cell(TOP, { label: true })}>
                    <span className="flex flex-col items-start gap-[6px]">
                      <Badge tone={ACTION_TONE[r.action] ?? "neutral"}>{ACTION_LABEL[r.action] ?? r.action}</Badge>
                      <span className="text-caption text-ink-3">{ENTITY_LABEL[r.entity] ?? r.entity}</span>
                    </span>
                  </td>
                  <td role="cell" data-label="Patient" className={cell(TOP, { label: true })}>
                    {r.patientId ? (
                      <PatientCell
                        name={r.patientName ?? ""}
                        href={`/patients/${r.patientId}?tab=history`}
                        uhid={r.uhid ?? ""}
                      />
                    ) : (
                      <span className="text-ink-3">–</span>
                    )}
                  </td>
                  {/* What changed, then why (the reason had a column of its own). */}
                  <td role="cell" data-label="What Changed / Reason" className={cell(cn(TOP, PROSE), { label: true, full: true })}>
                    <p className="text-body-sm text-ink wrap-anywhere">{r.summary}</p>
                    <ChangeList changes={r.changes as Change[]} entity={r.entity} />
                    <p data-reason className="mt-[6px] text-body-sm text-ink-2">
                      {r.reason ?? "–"}
                    </p>
                  </td>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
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
      <form method="get" className={FILTER_BAR}>
        <input type="hidden" name="view" value="security" />
        <UserFilter users={users} userId={userId} />
        <div className="w-full sm:w-[260px]">
          <Label htmlFor="audit-type">Event type</Label>
          <Select id="audit-type" name="type" defaultValue={type ?? ""}>
            <option value="">All events</option>
            {Object.entries(SECURITY_CATEGORY_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </div>
        <button type="submit" className={buttonVariants({ variant: "secondary" })}>
          Apply
        </button>
        {filtered && rows.length > 0 && <ClearFiltersLink href="/audit?view=security" className={CLEAR_LINK} />}
        <span className={TOTAL}>
          <span className="font-semibold text-ink tnum" data-security-event-total={total}>
            {total}
          </span>{" "}
          {total === 1 ? "event" : "events"}
        </span>
      </form>

      {rows.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck strokeWidth={1.75} />}
          title="No security events recorded"
          message={
            filtered
              ? "Nothing matches these filters. Try all users or all event types."
              : "Sign-ins, refused screens and actions, user and role changes, passwords set or changed, demo mode and masters changes appear here as they happen."
          }
          action={
            filtered ? (
              <Link href="/audit?view=security" className={buttonVariants({ variant: "secondary" })}>
                Clear Filters
              </Link>
            ) : undefined
          }
        />
      ) : (
        <div className="@container">
          <Table role="table" className={S.table} aria-label="Security events">
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader" className="w-[1%]">
                  When
                </TH>
                <TH role="columnheader">Event</TH>
                <TH role="columnheader">Done By</TH>
                <TH role="columnheader">Login</TH>
                <TH role="columnheader" className="whitespace-normal">
                  <span className="whitespace-nowrap">Details /</span> Source
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {rows.map((r) => {
                const meta = isSecurityAction(r.action) ? SECURITY_ACTIONS[r.action] : null;
                return (
                  <TR key={r.id} role="row" className={cn(S.row, "align-top")} data-security-event={r.action}>
                    <td role="cell" data-label="When" className={cell(cn(TOP, "whitespace-nowrap tnum"), { label: true })}>
                      <When at={r.at} />
                    </td>
                    {/* The event pill keeps one line from 860px of card. In a narrower card it may take two
                        (PILLS_WRAP_NARROW): kept on one line, the table needed 670px of a 679px card at 1024 with the
                        labelled rail kept open, and "Password set by administrator" would have scrolled it sideways
                        there and on a 768 tablet. */}
                    <td role="cell" data-label="Event" className={cell(cn(TOP, PILLS_WRAP_NARROW), { label: true })}>
                      <span className="flex flex-col items-start gap-[6px]">
                        <Badge tone={meta?.tone ?? "neutral"}>{meta?.label ?? r.action}</Badge>
                        {r.entity && <span className="text-caption text-ink-3">{MASTER_LABEL[r.entity] ?? r.entity}</span>}
                      </span>
                    </td>
                    <td role="cell" data-label="Done By" className={cell(cn(TOP, "font-medium"), { label: true })} data-actor>
                      {r.actorName ?? <span className="whitespace-nowrap font-normal text-ink-3">Not signed in</span>}
                    </td>
                    <td role="cell" data-label="Login" className={cell(TOP, { label: true })} data-target>
                      {r.targetName ? (
                        <>
                          {r.targetName}
                          {r.targetUsername && (
                            <span className="mt-[2px] block font-mono text-caption text-ink-3 wrap-anywhere">{r.targetUsername}</span>
                          )}
                        </>
                      ) : (
                        <span className="text-ink-3">–</span>
                      )}
                    </td>
                    {/* The details, then where the request came from (the source had a column of its own). */}
                    <td role="cell" data-label="Details / Source" className={cell(cn(TOP, PROSE), { label: true, full: true })}>
                      <p className="text-body-sm text-ink wrap-anywhere">{r.summary}</p>
                      <ChangeList changes={r.changes} />
                      {/* Shown masked (privacy, 14 Nov 2026): the address without its last part and the browser in a
                          few words. The row keeps both as reported (@/lib/request-display). */}
                      <span data-source className="mt-[6px] block font-mono text-caption text-ink-2 wrap-anywhere">
                        {maskIp(r.ip) ?? "Address not reported"}
                      </span>
                      {r.userAgent && (
                        <span data-source-browser className="mt-[2px] block wrap-anywhere text-caption text-ink-3">
                          {browserSummary(r.userAgent)}
                        </span>
                      )}
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}

      <Pagination page={page} pages={pages} href={href} />
    </Panel>
  );
}
