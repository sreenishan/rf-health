import { Inbox } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/lib/auth";
import { reportCount } from "@/lib/leave-data";
import { requestList, requestViewer, type RequestRow } from "@/lib/request-data";
import { RequestTable, RequestTabs } from "../_components/request-ui";

export const dynamic = "force-dynamic";

/**
 * Awaiting My Approval (hospital feedback step 5e): the pending requests
 * this login decides. A manager sees those waiting for them now (each came
 * up their reports' line to them). The administrator sees first those
 * waiting for the administrator (nobody above was able to decide, or the
 * line ended), and those waiting for the administrator's own staff record
 * as a manager; then every other pending request, which the administrator
 * may decide at any step. Never the login's own requests. A login nothing
 * comes to is told so: nothing of anyone else's is read for it.
 */
export default async function RequestApprovalsPage() {
  const me = await requirePageAccess();
  const viewer = await requestViewer(me);
  const isManager = viewer.staff ? (await reportCount(viewer.staff.id)) > 0 : false;
  const approver = viewer.isAdmin || isManager;

  let toMe: RequestRow[] = [];
  let others: RequestRow[] = [];
  if (viewer.isAdmin) {
    const pending = await requestList({ status: ["pending"], notRaisedBy: me.id, order: "submitted" });
    toMe = pending.filter((r) => r.currentApproverId === null || r.currentApproverId === me.id);
    others = pending.filter((r) => !toMe.includes(r));
  } else if (approver || viewer.awaiting > 0) {
    toMe = await requestList({ awaitingUserId: me.id, notRaisedBy: me.id, order: "submitted" });
  }

  return (
    <>
      <PageHeader title="My Requests" subtitle="Requests waiting for your decision" />
      <RequestTabs current="approvals" approver={approver} awaiting={viewer.awaiting} />

      {!approver && toMe.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<Inbox strokeWidth={1.75} />}
            title="Nobody's requests come to you"
            message="A request goes to the raiser's reporting manager and on up the line. Nobody reports to you on Staff, so there is nothing for you to decide."
          />
        </Panel>
      ) : (
        <>
          <Panel
            title={viewer.isAdmin ? `Waiting for the Administrator (${toMe.length})` : `Waiting for You (${toMe.length})`}
            note={viewer.isAdmin ? "Nobody above was able to decide, or the line reached you" : "Oldest first"}
            bodyClassName={toMe.length ? "p-0" : undefined}
          >
            {toMe.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<Inbox strokeWidth={1.75} />}
                title="Nothing is waiting for you"
                message="When a request comes up the line to you, it is listed here."
              />
            ) : (
              <RequestTable rows={toMe} showRaiser label="Requests waiting for you" />
            )}
          </Panel>
          {viewer.isAdmin && (
            <Panel
              title={`With a Manager (${others.length})`}
              note="A manager decides each; you may decide at any step, and your approval is final"
              className="mt-stack"
              bodyClassName={others.length ? "p-0" : undefined}
            >
              {others.length === 0 ? (
                <p className="text-body-sm text-ink-3">No other request is waiting.</p>
              ) : (
                <RequestTable rows={others} showRaiser label="Requests with a manager" />
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
