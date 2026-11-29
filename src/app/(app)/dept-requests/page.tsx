import Link from "next/link";
import { Inbox, PackagePlus, PackageSearch, Wrench } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { awaitingMyDecision, deptRequestList, deptRequestViewer, replaceableAssets } from "@/lib/department-request-data";
import { isDeptKind, isUrgency } from "@/lib/department-requests";
import { DepartmentSwitch, DeptRequestForm, DeptRequestTable, KindSwitch } from "./_components/dept-request-ui";

export const dynamic = "force-dynamic";

/**
 * Department Requests (owner decisions, 29 Nov 2026): a self-service screen
 * in every login's menu (@/lib/access SELF_SERVICE_NAV). What it shows comes
 * from the login itself:
 *  - the Head or Deputy of a department (named by the administrator) raises
 *    the department's requests here (replace an asset, or add a new item;
 *    chosen by plain links so it works without JavaScript) and follows every
 *    request of the department;
 *  - a login with requests awaiting its approval (an approver up a raiser's
 *    line, or the administrator for those that reached the top) sees them
 *    under Awaiting My Approval;
 *  - the maintenance team is pointed to its Replacement Checks;
 *  - anyone else is told who uses this page.
 * Each request opens on its own page, with its steps and the actions the
 * viewer may take.
 */
export default async function DeptRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ department?: string; kind?: string; assetId?: string; quantity?: string; amount?: string; urgency?: string }>;
}) {
  const me = await requirePageAccess();
  const sp = await searchParams;
  const viewer = await deptRequestViewer(me);
  const hodDepartments = viewer.hod;
  const current = hodDepartments.find((d) => String(d.departmentId) === sp.department) ?? hodDepartments[0];
  const kind = sp.kind && isDeptKind(sp.kind) ? sp.kind : "replacement";
  const [awaiting, mine, assets] = await Promise.all([
    awaitingMyDecision(me),
    hodDepartments.length ? deptRequestList({ departmentIds: hodDepartments.map((d) => d.departmentId) }) : Promise.resolve([]),
    current && kind === "replacement" ? replaceableAssets([current.departmentId]) : Promise.resolve([]),
  ]);
  const returned = mine.filter((r) => r.status === "returned" && r.raisedBy === me.id);
  const subtitle = hodDepartments.length
    ? hodDepartments.map((d) => `${d.role === "head" ? "Head" : "Deputy"}, ${d.departmentName}`).join(" · ")
    : "Replace and add requests from Heads of Department, and their approvals";

  const actions = (
    <>
      {viewer.maintenanceTeam && (
        <Link href="/maintenance/replacement-checks" className={buttonVariants({ variant: "secondary" })}>
          <Wrench size={14} strokeWidth={2} aria-hidden />
          Replacement Checks{viewer.checks > 0 ? ` (${viewer.checks})` : ""}
        </Link>
      )}
      {viewer.allRequests && (
        <Link href="/all-department-requests" className={buttonVariants({ variant: "secondary" })}>
          <PackageSearch size={14} strokeWidth={2} aria-hidden />
          All Department Requests
        </Link>
      )}
    </>
  );

  const awaitingPanel =
    awaiting.length > 0 ? (
      <Panel title={`Awaiting My Approval (${awaiting.length})`} bodyClassName="p-0">
        <DeptRequestTable rows={awaiting} showDepartment label="Department requests awaiting my approval" />
      </Panel>
    ) : null;

  if (!current) {
    return (
      <>
        <PageHeader title="Department Requests" subtitle={subtitle} actions={actions} />
        {awaitingPanel ?? (
          <Panel>
            <EmptyState
              icon={<Inbox strokeWidth={1.75} />}
              title="Nothing here for you"
              message={
                viewer.maintenanceTeam
                  ? "A Head of Department raises requests here to replace an asset or add a new item. Replacements waiting for the maintenance team's check are under Replacement Checks."
                  : "A Head of Department (or their deputy) raises requests here to replace an asset or add a new item, and the approvers up their reporting line decide them. The administrator names each department's Head. Requests waiting for your approval appear here when there are any."
              }
            />
          </Panel>
        )}
      </>
    );
  }

  const open = mine.filter((r) => r.status === "maintenance_check" || r.status === "pending" || r.status === "returned").length;

  return (
    <>
      <PageHeader title="Department Requests" subtitle={subtitle} actions={actions} />

      {returned.length > 0 && (
        <Notice tone="warn" title={returned.length === 1 ? "A request was returned for changes" : `${returned.length} requests were returned for changes`} className="mb-[20px]">
          Open {returned.length === 1 ? "it" : "each"} to read the comment, edit and resubmit, or withdraw it.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 flex min-w-0 flex-col gap-stack 2xl:col-span-8">
          {awaitingPanel}
          <Panel
            title={`${hodDepartments.length === 1 ? `${current.departmentName} Requests` : "My Departments' Requests"} (${mine.length})`}
            note={open > 0 ? `${open} open` : undefined}
            bodyClassName={mine.length ? "p-0" : undefined}
          >
            {mine.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<PackagePlus strokeWidth={1.75} />}
                title="No request raised yet"
                message="Raise one with the form. Each is listed here with where it stands."
              />
            ) : (
              <DeptRequestTable rows={mine} showDepartment={hodDepartments.length > 1} label="My departments' requests" />
            )}
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          <Panel title="Raise a Request" note={current.departmentName}>
            {hodDepartments.length > 1 && (
              <div className="mb-[12px] overflow-x-auto">
                <DepartmentSwitch departments={hodDepartments} current={current.departmentId} kind={kind} />
              </div>
            )}
            <div className="mb-[16px]">
              <KindSwitch current={kind} departmentId={current.departmentId} />
            </div>
            <DeptRequestForm
              key={`${current.departmentId}-${kind}`}
              kind={kind}
              departmentId={current.departmentId}
              values={{
                assetId: sp.assetId,
                quantity: sp.quantity,
                amount: sp.amount,
                urgency: sp.urgency && isUrgency(sp.urgency) ? sp.urgency : undefined,
              }}
              assets={assets}
            />
          </Panel>
          <Panel title="How It Is Decided">
            <ul className="flex list-disc flex-col gap-[6px] pl-[18px] text-body-sm text-ink-2">
              <li>A replacement goes first to the maintenance team. If they find the asset can be repaired, the request closes and a repair ticket is opened.</li>
              <li>Then your reporting manager decides, and up the line: the first approver whose approval limit covers the amount gives the final approval.</li>
              <li>A manager who has left or has no working login is skipped. When nobody is left, the administrator decides.</li>
              <li>An approver may return it to you for changes. You edit and resubmit it, and it starts again from the beginning.</li>
            </ul>
          </Panel>
        </div>
      </div>
    </>
  );
}
