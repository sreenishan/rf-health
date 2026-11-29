import Link from "next/link";
import { redirect } from "next/navigation";
import { ClipboardCheck, History } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { fmtDateTime } from "@/lib/utils";
import { recentChecks, replacementChecks } from "@/lib/department-request-data";
import { DEPT_ACTION_LABEL, DEPT_ACTION_TONE, type DeptRequestAction } from "@/lib/department-requests";
import { DeptRequestTable } from "../../dept-requests/_components/dept-request-ui";

export const dynamic = "force-dynamic";

/**
 * Replacement Checks (owner decisions, 29 Nov 2026): the maintenance team's
 * queue of department requests to replace an asset, oldest first. Each opens
 * on the request's page, where the team confirms the replacement (it cannot
 * be repaired: it goes on to the approvers) or says it can be repaired (the
 * request closes, a repair ticket is opened and the asset is marked Needs
 * repair). Under /maintenance, so requirePageAccess opens it for the
 * administrator and a login granted Maintenance (MODULE_NAV); the page asks
 * hasModule again before reading anything. Below the queue, the team's
 * recent checks.
 */
export default async function ReplacementChecksPage() {
  const me = await requirePageAccess();
  if (!(await hasModule(me, "maintenance"))) redirect("/no-access");
  const [queue, recent] = await Promise.all([replacementChecks(), recentChecks(20)]);

  return (
    <>
      <PageHeader title="Replacement Checks" subtitle="Department requests to replace an asset: check whether it can be repaired before it goes to the approvers" />

      <Panel title={`Waiting for a Check (${queue.length})`} bodyClassName={queue.length ? "p-0" : undefined}>
        {queue.length === 0 ? (
          <EmptyState
            variant="compact"
            icon={<ClipboardCheck strokeWidth={1.75} />}
            title="No replacement is waiting"
            message="When a Head of Department asks to replace an asset, it is listed here for the maintenance team to check first."
          />
        ) : (
          <DeptRequestTable rows={queue} showDepartment label="Replacements waiting for a maintenance check" />
        )}
      </Panel>

      <Panel
        title={
          <h2 className="flex items-center gap-[8px] text-card-title font-semibold text-ink">
            <History size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
            Recent Checks
          </h2>
        }
        className="mt-stack"
        bodyClassName={recent.length ? "p-0" : undefined}
      >
        {recent.length === 0 ? (
          <p className="text-body-sm text-ink-3">No replacement has been checked yet.</p>
        ) : (
          <ul className="divide-y divide-line" aria-label="Recent checks">
            {recent.map((c) => (
              <li key={`${c.requestId}-${c.at.getTime()}`} className="flex flex-wrap items-start gap-x-[12px] gap-y-[4px] px-gutter-sm py-[12px] sm:px-gutter">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-[8px]">
                    <Badge tone={DEPT_ACTION_TONE[c.action as DeptRequestAction]} dot>
                      {DEPT_ACTION_LABEL[c.action as DeptRequestAction]}
                    </Badge>
                    <span className="break-words text-body-sm font-medium text-ink">{c.itemName}</span>
                  </div>
                  <p className="mt-[2px] text-caption text-ink-3">
                    {c.department}
                    {c.assetTag ? ` · ${c.assetTag}` : ""} · {fmtDateTime(c.at)}
                    {c.byName ? ` by ${c.byName}` : ""}
                  </p>
                  {c.comment && <p className="mt-[4px] break-words text-body-sm text-ink-2">“{c.comment}”</p>}
                </div>
                <Link href={`/dept-requests/${c.requestId}`} className="text-label font-medium text-accent hover:underline">
                  Open
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
