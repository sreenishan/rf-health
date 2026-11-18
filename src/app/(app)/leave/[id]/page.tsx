import { notFound } from "next/navigation";
import { Ban, CalendarDays, Check, History, X } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { cancelLeave, decideLeave } from "@/app/actions/leave";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtDateTime } from "@/lib/utils";
import { leaveAudit, leaveById, leaveViewer } from "@/lib/leave-data";
import {
  LEAVE_STATUS_LABEL,
  LEAVE_STATUS_TONE,
  LEAVE_TEXT_MAX,
  cancelRefusal,
  daysInText,
  fmtDays,
  fmtLeaveDates,
  mayCancel,
  mayDecide,
  routeLabel,
} from "@/lib/leave";

export const dynamic = "force-dynamic";

const NOTE = "mt-[12px] text-caption text-ink-3";

/**
 * One leave request (hospital feedback step 5d): its dates, type, days and
 * reason; who applied and who decides; the decision or the cancellation;
 * the forms this login may use (approve or reject; cancel); and its history.
 * Opens only for the staff member, whoever applied on their behalf, the
 * login that decides it as their reporting manager, the administrator and a
 * Leave-granted login. Anyone else is told it is not found, so the address
 * reveals nothing about other people's leave.
 */
export default async function LeaveRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const [r, viewer] = await Promise.all([leaveById(n), leaveViewer(me)]);
  if (!r) notFound();
  const own = r.staffUserId === me.id;
  const decidesAsManager = r.route.kind === "manager" && r.route.userId === me.id;
  const managesThem = viewer.staff !== undefined && r.managerStaffId === viewer.staff.id;
  if (!own && r.appliedBy !== me.id && !decidesAsManager && !managesThem && !viewer.allLeave) notFound();

  const today = isoDate(new Date());
  const history = await leaveAudit(r.id);
  const decides = r.status === "pending" && mayDecide(me, viewer.allLeave, { staffUserId: r.staffUserId }, r.route);
  const cancelBlock = cancelRefusal(r, today);
  const cancels = !cancelBlock && mayCancel(me, viewer.allLeave, { staffUserId: r.staffUserId });
  const backHref = own ? "/leave" : viewer.allLeave ? "/staff-leave" : "/leave/approvals";
  const backLabel = own ? "Back to My Leave" : viewer.allLeave ? "Back to Staff Leave" : "Back to Awaiting My Approval";

  const facts: [string, ReactNode][] = [
    ["Staff member", `${r.staffName} (${r.employeeNo}), ${r.department}`],
    ["Leave type", r.tracksBalance ? r.typeName : `${r.typeName} (unpaid, no balance)`],
    ["Dates", fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)],
    ["Days", `${fmtDays(r.days)} (calendar days, inclusive)`],
    ["Reason", r.reason],
    [
      "Applied",
      `${fmtDateTime(r.appliedAt)}${r.appliedByName ? ` by ${r.appliedByName}` : ""}${r.appliedBy !== r.staffUserId ? " on their behalf" : ""}`,
    ],
  ];
  if (r.status === "pending") facts.push(["Decides", routeLabel(r.route)]);
  if (r.decidedAt) {
    facts.push([
      r.status === "rejected" ? "Rejected" : "Approved",
      <>
        {fmtDateTime(r.decidedAt)}
        {r.decidedByName ? ` by ${r.decidedByName}` : ""}
        {r.decisionComment && <span className="block text-body-sm text-ink-2">“{r.decisionComment}”</span>}
      </>,
    ]);
  }
  if (r.cancelledAt) {
    facts.push([
      "Cancelled",
      <>
        {fmtDateTime(r.cancelledAt)}
        {r.cancelledByName ? ` by ${r.cancelledByName}` : ""}
        {r.cancelReason && <span className="block text-body-sm text-ink-2">“{r.cancelReason}”</span>}
      </>,
    ]);
  }

  return (
    <>
      <PageHeader
        title={`${r.typeName}: ${r.staffName}`}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>{fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)}</span>
            <Badge tone={LEAVE_STATUS_TONE[r.status]} dot>
              {LEAVE_STATUS_LABEL[r.status]}
            </Badge>
            {r.retrospective && <Badge tone="info">Retrospective</Badge>}
          </span>
        }
        actions={<BackLink href={backHref}>{backLabel}</BackLink>}
      />

      {r.retrospective && (
        <Notice tone="info" title="Retrospective" className="mb-[20px]">
          This leave began before the day it was applied for.
        </Notice>
      )}
      {r.calendarEventId !== null && (
        <Notice tone="info" icon={CalendarDays} title="On the Calendar" className="mb-[20px]">
          {r.status === "approved"
            ? "This doctor's leave is a Leave event on their Calendar, so the OPD screens show them on leave. Cancelling the leave cancels the event."
            : "The Calendar's Leave event was cancelled with the leave."}
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title="Request">
            <dl className="grid gap-x-[16px] gap-y-[10px] sm:grid-cols-[140px_1fr]">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-label text-ink-3">{k}</dt>
                  <dd className="min-w-0 break-words text-body text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel
            title={
              <h2 className="flex items-center gap-[8px] text-card-title font-semibold text-ink">
                <History size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
                History
              </h2>
            }
            className="mt-stack"
            bodyClassName="p-0"
          >
            <AuditTrail entries={history} empty="Nothing has been recorded for this request yet." />
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {r.status === "pending" && (
            <Panel title="Decision" className="mb-stack">
              {decides ? (
                <form action={decideLeave}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="requestId" value={r.id} />
                  <FieldGrid>
                    <Field label="Comment" span={12} hint="Required to reject: the staff member sees why.">
                      <Textarea name="comment" maxLength={LEAVE_TEXT_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  <p className={NOTE}>
                    {r.tracksBalance
                      ? `Approving takes ${daysInText(r.days)} off ${r.staffName}'s ${r.typeName} balance for ${r.fromDate.slice(0, 4)}.`
                      : `${r.typeName} has no balance: approving deducts nothing.`}
                    {r.staffRole === "doctor" ? " It also puts the leave on the doctor's Calendar." : ""}
                  </p>
                  <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                    <SubmitButton name="decision" value="reject" variant="danger-outline">
                      <X size={15} strokeWidth={2} aria-hidden />
                      Reject
                    </SubmitButton>
                    <SubmitButton name="decision" value="approve">
                      <Check size={15} strokeWidth={2} aria-hidden />
                      Approve
                    </SubmitButton>
                  </div>
                </form>
              ) : (
                <p className="text-body-sm text-ink-3">
                  Waiting for a decision. {own ? "You cannot decide your own leave. " : ""}
                  Decides: {routeLabel(r.route)}
                  {r.route.kind === "manager" ? ", or the administrator" : ""}.
                </p>
              )}
            </Panel>
          )}

          {cancels ? (
            <Panel title="Cancel Leave">
              <form action={cancelLeave}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="requestId" value={r.id} />
                <FieldGrid>
                  <Field label="Reason" required span={12}>
                    <Textarea name="reason" required maxLength={LEAVE_TEXT_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                <p className={NOTE}>
                  {r.status === "approved"
                    ? `Approved leave is cancelled only before its first day.${r.tracksBalance ? ` Its ${daysInText(r.days)} ${r.days > 1 ? "go" : "goes"} back to the balance.` : ""}${r.calendarEventId !== null ? " The Calendar's Leave event is cancelled too." : ""}`
                    : "The request is withdrawn. Nothing was deducted, so the balance does not change."}
                </p>
                <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                  <ConfirmSubmit
                    variant="danger-outline"
                    prompt={`Cancel this ${r.typeName.toLowerCase()}, ${fmtLeaveDates(r.fromDate, r.toDate, r.halfDay)}? This cannot be undone.`}
                    confirmLabel="Cancel Leave"
                    backLabel="Keep It"
                  >
                    <Ban size={15} strokeWidth={2} aria-hidden />
                    Cancel Leave
                  </ConfirmSubmit>
                </div>
              </form>
            </Panel>
          ) : (
            (r.status === "approved" || r.status === "pending") && (
              <Panel title="Cancel Leave">
                <p className="text-body-sm text-ink-3">
                  {cancelBlock ?? "Only the staff member, the administrator or a login with Leave approvals cancels this leave."}
                </p>
              </Panel>
            )
          )}
        </div>
      </div>
    </>
  );
}
