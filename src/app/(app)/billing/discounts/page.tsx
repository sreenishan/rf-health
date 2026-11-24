import Link from "next/link";
import { BadgePercent } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { discountRequestLists, type RequestListRow } from "@/lib/payments-data";
import { DISCOUNT_APPROVAL_AMOUNT, DISCOUNT_APPROVAL_PERCENT, DISCOUNT_STATUS_LABEL, discountOpen } from "@/lib/payments";
import { isClosedVisit } from "@/lib/visit-closure";
import { inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { PatientCell } from "@/components/patient-cell";
import { DecideDiscount } from "../_lib/payments-ui";

export const dynamic = "force-dynamic";

const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) => stackCell(S, o, className);
const NUM = "tnum tabular-nums whitespace-nowrap @min-[660px]:text-right";
const ROOMY = "@min-[660px]:py-[10px]";

/**
 * Discount Approvals (billing payments, owner decisions 24 Nov 2026): a
 * discount above ₹5,000, or above 20% of the patient share, waits here for
 * the administrator, who approves it (billing then applies it on the visit)
 * or rejects it with a reason. The administrator never applies one. Billing
 * reads the list to follow its requests; the 30 most recent decisions are
 * kept below.
 */
export default async function DiscountApprovalsPage() {
  const me = await requirePageAccess();
  await ensureSeeded();
  const { pending, decided } = await discountRequestLists();
  const decides = canAct(me.role, "decideDiscountRequest");

  return (
    <>
      <PageHeader
        title="Discount Approvals"
        subtitle={`Discounts above ${inr(DISCOUNT_APPROVAL_AMOUNT)} or ${DISCOUNT_APPROVAL_PERCENT}% of the patient share wait for the administrator's approval; billing applies them once approved`}
      />

      <Panel
        title="Awaiting Approval"
        note="oldest first"
        actions={pending.length ? <Badge tone="warn">{pending.length}</Badge> : null}
        bodyClassName="p-0"
      >
        {pending.length === 0 ? (
          <EmptyState
            icon={<BadgePercent strokeWidth={1.75} />}
            title="No discount is awaiting approval"
            message="A discount above the approval limit appears here when billing gives it, and stays off the bill until it is approved and applied."
          />
        ) : (
          <RequestTable rows={pending} label="Discounts awaiting approval" decides={decides} />
        )}
      </Panel>

      {decided.length > 0 && (
        <Panel title="Recently Decided" note="the last 30" bodyClassName="p-0">
          <RequestTable rows={decided} label="Discounts recently decided" decides={false} />
        </Panel>
      )}
    </>
  );
}

function RequestTable({ rows, label, decides }: { rows: RequestListRow[]; label: string; decides: boolean }) {
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader" className="min-w-[140px]">
              Patient
            </TH>
            <TH role="columnheader" className="min-w-[160px]">
              Discount
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Patient Share
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Amount
            </TH>
            <TH role="columnheader" className="w-[1%]" srLabel="Action" />
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((r) => {
            const charges = r.totals.patientTotal + r.totals.discounts;
            return (
              <TR key={r.id} role="row" className={S.row} data-discount-request={r.id} data-status={r.status}>
                <td role="cell" className={cell(ROOMY, { full: true })}>
                  <PatientCell
                    name={r.patientName}
                    href={`/patients/${r.patientId}`}
                    uhid={r.uhid}
                    meta={<span>{r.department}</span>}
                    trailing={<Badge tone="neutral">{r.type.toUpperCase()}</Badge>}
                    wrapTrailing
                  />
                </td>
                <td role="cell" data-label="Discount" className={cell(cn(ROOMY, "text-label text-ink-2"), { label: true })}>
                  <span className="flex flex-wrap items-center gap-[6px]">
                    {r.reason}
                    <StatusPill tone={r.status === "pending" ? "warn" : r.status === "rejected" ? "critical" : r.status === "applied" ? "ok" : "neutral"}>
                      {DISCOUNT_STATUS_LABEL[r.status]}
                    </StatusPill>
                  </span>
                  <span className="mt-[2px] block text-caption text-ink-3">
                    Asked {fmtDateTime(r.requestedAt)} by {r.requestedByName ?? "unknown"}
                    {r.note ? ` · ${r.note}` : ""}
                  </span>
                  {r.decidedAt && (
                    <span className="mt-[2px] block text-caption text-ink-3">
                      {fmtDateTime(r.decidedAt)} by {r.decidedByName ?? "unknown"}
                      {r.decisionNote ? `: ${r.decisionNote}` : ""}
                    </span>
                  )}
                </td>
                <td role="cell" data-label="Patient Share" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                  {inr(charges)}
                </td>
                <td role="cell" data-label="Amount" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                  {inr(r.amount)}
                  {r.percent ? <span className="block text-caption font-normal text-ink-3">{r.percent}%</span> : null}
                </td>
                <td role="cell" className={cell("whitespace-nowrap", { end: true })}>
                  <span className="inline-flex flex-wrap items-start gap-[6px] @min-[660px]:justify-end">
                    {decides && r.status === "pending" && (
                      <DecideDiscount request={r} back="/billing/discounts" canApprove={discountOpen(r.visitStatus, isClosedVisit(r.visitStatus))} />
                    )}
                    <Link
                      href={`/billing/${r.encounterId}`}
                      aria-label={`Open the bill of ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      Open Bill
                    </Link>
                  </span>
                </td>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}
