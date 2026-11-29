import Link from "next/link";
import { PackagePlus, Repeat, Send } from "lucide-react";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { raiseDepartmentRequest, resubmitDepartmentRequest } from "@/app/actions/department-requests";
import { fmtDateTime } from "@/lib/utils";
import { ASSET_CONDITION_LABEL, type AssetCondition } from "@/lib/assets";
import {
  DEPT_ACTION_LABEL,
  DEPT_ACTION_TONE,
  DEPT_COMMENT_MAX,
  DEPT_KIND_LABEL,
  DEPT_KIND_SHORT,
  DEPT_ROLE_LABEL,
  DEPT_STATUS_LABEL,
  DEPT_STATUS_TONE,
  ITEM_MAX,
  JUSTIFICATION_MAX,
  URGENCY_LABEL,
  URGENCY_TONE,
  fmtRupees,
  waitingWords,
  type DeptRequestKind,
} from "@/lib/department-requests";
import type { DeptAssetChoice, DeptRequestRow, DeptStepRow } from "@/lib/department-request-data";

/**
 * The pieces the department request screens share (owner decisions, 29 Nov
 * 2026): a list of requests, a request's steps, the raise and edit form and
 * its kind switch. Presentation only; each page reads its rows and decides
 * what the login may see before passing them in.
 */

const S = STACK_652;
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/** Where a request waits now, in a few words. */
export function waitingFor(r: Pick<DeptRequestRow, "status" | "currentApprover" | "currentName" | "currentDesignation">): string | null {
  return waitingWords(r, r.currentName ? `${r.currentName}${r.currentDesignation ? `, ${r.currentDesignation}` : ""}` : null);
}

/** "Replacement · RFH-EQ-0004 · 2 × ₹68,000". */
function requestLine(r: DeptRequestRow): string {
  const parts = [DEPT_KIND_SHORT[r.kind]];
  if (r.kind === "replacement" && r.assetTag) parts.push(r.assetTag);
  parts.push(`${r.quantity} for ${fmtRupees(r.estimatedAmount)}`);
  return parts.join(" · ");
}

/** A list of requests. `showDepartment` adds the department and who raised it. */
export function DeptRequestTable({ rows, showDepartment = false, label }: { rows: DeptRequestRow[]; showDepartment?: boolean; label: string }) {
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <TR role="row">
            {showDepartment && <TH role="columnheader">Department</TH>}
            <TH role="columnheader">Request</TH>
            <TH role="columnheader">Raised</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
          </TR>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((r) => {
            const waiting = waitingFor(r);
            return (
              <TR key={r.id} role="row" className={S.row} data-dept-request={r.id}>
                {showDepartment && (
                  <td role="cell" className={stackCell(S, { full: true })}>
                    <span className="block font-medium text-ink">{r.department}</span>
                    <span className="block text-caption text-ink-3">{r.raiserName ?? r.raiserLoginName ?? "Unknown"}</span>
                  </td>
                )}
                <td role="cell" data-label={showDepartment ? "Request" : undefined} className={stackCell(S, showDepartment ? { label: true } : { full: true })}>
                  <span className="block break-words font-medium text-ink">{r.itemName}</span>
                  <span className="block text-caption text-ink-3">{requestLine(r)}</span>
                  {r.urgency === "urgent" && (
                    <span className="mt-[4px] block">
                      <Badge tone={URGENCY_TONE.urgent}>{URGENCY_LABEL.urgent}</Badge>
                    </span>
                  )}
                </td>
                <td role="cell" data-label="Raised" className={stackCell(S, { label: true }, "text-ink-2")}>
                  {fmtDateTime(r.raisedAt)}
                  {r.submittedAt && r.submittedAt.getTime() !== r.raisedAt.getTime() && <span className="block text-caption text-ink-3">resubmitted</span>}
                </td>
                <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                  <Badge tone={DEPT_STATUS_TONE[r.status]} dot>
                    {DEPT_STATUS_LABEL[r.status]}
                  </Badge>
                  {waiting && <span className="mt-[4px] block text-caption text-ink-3">{waiting}</span>}
                  {(r.status === "approved" || r.status === "rejected") && r.lastByName && (
                    <span className="mt-[4px] block text-caption text-ink-3">by {r.lastByName}</span>
                  )}
                </td>
                <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                  <Link href={`/dept-requests/${r.id}`} aria-label={`Open request ${r.id}: ${r.itemName}`} className={ROW_ACTION}>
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
function actorLabel(s: DeptStepRow): string {
  const name = s.byStaffName ?? s.byName ?? "Unknown";
  if (s.role === "admin") return `${name} (administrator)`;
  if (s.role === "maintenance") return `${name} (maintenance team)`;
  return s.byDesignation ? `${name} (${s.byDesignation})` : name;
}

/** A request's steps, oldest first, as a timeline: each action, by whom, in what capacity, when, with the comment. */
export function DeptStepList({ steps }: { steps: DeptStepRow[] }) {
  if (steps.length === 0) return <p className="px-gutter py-[14px] text-body-sm text-ink-3">No steps are recorded for this request.</p>;
  return (
    <ol className="divide-y divide-line" aria-label="Steps">
      {steps.map((s, i) => (
        <li key={s.id} className="flex gap-[12px] px-gutter-sm py-[12px] sm:px-gutter" data-dept-step={s.action}>
          <span aria-hidden className="mt-[2px] w-[22px] shrink-0 text-right text-caption text-ink-3 tnum">
            {i + 1}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
              <Badge tone={DEPT_ACTION_TONE[s.action]} dot>
                {DEPT_ACTION_LABEL[s.action]}
              </Badge>
              <span className="text-body-sm font-medium text-ink">{actorLabel(s)}</span>
            </div>
            <p className="mt-[2px] text-caption text-ink-3">
              {fmtDateTime(s.at)} · as {DEPT_ROLE_LABEL[s.role]}
            </p>
            {s.comment && <p className="mt-[6px] whitespace-pre-line break-words text-body-sm text-ink-2">“{s.comment}”</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const KIND_ICON = { replacement: Repeat, new_item: PackagePlus } as const;

/** The raise form's kind switch: plain links, so each form is drawn on the server. */
export function KindSwitch({ current, departmentId }: { current: DeptRequestKind; departmentId: number }) {
  return (
    <SegmentedNav
      label="What the request is for"
      fill
      items={(["replacement", "new_item"] as const).map((k) => ({
        href: `/dept-requests?department=${departmentId}&kind=${k}`,
        label: DEPT_KIND_LABEL[k],
        icon: KIND_ICON[k],
        current: current === k,
      }))}
    />
  );
}

/** The department switch for a login heading more than one department. */
export function DepartmentSwitch({ departments, current, kind }: { departments: { departmentId: number; departmentName: string }[]; current: number; kind: DeptRequestKind }) {
  return (
    <SegmentedNav
      label="Department"
      items={departments.map((d) => ({
        href: `/dept-requests?department=${d.departmentId}&kind=${kind}`,
        label: d.departmentName,
        current: current === d.departmentId,
      }))}
    />
  );
}

/**
 * Raise a request of one kind for one department, or (with `requestId`)
 * edit a returned one and resubmit it. `values` fills the fields: a refused
 * raise's choices, or the returned request as it stands. A replacement picks
 * one of the department's assets that is not disposed; one that already has
 * an open replacement request is shown but cannot be chosen (except the
 * request's own asset, when editing).
 */
export function DeptRequestForm({
  kind,
  departmentId,
  values,
  assets,
  requestId,
}: {
  kind: DeptRequestKind;
  departmentId: number;
  values: { assetId?: string; itemName?: string; quantity?: string; amount?: string; justification?: string; urgency?: string };
  assets: DeptAssetChoice[];
  requestId?: number;
}) {
  const editing = requestId !== undefined;
  const choosable = assets.filter((a) => !a.openRequest || String(a.id) === values.assetId);
  return (
    <form action={editing ? resubmitDepartmentRequest : raiseDepartmentRequest}>
      <NoImplicitSubmit />
      <SubmissionToken />
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="departmentId" value={departmentId} />
      {editing && <input type="hidden" name="requestId" value={requestId} />}
      <FieldGrid>
        {kind === "replacement" && (
          <Field label="Asset to Replace" required span={12} hint="The department's assets that are not disposed of. The maintenance team checks first whether it can be repaired.">
            <Select name="assetId" required defaultValue={values.assetId ?? ""}>
              <option value="" disabled>
                Choose an asset…
              </option>
              {assets.map((a) => {
                const blocked = a.openRequest && String(a.id) !== values.assetId;
                return (
                  <option key={a.id} value={a.id} disabled={blocked}>
                    {a.assetTag} {a.name} ({ASSET_CONDITION_LABEL[a.condition as AssetCondition] ?? a.condition}){blocked ? ", already requested" : ""}
                  </option>
                );
              })}
            </Select>
          </Field>
        )}
        <Field label={kind === "replacement" ? "Replacement Item" : "Item"} required span={12} hint={kind === "replacement" ? "What should replace it, for example the model." : undefined}>
          <Input name="itemName" required minLength={2} maxLength={ITEM_MAX} defaultValue={values.itemName ?? ""} />
        </Field>
        <Field label="Quantity" required span={4}>
          <Input name="quantity" required inputMode="numeric" pattern="[0-9,]*" defaultValue={values.quantity ?? "1"} />
        </Field>
        <Field label="Estimated Amount (₹)" required span={4} hint="Whole rupees, the total.">
          <Input name="amount" required inputMode="numeric" pattern="[0-9,₹ ]*" defaultValue={values.amount ?? ""} />
        </Field>
        <Field label="Urgency" required span={4}>
          <Select name="urgency" required defaultValue={values.urgency ?? "routine"}>
            <option value="routine">{URGENCY_LABEL.routine}</option>
            <option value="urgent">{URGENCY_LABEL.urgent}</option>
          </Select>
        </Field>
        <Field label="Justification" required span={12} hint="Why it is needed, in 10 to 1000 characters.">
          <Textarea name="justification" required minLength={10} maxLength={JUSTIFICATION_MAX} rows={4} defaultValue={values.justification ?? ""} />
        </Field>
        {editing && (
          <Field label="Note to the Approvers" span={12} hint="Optional: what you changed.">
            <Textarea name="note" maxLength={DEPT_COMMENT_MAX} rows={2} />
          </Field>
        )}
      </FieldGrid>
      {kind === "replacement" && choosable.length === 0 && (
        <p className="mt-[12px] text-caption text-critical">No asset of this department can be named now: each is disposed of or already has an open replacement request.</p>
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
