import Link from "next/link";
import { CalendarOff, IdCard } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { buttonVariants } from "@/components/ui/button";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { balancesOf, leaveList, leaveTypes, leaveViewer, routeForManager } from "@/lib/leave-data";
import { routeSentence } from "@/lib/leave";
import { ApplyForm, BalanceTiles, LeaveTable, LeaveTabs } from "./_components/leave-ui";

export const dynamic = "force-dynamic";

/**
 * My Leave (hospital feedback step 5d, owner approval 18 Nov 2026): every
 * login's own leave. Open to every role (a self-service screen, @/lib/access
 * SELF_SERVICE_NAV); what it shows comes from the login's own staff record:
 * this year's balances, the application form, and the login's own requests,
 * each opening on its page (cancel there). Nobody else's leave is read here.
 * A login with no staff record is told so, and how to get one linked.
 */
export default async function MyLeavePage({
  searchParams,
}: {
  searchParams: Promise<{ leaveTypeId?: string; from?: string; to?: string; halfDay?: string }>;
}) {
  const me = await requirePageAccess();
  const sp = await searchParams;
  const viewer = await leaveViewer(me);
  const approver = viewer.allLeave || viewer.isManager;
  const year = Number(isoDate(new Date()).slice(0, 4));
  const mine = viewer.staff;

  if (!mine) {
    return (
      <>
        <PageHeader title="My Leave" subtitle="Your leave balances, applications and their decisions" />
        <LeaveTabs current="mine" approver={approver} awaiting={viewer.awaiting} />
        <Panel>
          <EmptyState
            icon={<IdCard strokeWidth={1.75} />}
            title="No staff record is linked to your login"
            message={
              me.role === "admin"
                ? "Leave is applied for against a staff record. Link your login to your record on Staff to apply for your own leave."
                : "Leave is applied for against a staff record. Ask the administrator to link your login to your staff record on Staff."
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

  const [balances, requests, types, route] = await Promise.all([
    balancesOf(mine.id, year),
    leaveList({ staffId: mine.id }),
    leaveTypes({ activeOnly: true }),
    routeForManager(mine.reportsTo),
  ]);
  const pending = requests.filter((r) => r.status === "pending").length;

  return (
    <>
      <PageHeader
        title="My Leave"
        subtitle={`${mine.name} · ${mine.designation}, ${mine.department}`}
      />
      <LeaveTabs current="mine" approver={approver} awaiting={viewer.awaiting} />

      {mine.status !== "active" && (
        <Notice tone="info" title="Your staff record is marked as left" className="mb-[20px]">
          Your leave history is kept. No new leave is applied for.
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title={`Balances, ${year}`}>
            <BalanceTiles lines={balances} year={year} />
          </Panel>

          <Panel
            title={`My Requests (${requests.length})`}
            note={pending > 0 ? `${pending} awaiting approval` : undefined}
            className="mt-stack"
            bodyClassName={requests.length ? "p-0" : undefined}
          >
            {requests.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<CalendarOff strokeWidth={1.75} />}
                title="No leave applied for yet"
                message="Apply with the form. Each request is listed here with its decision."
              />
            ) : (
              <LeaveTable rows={requests} label="My leave requests" />
            )}
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {mine.status === "active" ? (
            <Panel title="Apply for Leave">
              <ApplyForm types={types} values={sp} />
              <p className="mt-[12px] text-caption text-ink-3">{routeSentence(route).replace("decides it", "decides your leave")}</p>
            </Panel>
          ) : (
            <Panel title="Read only">
              <p className="text-body-sm text-ink-3">A staff member who has left keeps their leave history. Nothing more is applied for.</p>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
