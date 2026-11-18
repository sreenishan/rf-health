import { Inbox } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/lib/auth";
import { awaitingManager, leaveList, leaveViewer, type LeaveRow } from "@/lib/leave-data";
import { LeaveTable, LeaveTabs } from "../_components/leave-ui";

export const dynamic = "force-dynamic";

/**
 * Awaiting My Approval (hospital feedback step 5d): the pending leave this
 * login decides. A reporting manager sees their reports' requests that come
 * to them; the administrator and a Leave-granted login see first the
 * requests that come to the administrator (no manager able to decide), then
 * every other pending request, which they may also decide. Never the login's
 * own leave. A login that manages nobody and holds no Leave module is told
 * so: nothing of anyone else's is read for it.
 */
export default async function LeaveApprovalsPage() {
  const me = await requirePageAccess();
  const viewer = await leaveViewer(me);
  const approver = viewer.allLeave || viewer.isManager;

  let toMe: LeaveRow[] = [];
  let others: LeaveRow[] = [];
  if (viewer.allLeave) {
    const pending = (await leaveList({ status: ["pending"], order: "dates" })).filter((r) => r.staffUserId !== me.id);
    toMe = pending.filter((r) => r.route.kind === "admin" || r.route.userId === me.id);
    others = pending.filter((r) => !toMe.includes(r));
  } else if (viewer.staff && viewer.isManager) {
    toMe = (await awaitingManager(viewer.staff.id)).filter((r) => r.route.kind === "manager" && r.route.userId === me.id);
  }

  return (
    <>
      <PageHeader title="My Leave" subtitle="Leave requests waiting for your decision" />
      <LeaveTabs current="approvals" approver={approver} awaiting={viewer.awaiting} />

      {!approver ? (
        <Panel>
          <EmptyState
            icon={<Inbox strokeWidth={1.75} />}
            title="Nobody's leave comes to you"
            message="A reporting manager decides the leave of the staff who report to them. Nobody reports to you on Staff, so there is nothing for you to decide."
          />
        </Panel>
      ) : (
        <>
          <Panel
            title={viewer.allLeave ? `Coming to You (${toMe.length})` : `Your Reports' Requests (${toMe.length})`}
            note={viewer.allLeave ? "Your reports', and those with no reporting manager able to decide" : undefined}
            bodyClassName={toMe.length ? "p-0" : undefined}
          >
            {toMe.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<Inbox strokeWidth={1.75} />}
                title="Nothing is waiting for you"
                message="When someone who reports to you applies for leave, it is listed here."
              />
            ) : (
              <LeaveTable rows={toMe} showStaff showRoute={viewer.allLeave} label="Leave requests coming to you" />
            )}
          </Panel>
          {viewer.allLeave && (
            <Panel
              title={`Other Pending Requests (${others.length})`}
              note="Their reporting manager decides; you may too"
              className="mt-stack"
              bodyClassName={others.length ? "p-0" : undefined}
            >
              {others.length === 0 ? (
                <p className="text-body-sm text-ink-3">No other request is waiting.</p>
              ) : (
                <LeaveTable rows={others} showStaff showRoute label="Other pending leave requests" />
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
