import Link from "next/link";
import { ChevronLeft, ChevronRight, History } from "lucide-react";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { appUser, auditLog, db, patient, first } from "@/lib/db";
import { ACTION_LABEL, ENTITY_LABEL, type Change } from "@/lib/audit";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge, type Tone } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
const ACTION_TONE: Record<string, Tone> = { updated: "info", rescheduled: "info", addendum: "done", voided: "critical" };

/**
 * Every correction made anywhere in the hospital, newest first: patient
 * details, reschedules, note addenda and voided bills. Administrator only
 * (enforced by the shell's access rules). Filters are GET parameters.
 */
export default async function AuditLogPage({
  searchParams,
}: {
  searchParams: Promise<{ user?: string; entity?: string; page?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const userId = Number(sp.user) || undefined;
  const entity = sp.entity && sp.entity in ENTITY_LABEL ? sp.entity : undefined;

  const where = and(
    userId ? eq(auditLog.userId, userId) : undefined,
    entity ? eq(auditLog.entity, entity) : undefined
  );
  const total = (await db.select({ n: sql<number>`count(*)::int` }).from(auditLog).where(where).then(first))!?.n ?? 0;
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

  const users = await db.select({ id: appUser.id, name: appUser.name }).from(appUser).orderBy(asc(appUser.name));
  const href = (p: number) => {
    const u = new URLSearchParams();
    if (userId) u.set("user", String(userId));
    if (entity) u.set("entity", entity);
    if (p > 1) u.set("page", String(p));
    const q = u.toString();
    return q ? `/audit?${q}` : "/audit";
  };

  return (
    <>
      <PageHeader title="Audit Log" subtitle="Every correction to a record: who, when, what changed and why" />

      <Panel bodyClassName="p-0">
        <form method="get" className="flex flex-wrap items-end gap-[12px] border-b border-line px-[20px] py-[14px]">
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
                    {(r.changes as Change[]).length > 0 && (
                      <ul className="mt-[4px] space-y-[2px] text-[12.5px] text-ink-3">
                        {(r.changes as Change[]).map((c, i) => (
                          <li key={i} className="break-words">
                            {c.field}: <span className="line-through">{c.from ?? "empty"}</span> to{" "}
                            <span className="font-medium text-ink">{c.to ?? "empty"}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </TD>
                  <TD className="py-[12px] align-top text-[13px] text-ink-2">{r.reason ?? "–"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}

        {pages > 1 && (
          <nav aria-label="Pagination" className="flex items-center justify-between border-t border-line px-[20px] py-[12px] text-[13px] text-ink-3">
            <span>
              Page {page} of {pages}
            </span>
            <span className="flex gap-[6px]">
              {/* At either end the control is plain text, not a dead link, so
                  keyboard focus never lands on something that does nothing. */}
              {page === 1 ? (
                <span
                  aria-disabled="true"
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}
                >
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
                <span
                  aria-disabled="true"
                  className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "opacity-40")}
                >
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
        )}
      </Panel>
    </>
  );
}
