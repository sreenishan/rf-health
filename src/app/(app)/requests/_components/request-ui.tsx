import Link from "next/link";
import { ArrowUp, Inbox, Package, Send, ShoppingCart, FileText } from "lucide-react";
import { TabNav } from "@/components/ui/tab-nav";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { raiseRequest, resubmitRequest } from "@/app/actions/requests";
import { fmtDateTime } from "@/lib/utils";
import {
  REQUEST_STATUS_LABEL,
  REQUEST_STATUS_TONE,
  REQUEST_TEXT_MAX,
  REQUEST_TYPE_LABEL,
  STEP_ACTION_LABEL,
  STEP_ACTION_TONE,
  TITLE_MAX,
  fmtAmount,
  type LineStep,
  type RequestType,
} from "@/lib/requests";
import type { RequestRow, StepRow } from "@/lib/request-data";

/**
 * The pieces the request screens share (hospital feedback step 5e): the
 * views of My Requests, a list of requests, a request's steps, the raise and
 * edit form and a staff member's approval line. Presentation only; each page
 * reads its rows and decides what the login may see before passing them in.
 */

const S = STACK_652;
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/** My Requests' views: own requests, and those waiting for this login's decision (managers and the administrator). */
export function RequestTabs({ current, approver, awaiting }: { current: "mine" | "approvals"; approver: boolean; awaiting: number }) {
  return (
    <TabNav
      label="Request views"
      pendingIndicator
      items={[
        { href: "/requests", label: "My Requests", icon: Send, current: current === "mine" },
        ...(approver || awaiting > 0
          ? [
              {
                href: "/requests/approvals",
                label: "Awaiting My Approval",
                icon: Inbox,
                current: current === "approvals",
                count: awaiting > 0 ? awaiting : null,
              },
            ]
          : []),
      ]}
    />
  );
}

/** Who a pending request waits for, in a few words. */
export function waitingFor(r: Pick<RequestRow, "status" | "currentApproverId" | "currentName" | "currentDesignation">): string | null {
  if (r.status === "returned") return "With the raiser, for changes";
  if (r.status !== "pending") return null;
  if (r.currentApproverId === null) return "With the administrator";
  return `With ${r.currentName ?? "a manager"}${r.currentDesignation ? `, ${r.currentDesignation}` : ""}`;
}

/** "Purchase · ₹12,500", "Asset transfer · Nursing to OT". */
function typeLine(r: Pick<RequestRow, "type" | "amount" | "fromDepartment" | "toDepartment">): string {
  if (r.type === "asset_transfer") return `${REQUEST_TYPE_LABEL[r.type]} · ${r.fromDepartment ?? "?"} to ${r.toDepartment ?? "?"}`;
  return `${REQUEST_TYPE_LABEL[r.type]}${r.amount !== null ? ` · ${fmtAmount(r.amount)}` : ""}`;
}

/** A list of requests. `showRaiser` adds who raised it (approvers' and All Requests' lists). */
export function RequestTable({ rows, showRaiser = false, label }: { rows: RequestRow[]; showRaiser?: boolean; label: string }) {
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <TR role="row">
            {showRaiser && <TH role="columnheader">Raised By</TH>}
            <TH role="columnheader">Request</TH>
            <TH role="columnheader">Submitted</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
          </TR>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((r) => {
            const waiting = waitingFor(r);
            return (
              <TR key={r.id} role="row" className={S.row}>
                {showRaiser && (
                  <td role="cell" className={stackCell(S, { full: true })}>
                    <span className="block font-medium text-ink">{r.raiserName}</span>
                    <span className="block text-caption text-ink-3">
                      {r.designation} · {r.department}
                    </span>
                  </td>
                )}
                <td role="cell" data-label={showRaiser ? "Request" : undefined} className={stackCell(S, showRaiser ? { label: true } : { full: true })}>
                  <span className="block break-words font-medium text-ink">{r.title}</span>
                  <span className="block text-caption text-ink-3">{typeLine(r)}</span>
                </td>
                <td role="cell" data-label="Submitted" className={stackCell(S, { label: true }, "text-ink-2")}>
                  {fmtDateTime(r.submittedAt)}
                  {r.submittedAt.getTime() !== r.raisedAt.getTime() && <span className="block text-caption text-ink-3">resubmitted</span>}
                </td>
                <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                  <Badge tone={REQUEST_STATUS_TONE[r.status]} dot>
                    {REQUEST_STATUS_LABEL[r.status]}
                  </Badge>
                  {waiting && <span className="mt-[4px] block text-caption text-ink-3">{waiting}</span>}
                  {r.status === "pending" && r.level > 0 && (
                    <span className="block text-caption text-ink-3">
                      {r.level} {r.level === 1 ? "approval" : "approvals"} so far
                    </span>
                  )}
                  {(r.status === "approved" || r.status === "rejected") && r.closedByName && (
                    <span className="mt-[4px] block text-caption text-ink-3">by {r.closedByName}</span>
                  )}
                </td>
                <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                  <Link href={`/requests/${r.id}`} aria-label={`Open request ${r.id}: ${r.title}`} className={ROW_ACTION}>
                    Open
                  </Link>
                </td>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}

/** Who acted, as the history names them. */
function actorLabel(s: StepRow): string {
  if (s.actedAs === "admin") return `${s.actorName ?? "The administrator"} (administrator)`;
  const name = s.actorStaffName ?? s.actorName ?? "Unknown";
  return s.actorDesignation ? `${name} (${s.actorDesignation})` : name;
}

/** A request's steps, oldest first, as a timeline: each action, by whom, when, the comment and where it went. */
export function StepList({ steps }: { steps: StepRow[] }) {
  if (steps.length === 0) return <p className="px-gutter py-[14px] text-body-sm text-ink-3">No steps are recorded for this request.</p>;
  return (
    <ol className="divide-y divide-line" aria-label="Steps">
      {steps.map((s, i) => (
        <li key={s.id} className="flex gap-[12px] px-gutter-sm py-[12px] sm:px-gutter">
          <span aria-hidden className="mt-[2px] w-[22px] shrink-0 text-right text-caption text-ink-3 tnum">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
              <Badge tone={STEP_ACTION_TONE[s.action]} dot>
                {STEP_ACTION_LABEL[s.action]}
              </Badge>
              {s.final && <Badge tone="done">Final decision</Badge>}
              <span className="text-body-sm font-medium text-ink">{actorLabel(s)}</span>
            </div>
            <p className="mt-[2px] text-caption text-ink-3">{fmtDateTime(s.actedAt)}</p>
            {s.comment && <p className="mt-[6px] whitespace-pre-line break-words text-body-sm text-ink-2">“{s.comment}”</p>}
            {s.routedTo && (
              <p className="mt-[6px] flex items-start gap-[6px] text-caption text-ink-3">
                <ArrowUp size={13} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                <span>
                  Sent to{" "}
                  {s.routedTo === "admin" ? "the administrator" : `${s.nextName ?? "a manager"}${s.nextDesignation ? ` (${s.nextDesignation})` : ""}`}
                  {s.routingNote ? `. ${s.routingNote}` : ""}
                </span>
              </p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/** A staff member's approval line: who a request goes to, nearest first, with limits and who is skipped. */
export function ApprovalLine({ line }: { line: LineStep[] }) {
  return (
    <ol className="flex flex-col gap-[8px]" aria-label="Your approval line">
      {line.map((p, i) => (
        <li key={p.id} className="flex items-start gap-[10px]">
          <span aria-hidden className="mt-[1px] inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-surface-2 text-caption text-ink-3 tnum">
            {i + 1}
          </span>
          <span className="min-w-0">
            <span className={p.skipped ? "block text-body-sm text-ink-3 line-through decoration-ink-3/50" : "block text-body-sm font-medium text-ink"}>
              {p.name}
            </span>
            <span className="block text-caption text-ink-3">
              {p.designation}
              {p.skipped ? ` · skipped: ${p.skipped}` : p.approvalLimit !== null ? ` · approves up to ${fmtAmount(p.approvalLimit)}` : " · passes it up"}
            </span>
          </span>
        </li>
      ))}
      <li className="flex items-start gap-[10px]">
        <span aria-hidden className="mt-[1px] inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-caption text-accent tnum">
          {line.length + 1}
        </span>
        <span className="min-w-0">
          <span className="block text-body-sm font-medium text-ink">The administrator</span>
          <span className="block text-caption text-ink-3">Final for any amount, and for a request with none</span>
        </span>
      </li>
    </ol>
  );
}

const TYPE_ICON = { purchase: ShoppingCart, asset_transfer: Package, other: FileText } as const;

/** The raise form's type switch: plain links, so the form for each type is drawn on the server. */
export function TypeSwitch({ current }: { current: RequestType }) {
  return (
    <SegmentedNav
      label="Type of request"
      fill
      items={(["purchase", "asset_transfer", "other"] as const).map((t) => ({
        href: t === "purchase" ? "/requests" : `/requests?type=${t}`,
        label: REQUEST_TYPE_LABEL[t],
        icon: TYPE_ICON[t],
        current: current === t,
      }))}
    />
  );
}

export type AssetChoice = { id: number; assetTag: string; name: string; departmentId: number; department: string };

/**
 * Raise a request of one type, or (with `requestId`) edit a returned one and
 * resubmit it. `values` fills the fields: a refused raise's choices, or the
 * returned request as it stands.
 */
export function RequestForm({
  type,
  values,
  assets,
  departments,
  requestId,
}: {
  type: RequestType;
  values: { title?: string; details?: string; amount?: string; assetId?: string; toDepartmentId?: string };
  assets: AssetChoice[];
  departments: { id: number; name: string }[];
  requestId?: number;
}) {
  const editing = requestId !== undefined;
  const groups = [...new Set(assets.map((a) => a.department))];
  return (
    <form action={editing ? resubmitRequest : raiseRequest}>
      <NoImplicitSubmit />
      <SubmissionToken />
      <input type="hidden" name="type" value={type} />
      {editing && <input type="hidden" name="requestId" value={requestId} />}
      <FieldGrid>
        {type === "asset_transfer" ? (
          <>
            <Field label="Asset" required span={12} hint="Assets not disposed of and with no open transfer. It leaves the department it is in now.">
              <Select name="assetId" required defaultValue={values.assetId ?? ""}>
                <option value="" disabled>
                  Choose an asset…
                </option>
                {groups.map((g) => (
                  <optgroup key={g} label={g}>
                    {assets
                      .filter((a) => a.department === g)
                      .map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.assetTag} {a.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </Select>
            </Field>
            <Field label="To Department" required span={12}>
              <Select name="toDepartmentId" required defaultValue={values.toDepartmentId ?? ""}>
                <option value="" disabled>
                  Choose a department…
                </option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Reason" required span={12}>
              <Textarea name="details" required maxLength={REQUEST_TEXT_MAX} rows={3} defaultValue={values.details ?? ""} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Title" required span={12}>
              <Input name="title" required maxLength={TITLE_MAX} defaultValue={values.title ?? ""} />
            </Field>
            <Field label="Details" required span={12} hint={type === "purchase" ? "What is needed, how many, and why." : undefined}>
              <Textarea name="details" required maxLength={REQUEST_TEXT_MAX} rows={4} defaultValue={values.details ?? ""} />
            </Field>
            <Field
              label={type === "purchase" ? "Estimated Amount (₹)" : "Amount (₹)"}
              required={type === "purchase"}
              span={6}
              hint={type === "purchase" ? "Whole rupees, at least ₹1." : "Optional. Without an amount, only the administrator approves it finally."}
            >
              <Input name="amount" inputMode="numeric" pattern="[0-9,₹ ]*" required={type === "purchase"} defaultValue={values.amount ?? ""} />
            </Field>
          </>
        )}
        {editing && (
          <Field label="Note to the Approvers" span={12} hint="Optional: what you changed.">
            <Textarea name="note" maxLength={REQUEST_TEXT_MAX} rows={2} />
          </Field>
        )}
      </FieldGrid>
      {type === "asset_transfer" && assets.length === 0 && (
        <p className="mt-[12px] text-caption text-critical">No asset can be transferred now: each is disposed of or has an open transfer.</p>
      )}
      <div className="mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]">
        <SubmitButton>
          <Send size={15} strokeWidth={2} aria-hidden />
          {editing ? "Resubmit Request" : "Raise Request"}
        </SubmitButton>
      </div>
    </form>
  );
}
