import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, Check, CornerUpLeft, ListOrdered, Repeat, Wrench, X } from "lucide-react";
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
import { checkDepartmentRequest, decideDepartmentRequest, withdrawDepartmentRequest } from "@/app/actions/department-requests";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { fmtDateTime } from "@/lib/utils";
import { ASSET_CONDITION_LABEL, type AssetCondition } from "@/lib/assets";
import { chainPeople } from "@/lib/request-data";
import { approvalEffect, nextStop } from "@/lib/requests";
import { actedOnDept, deptRequestById, deptRequestSteps, deptRequestViewer, replaceableAssets } from "@/lib/department-request-data";
import {
  DEPT_COMMENT_MAX,
  DEPT_KIND_LABEL,
  DEPT_STATUS_LABEL,
  DEPT_STATUS_TONE,
  URGENCY_LABEL,
  URGENCY_TONE,
  actedSince,
  fmtRupees,
  mayCheck,
  mayDecideDept,
  mayResubmitDept,
  mayViewDept,
  withdrawDeptRefusal,
} from "@/lib/department-requests";
import { DeptRequestForm, DeptStepList, waitingFor } from "../_components/dept-request-ui";

export const dynamic = "force-dynamic";

const NOTE = "mt-[12px] text-caption text-ink-3";
const ACTIONS = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";

/**
 * One department request (owner decisions, 29 Nov 2026): what is asked, by
 * whom and for which department, where it stands, its steps (every action
 * with who, in what capacity, when and the comment), and the forms this
 * login may use:
 *  - the maintenance check (the maintenance team and the administrator,
 *    while a replacement waits for it): confirm the replacement, or say the
 *    asset can be repaired;
 *  - approve, return for changes or reject (the approver it waits on, or the
 *    administrator at any step while it is pending);
 *  - edit and resubmit (the raiser, once returned);
 *  - withdraw (the raiser, while returned or before anyone has acted).
 * Opens only for the raiser, the department's Head and Deputy, the login it
 * waits on, the maintenance team while it waits on them, anyone who acted on
 * it, the administrator and a login granted Department Requests. Anyone else
 * is told it is not found, so the address reveals nothing.
 */
export default async function DeptRequestPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const [r, viewer, acted] = await Promise.all([deptRequestById(n), deptRequestViewer(me), actedOnDept(n, me.id)]);
  if (!r) notFound();
  const headsDepartment = viewer.hod.some((d) => d.departmentId === r.departmentId);
  if (!mayViewDept(me, { allRequests: viewer.allRequests, maintenanceTeam: viewer.maintenanceTeam, headsDepartment, acted }, r)) notFound();

  const asAdmin = me.role === "admin";
  const own = r.raisedBy === me.id;
  const checks = mayCheck(me, viewer.maintenanceTeam, r);
  // An approver who can no longer act (left since it reached them) leaves it to the administrator.
  const decides = mayDecideDept(me, r) && (asAdmin || r.currentCanAct !== false);
  const resubmits = mayResubmitDept(me, r);
  const [steps, people, seesAssets, assets] = await Promise.all([
    deptRequestSteps(r.id),
    decides && !asAdmin ? chainPeople() : Promise.resolve(null),
    r.assetId !== null ? hasModule(me, "assets") : Promise.resolve(false),
    resubmits && r.kind === "replacement" ? replaceableAssets([r.departmentId]) : Promise.resolve([]),
  ]);
  const withdrawBlock = own ? withdrawDeptRefusal(r, actedSince(steps)) : "not yours";
  const lastReturn = r.status === "returned" ? [...steps].reverse().find((s) => s.action === "returned") : undefined;
  const repairable = r.status === "rejected" && r.lastAction === "repairable";

  // What approving would do, for the decision panel.
  let effect = "";
  if (decides) {
    const mine = people ? [...people.values()].find((p) => p.userId === me.id) : undefined;
    const next = !asAdmin && mine && people ? nextStop(people, mine.reportsTo, r.raisedBy) : null;
    effect = approvalEffect({ admin: asAdmin, limit: asAdmin ? null : (mine?.approvalLimit ?? null), amount: r.estimatedAmount, next });
  }

  const backHref = viewer.allRequests && !own && !headsDepartment ? "/all-department-requests" : r.status === "maintenance_check" && checks ? "/maintenance/replacement-checks" : "/dept-requests";
  const backLabel =
    backHref === "/all-department-requests" ? "Back to All Department Requests" : backHref === "/dept-requests" ? "Back to Department Requests" : "Back to Replacement Checks";

  const facts: [string, ReactNode][] = [
    ["For", DEPT_KIND_LABEL[r.kind]],
    ["Department", r.department],
    ["Raised by", `${r.raiserName ?? r.raiserLoginName ?? "Unknown"}${r.raiserDesignation ? `, ${r.raiserDesignation}` : ""}`],
  ];
  if (r.kind === "replacement") {
    facts.push([
      "Asset",
      <span key="asset">
        {`${r.assetTag ?? "?"} ${r.assetName ?? ""}`.trim()}
        {r.assetCondition && <span className="text-ink-3"> ({ASSET_CONDITION_LABEL[r.assetCondition as AssetCondition] ?? r.assetCondition})</span>}
        {seesAssets && r.assetId !== null && (
          <>
            {" "}
            <Link href={`/assets/${r.assetId}`} className="font-medium text-accent hover:underline">
              Open the asset
            </Link>
          </>
        )}
      </span>,
    ]);
  }
  facts.push(
    [r.kind === "replacement" ? "Replacement item" : "Item", r.itemName],
    ["Quantity", String(r.quantity)],
    ["Estimated amount", fmtRupees(r.estimatedAmount)],
    [
      "Urgency",
      <Badge key="urgency" tone={URGENCY_TONE[r.urgency]}>
        {URGENCY_LABEL[r.urgency]}
      </Badge>,
    ],
    ["Justification", <span key="justification" className="whitespace-pre-line">{r.justification}</span>],
    ["Raised", fmtDateTime(r.raisedAt)]
  );
  if (r.submittedAt && r.submittedAt.getTime() !== r.raisedAt.getTime()) facts.push(["Resubmitted", fmtDateTime(r.submittedAt)]);
  const waiting = waitingFor(r);
  if (waiting) facts.push(["Now", waiting]);
  if (r.decidedAt) {
    facts.push([
      DEPT_STATUS_LABEL[r.status],
      <>
        {fmtDateTime(r.decidedAt)}
        {r.lastByName ? ` by ${r.lastByName}` : ""}
        {r.lastComment && <span className="block text-body-sm text-ink-2">“{r.lastComment}”</span>}
      </>,
    ]);
  }

  return (
    <>
      <PageHeader
        title={r.itemName}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              Request {r.id} · {r.department} · {fmtRupees(r.estimatedAmount)}
            </span>
            <span data-dept-status={r.status}>
              <Badge tone={DEPT_STATUS_TONE[r.status]} dot>
                {DEPT_STATUS_LABEL[r.status]}
              </Badge>
            </span>
          </span>
        }
        actions={<BackLink href={backHref}>{backLabel}</BackLink>}
      />

      {lastReturn && (
        <Notice tone="warn" icon={CornerUpLeft} title="Returned for changes" className="mb-[20px]">
          {lastReturn.byStaffName ?? lastReturn.byName ?? "The approver"}: “{lastReturn.comment}”
          {own ? " Edit the request and resubmit it, or withdraw it." : " The raiser edits and resubmits it."}
        </Notice>
      )}
      {repairable && (
        <Notice tone="info" icon={Wrench} title="Found repairable" className="mb-[20px]">
          The maintenance team found the asset can be repaired, so the request is closed. A repair ticket is open for it in Maintenance.
        </Notice>
      )}
      {r.status === "pending" && r.currentApprover !== null && r.currentCanAct === false && (
        <Notice tone="info" title="The approver it waits on can no longer decide" className="mb-[20px]">
          {r.currentName ?? "The approver"} has left, or their login was disabled, since it reached them. The administrator decides it.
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
            <DeptStepList steps={steps} />
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {r.status === "maintenance_check" && (
            <Panel title="Maintenance Check">
              {checks ? (
                <form action={checkDepartmentRequest}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="requestId" value={r.id} />
                  <FieldGrid>
                    <Field label="Comment" span={12} hint="Required when it can be repaired: what is wrong and what the repair needs. It becomes the repair ticket's problem.">
                      <Textarea name="comment" maxLength={DEPT_COMMENT_MAX} rows={3} />
                    </Field>
                  </FieldGrid>
                  <p className={NOTE}>
                    Confirm the replacement when the asset cannot be repaired: the request goes on to the approvers. If it can be repaired, the request
                    closes, a repair ticket is opened unless one is open already, and the asset is marked Needs repair.
                  </p>
                  <div className={ACTIONS}>
                    <SubmitButton name="outcome" value="repairable" variant="secondary">
                      <Wrench size={15} strokeWidth={2} aria-hidden />
                      Can Be Repaired
                    </SubmitButton>
                    <SubmitButton name="outcome" value="replace_confirmed">
                      <Repeat size={15} strokeWidth={2} aria-hidden />
                      Confirm Replacement
                    </SubmitButton>
                  </div>
                </form>
              ) : (
                <p className="text-body-sm text-ink-3">
                  {own && viewer.maintenanceTeam ? "You raised this request, so someone else on the maintenance team checks it. " : ""}
                  The maintenance team checks first whether the asset can be repaired. Then it goes to the approvers.
                </p>
              )}
            </Panel>
          )}

          {r.status === "pending" && (
            <Panel title="Decision">
              {decides ? (
                <form action={decideDepartmentRequest}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="requestId" value={r.id} />
                  <FieldGrid>
                    <Field label="Comment" span={12} hint="Required to return or reject: the raiser sees why.">
                      <Textarea name="comment" maxLength={DEPT_COMMENT_MAX} rows={3} />
                    </Field>
                  </FieldGrid>
                  <p className={NOTE}>{effect}</p>
                  <div className={ACTIONS}>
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
              <DeptRequestForm
                kind={r.kind}
                departmentId={r.departmentId}
                requestId={r.id}
                values={{
                  assetId: r.assetId !== null ? String(r.assetId) : undefined,
                  itemName: r.itemName,
                  quantity: String(r.quantity),
                  amount: String(r.estimatedAmount),
                  justification: r.justification,
                  urgency: r.urgency,
                }}
                assets={assets}
              />
              <p className={NOTE}>
                Resubmitting starts again from the beginning{r.kind === "replacement" ? ": the maintenance team checks it first, then the approvers." : ": your first approver."}
              </p>
            </Panel>
          )}

          {own && withdrawBlock === null ? (
            <Panel title="Withdraw">
              <form action={withdrawDepartmentRequest}>
                <NoImplicitSubmit />
                <SubmissionToken />
                <input type="hidden" name="requestId" value={r.id} />
                <FieldGrid>
                  <Field label="Reason" span={12} hint="Optional.">
                    <Textarea name="reason" maxLength={DEPT_COMMENT_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                <p className={NOTE}>A withdrawn request is closed: nobody acts on it, and it cannot be sent again. Raise a new one if needed.</p>
                <div className={ACTIONS}>
                  <ConfirmSubmit variant="danger-outline" prompt={`Withdraw the request for “${r.itemName}”? This cannot be undone.`} confirmLabel="Withdraw" backLabel="Keep It">
                    <Ban size={15} strokeWidth={2} aria-hidden />
                    Withdraw Request
                  </ConfirmSubmit>
                </div>
              </form>
            </Panel>
          ) : (
            own &&
            (r.status === "pending" || r.status === "maintenance_check") && (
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
