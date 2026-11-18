import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, Check, CornerUpLeft, ListOrdered, Package, X } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { BackLink } from "@/components/back-link";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { decideRequest, withdrawRequest } from "@/app/actions/requests";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { fmtDateTime } from "@/lib/utils";
import { TRANSFER_STATUS_LABEL, type AssetTransferStatus } from "@/lib/assets";
import {
  activeDepartments,
  actedOn,
  chainPeople,
  requestById,
  requestSteps,
  requestViewer,
  transferableAssets,
} from "@/lib/request-data";
import {
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
  REQUEST_TEXT_MAX,
  REQUEST_TYPE_LABEL,
  approvalEffect,
  fmtAmount,
  mayDecide,
  mayResubmit,
  mayView,
  nextStop,
  withdrawRefusal,
} from "@/lib/requests";
import { RequestForm, StepList, waitingFor } from "../_components/request-ui";

export const dynamic = "force-dynamic";

const NOTE = "mt-[12px] text-caption text-ink-3";

/**
 * One approval request (hospital feedback step 5e): what is asked, who
 * raised it, where it is now, its steps (every action with who, when, the
 * comment and where it went next), and the forms this login may use:
 * approve, return for changes or reject (the manager it waits for, or the
 * administrator at any step); edit and resubmit (the raiser, once returned);
 * withdraw (the raiser, while returned or before the first approval). Opens
 * only for the raiser, the manager it waits for, anyone who acted on it, the
 * administrator and a login granted Requests. Anyone else is told it is not
 * found, so the address reveals nothing about other people's requests.
 */
export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const [r, viewer, acted] = await Promise.all([requestById(n), requestViewer(me), actedOn(n, me.id)]);
  if (!r) notFound();
  if (!mayView(me, viewer.allRequests, r, acted)) notFound();

  const own = r.raisedBy === me.id;
  // A manager who can no longer act (left since it reached them) leaves it to the administrator.
  const decides = mayDecide(me, r) && (me.role === "admin" || r.currentCanAct !== false);
  const resubmits = mayResubmit(me, r);
  const withdrawBlock = own ? withdrawRefusal(r) : "not yours";
  const [steps, people, seesAssets] = await Promise.all([requestSteps(r.id), decides ? chainPeople() : Promise.resolve(null), hasModule(me, "assets")]);
  const [assets, departments] =
    resubmits && r.type === "asset_transfer" ? await Promise.all([transferableAssets(), activeDepartments()]) : [[], []];
  const lastReturn = r.status === "returned" ? [...steps].reverse().find((s) => s.action === "returned") : undefined;

  // What approving would do, for the decision panel.
  let effect = "";
  if (decides) {
    const asAdmin = me.role === "admin";
    const manager = r.currentStaffId !== null ? people?.get(r.currentStaffId) : undefined;
    const next = !asAdmin && manager && people ? nextStop(people, manager.reportsTo, r.raisedBy) : null;
    effect = approvalEffect({ admin: asAdmin, limit: r.currentApprovalLimit, amount: r.amount, next });
  }

  const backHref = own ? "/requests" : viewer.allRequests ? "/staff-requests" : "/requests/approvals";
  const backLabel = own ? "Back to My Requests" : viewer.allRequests ? "Back to All Requests" : "Back to Awaiting My Approval";

  const facts: [string, ReactNode][] = [
    ["Type", REQUEST_TYPE_LABEL[r.type]],
    ["Raised by", `${r.raiserName} (${r.employeeNo}), ${r.designation}, ${r.department}`],
  ];
  if (r.type === "asset_transfer") {
    facts.push(
      ["Asset", `${r.assetTag ?? "?"} ${r.assetName ?? ""}`.trim()],
      ["From", r.fromDepartment ?? "Unknown"],
      ["To", r.toDepartment ?? "Unknown"],
      ["Reason", <span key="reason" className="whitespace-pre-line">{r.details}</span>]
    );
  } else {
    facts.push(
      ["Details", <span key="details" className="whitespace-pre-line">{r.details}</span>],
      [r.type === "purchase" ? "Estimated amount" : "Amount", fmtAmount(r.amount)]
    );
  }
  facts.push(["Raised", fmtDateTime(r.raisedAt)]);
  if (r.submittedAt.getTime() !== r.raisedAt.getTime()) facts.push(["Resubmitted", fmtDateTime(r.submittedAt)]);
  const waiting = waitingFor(r);
  if (waiting) facts.push(["Now", `${waiting}${r.status === "pending" && r.level > 0 ? ` (${r.level} ${r.level === 1 ? "approval" : "approvals"} so far)` : ""}`]);
  if (r.closedAt) {
    facts.push([
      REQUEST_STATUS_LABEL[r.status],
      <>
        {fmtDateTime(r.closedAt)}
        {r.closedByName ? ` by ${r.closedByName}` : ""}
        {r.closingComment && <span className="block text-body-sm text-ink-2">“{r.closingComment}”</span>}
      </>,
    ]);
  }

  return (
    <>
      <PageHeader
        title={r.title}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              Request {r.id} · {REQUEST_TYPE_LABEL[r.type]}
              {r.amount !== null ? ` · ${fmtAmount(r.amount)}` : ""}
            </span>
            <Badge tone={REQUEST_STATUS_TONE[r.status]} dot>
              {REQUEST_STATUS_LABEL[r.status]}
            </Badge>
          </span>
        }
        actions={<BackLink href={backHref}>{backLabel}</BackLink>}
      />

      {lastReturn && (
        <Notice tone="warn" icon={CornerUpLeft} title="Returned for changes" className="mb-[20px]">
          {lastReturn.actorStaffName ?? lastReturn.actorName ?? "The approver"}: “{lastReturn.comment}”
          {own ? " Edit the request and resubmit it, or withdraw it." : " The raiser edits and resubmits it."}
        </Notice>
      )}
      {r.status === "pending" && r.currentApproverId !== null && r.currentCanAct === false && (
        <Notice tone="info" title="The manager it waits for can no longer decide" className="mb-[20px]">
          {r.currentName ?? "The manager"} has left, or their login was unlinked or disabled, since it reached them. The administrator decides it.
        </Notice>
      )}
      {r.assetTransferId !== null && (
        <Notice tone="ok" icon={Package} title="Asset transfer opened" className="mb-[20px]">
          The final approval opened the transfer in Assets, already approved
          {r.transferStatus ? ` (now ${TRANSFER_STATUS_LABEL[r.transferStatus as AssetTransferStatus].toLowerCase()})` : ""}. {r.toDepartment} records the
          asset as received when it arrives.
          {seesAssets && r.assetId !== null && (
            <>
              {" "}
              <Link href={`/assets/${r.assetId}`} className="font-medium text-accent hover:underline">
                Open the asset
              </Link>
            </>
          )}
        </Notice>
      )}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title="Request">
            <dl className="grid gap-x-[16px] gap-y-[10px] sm:grid-cols-[150px_1fr]">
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
                <ListOrdered size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
                Steps
              </h2>
            }
            className="mt-stack"
            bodyClassName="p-0"
          >
            <StepList steps={steps} />
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {r.status === "pending" && (
            <Panel title="Decision">
              {decides ? (
                <form action={decideRequest}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="requestId" value={r.id} />
                  <FieldGrid>
                    <Field label="Comment" span={12} hint="Required to return or reject: the raiser sees why.">
                      <Textarea name="comment" maxLength={REQUEST_TEXT_MAX} rows={3} />
                    </Field>
                  </FieldGrid>
                  <p className={NOTE}>
                    {effect}
                    {r.type === "asset_transfer"
                      ? " A final approval opens the asset transfer in Assets, already approved, ready to be received."
                      : ""}
                  </p>
                  <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                    <SubmitButton name="decision" value="reject" variant="danger-outline">
                      <X size={15} strokeWidth={2} aria-hidden />
                      Reject
                    </SubmitButton>
                    <SubmitButton name="decision" value="return" variant="secondary">
                      <CornerUpLeft size={15} strokeWidth={2} aria-hidden />
                      Return for Changes
                    </SubmitButton>
                    <SubmitButton name="decision" value="approve">
                      <Check size={15} strokeWidth={2} aria-hidden />
                      Approve
                    </SubmitButton>
                  </div>
                </form>
              ) : (
                <p className="text-body-sm text-ink-3">
                  {own ? "You raised this request, so others decide it. " : ""}
                  {waiting}. The administrator may also decide it at any step.
                </p>
              )}
            </Panel>
          )}

          {resubmits && (
            <Panel title="Edit and Resubmit">
              <RequestForm
                type={r.type}
                requestId={r.id}
                values={{
                  title: r.title,
                  details: r.details,
                  amount: r.amount !== null ? String(r.amount) : "",
                  assetId: r.assetId !== null ? String(r.assetId) : undefined,
                  toDepartmentId: r.toDepartmentId !== null ? String(r.toDepartmentId) : undefined,
                }}
                assets={assets}
                departments={departments}
              />
              <p className={NOTE}>Resubmitting starts the approvals again at your first manager.</p>
            </Panel>
          )}

          {own && withdrawBlock === null ? (
            <Panel title="Withdraw">
              <form action={withdrawRequest}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="requestId" value={r.id} />
                <FieldGrid>
                  <Field label="Reason" span={12} hint="Optional.">
                    <Textarea name="reason" maxLength={REQUEST_TEXT_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                <p className={NOTE}>A withdrawn request is closed: nobody decides it, and it cannot be sent again. Raise a new one if needed.</p>
                <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
                  <ConfirmSubmit
                    variant="danger-outline"
                    prompt={`Withdraw “${r.title}”? This cannot be undone.`}
                    confirmLabel="Withdraw"
                    backLabel="Keep It"
                  >
                    <Ban size={15} strokeWidth={2} aria-hidden />
                    Withdraw Request
                  </ConfirmSubmit>
                </div>
              </form>
            </Panel>
          ) : (
            own &&
            r.status === "pending" && (
              <Panel title="Withdraw">
                <p className="text-body-sm text-ink-3">{withdrawBlock}</p>
              </Panel>
            )
          )}
        </div>
      </div>
    </>
  );
}
