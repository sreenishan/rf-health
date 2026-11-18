import Link from "next/link";
import { IdCard, Send } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { reportCount } from "@/lib/leave-data";
import { activeDepartments, chainPeople, requestList, requestViewer, transferableAssets } from "@/lib/request-data";
import { isRequestType, lineAbove } from "@/lib/requests";
import { ApprovalLine, RequestForm, RequestTable, RequestTabs, TypeSwitch } from "./_components/request-ui";

export const dynamic = "force-dynamic";

/**
 * My Requests (hospital feedback step 5e, owner approval 18 Nov 2026): every
 * login's own approval requests. Open to every role (a self-service screen,
 * @/lib/access SELF_SERVICE_NAV); what it shows comes from the login's own
 * staff record: the requests it raised (each opening on its page, to edit a
 * returned one, withdraw or follow its steps), the form to raise one
 * (Purchase, Asset transfer or Other, chosen by plain links so it works
 * without JavaScript), and the approval line a request walks, with each
 * manager's limit and who would be skipped. A login with no staff record is
 * told so, and how to get one linked.
 */
export default async function MyRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; assetId?: string; toDepartmentId?: string; amount?: string }>;
}) {
  const me = await requirePageAccess();
  const sp = await searchParams;
  const viewer = await requestViewer(me);
  const mine = viewer.staff;
  const isManager = mine ? (await reportCount(mine.id)) > 0 : false;
  const approver = viewer.isAdmin || isManager;

  if (!mine) {
    return (
      <>
        <PageHeader title="My Requests" subtitle="Purchases, asset transfers and other requests, and their approvals" />
        <RequestTabs current="mine" approver={approver} awaiting={viewer.awaiting} />
        <Panel>
          <EmptyState
            icon={<IdCard strokeWidth={1.75} />}
            title="No staff record is linked to your login"
            message={
              me.role === "admin"
                ? "A request is raised from a staff record and goes up its reporting line. Link your login to your record on Staff to raise your own. Requests waiting for the administrator are under Awaiting My Approval."
                : "A request is raised from a staff record and goes up its reporting line. Ask the administrator to link your login to your staff record on Staff."
            }
            action={
              me.role === "admin" ? (
                <Link href="/staff" className={buttonVariants({ variant: "secondary" })}>
                  Open Staff
                </Link>
              ) : undefined
            }
          />
        </Panel>
      </>
    );
  }

  const type = sp.type && isRequestType(sp.type) ? sp.type : "purchase";
  const [requests, assets, departments, people] = await Promise.all([
    requestList({ raisedByStaffId: mine.id }),
    type === "asset_transfer" ? transferableAssets() : Promise.resolve([]),
    type === "asset_transfer" ? activeDepartments() : Promise.resolve([]),
    chainPeople(),
  ]);
  const line = lineAbove(people, mine.id, me.id);
  const open = requests.filter((r) => r.status === "pending" || r.status === "returned").length;
  const returned = requests.filter((r) => r.status === "returned");

  return (
    <>
      <PageHeader title="My Requests" subtitle={`${mine.name} · ${mine.designation}, ${mine.department}`} />
      <RequestTabs current="mine" approver={approver} awaiting={viewer.awaiting} />

      {mine.status !== "active" && (
        <Notice tone="info" title="Your staff record is marked as left" className="mb-[20px]">
          Your requests are kept. No new request is raised.
        </Notice>
      )}
      {returned.length > 0 && (
        <Notice tone="warn" title={returned.length === 1 ? "A request was returned for changes" : `${returned.length} requests were returned for changes`} className="mb-[20px]">
          Open {returned.length === 1 ? "it" : "each"} to read the comment, edit and resubmit, or withdraw it.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel
            title={`My Requests (${requests.length})`}
            note={open > 0 ? `${open} open` : undefined}
            bodyClassName={requests.length ? "p-0" : undefined}
          >
            {requests.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<Send strokeWidth={1.75} />}
                title="No request raised yet"
                message="Raise one with the form. Each is listed here with where it is in its approval line."
              />
            ) : (
              <RequestTable rows={requests} label="My requests" />
            )}
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {mine.status === "active" ? (
            <Panel title="Raise a Request">
              <div className="mb-[16px]">
                <TypeSwitch current={type} />
              </div>
              <RequestForm
                key={type}
                type={type}
                values={{ assetId: sp.assetId, toDepartmentId: sp.toDepartmentId, amount: sp.amount }}
                assets={assets}
                departments={departments}
              />
            </Panel>
          ) : (
            <Panel title="Read only">
              <p className="text-body-sm text-ink-3">A staff member who has left keeps their requests. Nothing more is raised.</p>
            </Panel>
          )}
          <Panel title="Your Approval Line" note="Who decides, nearest first">
            {line.length === 0 ? (
              <p className="text-body-sm text-ink-3">No reporting manager is recorded for you, so your requests go straight to the administrator.</p>
            ) : (
              <ApprovalLine line={line} />
            )}
            <p className="mt-[12px] text-caption text-ink-3">
              Each manager approves and passes it up. It is final with the first manager whose approval limit covers the amount, or with the
              administrator. A manager who has left or has no working login is skipped.
            </p>
          </Panel>
        </div>
      </div>
    </>
  );
}
