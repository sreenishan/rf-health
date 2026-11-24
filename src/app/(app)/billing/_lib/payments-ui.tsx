import Link from "next/link";
import { Ban, BadgePercent, Check, Printer, Undo2, X } from "lucide-react";
import {
  applyApprovedDiscount,
  applyDiscount,
  cancelReceipt,
  decideDiscountRequest,
  refundCredit,
  takeReceipt,
  withdrawDiscountRequest,
} from "@/app/actions/payments";
import type { BillSummary } from "@/lib/billing";
import type { DiscountRow, ReceiptRow, RefundRow, RequestRow } from "@/lib/payments-data";
import {
  DISCOUNT_APPROVAL_AMOUNT,
  DISCOUNT_APPROVAL_PERCENT,
  DISCOUNT_REASONS,
  DISCOUNT_STATUS_LABEL,
  KIND_LABEL,
  MODE_LABEL,
  PAYMENT_MODES,
  TEXT_MAX,
  creditOf,
  discountOpen,
  receiptKindFor,
  refundOpen,
} from "@/lib/payments";
import { canAct } from "@/lib/action-roles";
import { canAccess } from "@/lib/access";
import { inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { LedgerRow } from "@/components/ui/ledger-row";
import { EmptyState, Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit-button";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_550, stackCell } from "@/components/ui/stacked-table";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";

/**
 * Billing payments (owner approval, 24 Nov 2026): the Payments panel and the
 * Discounts panel of a visit, drawn on the visit's billing page
 * (/billing/<id>) and on the payments page the front desk works from
 * (/billing/payments/<id>). Nothing here computes money: the balance and its
 * parts come from getBillSummary (@/lib/billing, `balanceOf` in
 * @/lib/payments), and every form only names the visit and what was typed;
 * the actions (src/app/actions/payments.ts) decide again under the visit's
 * row lock. A form is drawn only for a role whose action accepts it (canAct),
 * and only when the visit's state lets it act (receiptKindFor, discountOpen,
 * refundOpen), so nobody is offered what the server would refuse.
 *
 * Test hooks: `[data-payments-panel]`, `[data-balance]` (the balance's
 * figure, with `data-settlement` due, settled or credit),
 * `tr[data-receipt-row="<id>"]` with `data-receipt-no` and
 * `data-cancelled`, `tr[data-refund-row="<id>"]`, `[data-discounts-panel]`,
 * `[data-discount-row]`, `[data-discount-request="<id>"]` with
 * `data-status`.
 */

const S = STACK_550;
const cell = (className?: string, o: { label?: boolean; full?: boolean; end?: boolean } = {}) => stackCell(S, o, className);
const NUM = "tnum tabular-nums whitespace-nowrap @min-[550px]:text-right";
const FIT = "w-[1%] whitespace-nowrap";
/** A small form's row: its fields side by side where the panel has room, stacked on a phone. */
const FORM_ROW = "grid grid-cols-1 items-end gap-[10px] px-gutter py-[14px] @min-[560px]:grid-cols-2 @min-[860px]:grid-cols-[120px_150px_minmax(0,1fr)_minmax(0,1fr)_auto]";

/** The balance and how it is reached, as one settlement stack. */
export function BalanceLedger({ summary, className }: { summary: Pick<BillSummary, "patientTotal" | "discounts" | "advance" | "received" | "refunded" | "balance">; className?: string }) {
  const charges = summary.patientTotal + summary.discounts;
  const settlement = summary.balance > 0 ? "due" : summary.balance < 0 ? "credit" : "settled";
  return (
    <div data-payments-settlement className={className}>
      <LedgerRow label="Patient share" value={inr(charges)} />
      {summary.discounts > 0 && <LedgerRow variant="less" label="Less: discount" value={`− ${inr(summary.discounts)}`} />}
      {summary.advance > 0 && (
        <LedgerRow variant="less" label="Less: advance (recorded at admission, before receipts)" value={`− ${inr(summary.advance)}`} />
      )}
      {summary.received > 0 && <LedgerRow variant="less" label="Less: received" value={`− ${inr(summary.received)}`} />}
      {summary.refunded > 0 && <LedgerRow label="Add: refunded" value={`+ ${inr(summary.refunded)}`} />}
      <LedgerRow
        variant="total"
        label={settlement === "due" ? "Balance Due" : settlement === "credit" ? "Credit" : "Settled"}
        value={
          <span data-balance={Math.abs(summary.balance)} data-settlement={settlement}>
            {inr(Math.abs(summary.balance))}
          </span>
        }
        tone={settlement === "due" ? "warn" : settlement === "credit" ? "ok" : "default"}
      />
    </div>
  );
}

/** The mode select and its reference field, shared by the receipt and the refund forms. */
function ModeFields({ idPrefix }: { idPrefix: string }) {
  return (
    <>
      <div>
        <Label htmlFor={`${idPrefix}-mode`}>Mode</Label>
        <Select id={`${idPrefix}-mode`} name="mode" defaultValue="" required>
          <option value="" disabled>
            Choose…
          </option>
          {PAYMENT_MODES.map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </Select>
      </div>
      <div className="min-w-0">
        <Label htmlFor={`${idPrefix}-reference`}>Reference</Label>
        <Input
          id={`${idPrefix}-reference`}
          name="reference"
          autoComplete="off"
          maxLength={TEXT_MAX}
          placeholder="Card slip, UPI ID or UTR (not for cash)"
        />
      </div>
    </>
  );
}

/**
 * The Payments panel: the balance, the form to take a deposit or a payment,
 * every receipt (with Print, and Cancel for billing), every refund (with its
 * voucher) and, for billing once the bill is final, the refund form.
 */
export function PaymentsPanel({
  encounterId,
  status,
  closed,
  role,
  back,
  summary,
  receipts,
  refunds,
}: {
  encounterId: number;
  status: string;
  closed: boolean;
  role: string;
  /** The page the forms return to (/billing/<id> or /billing/payments/<id>). */
  back: string;
  summary: BillSummary;
  receipts: ReceiptRow[];
  refunds: RefundRow[];
}) {
  const kind = receiptKindFor(status, closed);
  const takes = canAct(role, "takeReceipt") && kind !== null && (kind === "deposit" || summary.balance > 0);
  const cancels = canAct(role, "cancelReceipt");
  const credit = creditOf(summary);
  const offersRefund = canAct(role, "refundCredit") && refundOpen(status, closed) && credit > 0;
  const printsReceipt = canAccess(role, "/print/receipt/0");
  const printsVoucher = canAccess(role, "/print/refund/0");
  const live = receipts.filter((r) => !r.cancelledAt).length;

  return (
    <Panel
      title="Payments"
      note={
        receipts.length
          ? `${live} receipt${live === 1 ? "" : "s"}${receipts.length > live ? `, ${receipts.length - live} cancelled` : ""}${refunds.length ? `, ${refunds.length} refund${refunds.length === 1 ? "" : "s"}` : ""}`
          : "nothing received yet"
      }
      bodyClassName="p-0"
    >
      <div data-payments-panel className="@container">
        <BalanceLedger summary={summary} className="border-b border-line px-gutter py-[12px]" />

        {takes && kind && (
          <form action={takeReceipt} data-take-receipt className={cn(FORM_ROW, "border-b border-line")}>
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="encounterId" value={encounterId} />
            <input type="hidden" name="kind" value={kind} />
            <input type="hidden" name="back" value={back} />
            <div>
              <Label htmlFor="receipt-amount">Amount ₹</Label>
              <Input
                id="receipt-amount"
                name="amount"
                type="number"
                min={1}
                max={kind === "payment" ? summary.balance : undefined}
                step={1}
                required
                className="tnum text-right"
              />
            </div>
            <ModeFields idPrefix="receipt" />
            <div className="min-w-0">
              <Label htmlFor="receipt-paid-by">Paid by (if not the patient)</Label>
              <Input id="receipt-paid-by" name="paidBy" autoComplete="off" maxLength={TEXT_MAX} />
            </div>
            <SubmitButton>{kind === "deposit" ? "Take Deposit" : "Take Payment"}</SubmitButton>
          </form>
        )}
        {canAct(role, "takeReceipt") && kind === null && (
          <p className="border-b border-line px-gutter py-[12px] text-label text-ink-3">
            This visit was closed without a consultation, so nothing is collected on it.
          </p>
        )}
        {canAct(role, "takeReceipt") && kind === "payment" && summary.balance <= 0 && (
          <p className="border-b border-line px-gutter py-[12px] text-label text-ink-3">
            Nothing is due on this bill, so no payment is taken.
          </p>
        )}
        {kind === "deposit" && canAct(role, "takeReceipt") && (
          <p className="border-b border-line bg-surface-3 px-gutter py-[10px] text-caption text-ink-3">
            Money taken before the final bill is a deposit; once the final bill is raised it is taken as a payment, up to the balance due.
          </p>
        )}

        {receipts.length === 0 ? (
          <EmptyState variant="line" title="No deposit or payment has been received on this visit." />
        ) : (
          <Table role="table" aria-label="Receipts" className={S.table}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader">Receipt</TH>
                <TH role="columnheader" className={FIT}>
                  Mode
                </TH>
                <TH role="columnheader" numeric className={FIT}>
                  Amount
                </TH>
                <TH role="columnheader" className={FIT} srLabel="Action" />
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {receipts.map((r) => (
                <TR key={r.id} role="row" className={S.row} data-receipt-row={r.id} data-receipt-no={r.receiptNo} data-cancelled={r.cancelledAt ? "" : undefined}>
                  <td role="cell" className={cell("text-ink", { full: true })}>
                    <span className="flex flex-wrap items-center gap-[6px]">
                      <span className={cn("font-mono text-label font-medium tnum", r.cancelledAt && "line-through")}>{r.receiptNo}</span>
                      <StatusPill tone="neutral">{KIND_LABEL[r.kind]}</StatusPill>
                      {r.cancelledAt && <StatusPill tone="critical">Cancelled</StatusPill>}
                    </span>
                    <span className="mt-[2px] block text-caption text-ink-3">
                      {fmtDateTime(r.receivedAt)} · {r.receivedByName ?? "unknown"}
                      {r.paidBy ? ` · paid by ${r.paidBy}` : ""}
                    </span>
                    {r.cancelledAt && (
                      <span className="mt-[2px] block text-caption text-critical">
                        Cancelled {fmtDateTime(r.cancelledAt)} by {r.cancelledByName ?? "unknown"}: {r.cancelReason}
                      </span>
                    )}
                  </td>
                  <td role="cell" data-label="Mode" className={cell("text-label text-ink-2", { label: true })}>
                    {MODE_LABEL[r.mode]}
                    {r.reference && <span className="block break-all text-caption text-ink-3">{r.reference}</span>}
                  </td>
                  <td role="cell" data-label="Amount" className={cell(cn(NUM, r.cancelledAt ? "text-ink-3 line-through" : "font-semibold"), { label: true })}>
                    {inr(r.amount)}
                  </td>
                  <td role="cell" className={cell("whitespace-nowrap", { end: true })}>
                    <span className="inline-flex flex-wrap items-start gap-[6px] @min-[550px]:justify-end">
                      {printsReceipt && (
                        <Link
                          href={`/print/receipt/${r.id}`}
                          aria-label={`Print receipt ${r.receiptNo}`}
                          className={buttonVariants({ variant: "secondary", size: "sm" })}
                        >
                          <Printer size={12} strokeWidth={2} aria-hidden className="text-ink-3" />
                          Print
                        </Link>
                      )}
                    </span>
                    {cancels && !r.cancelledAt && (
                      <details className="mt-[6px] whitespace-normal">
                        <summary className="inline-flex cursor-pointer list-none items-center gap-[4px] rounded-chip text-label font-medium text-critical hover:underline">
                          <Ban size={12} strokeWidth={2} aria-hidden />
                          Cancel
                        </summary>
                        <form action={cancelReceipt} data-cancel-receipt className="mt-[8px] grid gap-[8px] rounded-control border border-line bg-surface-3 p-[10px] text-left">
                          <NoImplicitSubmit />
                          <input type="hidden" name="encounterId" value={encounterId} />
                          <input type="hidden" name="receiptId" value={r.id} />
                          <input type="hidden" name="back" value={back} />
                          <div>
                            <Label htmlFor={`cancel-${r.id}-reason`}>Why is it cancelled?</Label>
                            <Input id={`cancel-${r.id}-reason`} name="reason" required maxLength={TEXT_MAX} autoComplete="off" className="h-[30px] text-label" />
                          </div>
                          <SubmitButton variant="danger" size="sm">
                            Cancel Receipt
                          </SubmitButton>
                        </form>
                      </details>
                    )}
                  </td>
                </TR>
              ))}
            </TBody>
          </Table>
        )}

        {refunds.length > 0 && (
          <Table role="table" aria-label="Refunds" className={cn(S.table, "border-t border-line")}>
            <THead role="rowgroup" className={S.head}>
              <tr role="row">
                <TH role="columnheader">Refund</TH>
                <TH role="columnheader" className={FIT}>
                  Mode
                </TH>
                <TH role="columnheader" numeric className={FIT}>
                  Amount
                </TH>
                <TH role="columnheader" className={FIT} srLabel="Action" />
              </tr>
            </THead>
            <TBody role="rowgroup" className={S.body}>
              {refunds.map((r) => (
                <TR key={r.id} role="row" className={S.row} data-refund-row={r.id} data-refund-no={r.refundNo}>
                  <td role="cell" className={cell("text-ink", { full: true })}>
                    <span className="flex flex-wrap items-center gap-[6px]">
                      <span className="font-mono text-label font-medium tnum">{r.refundNo}</span>
                      <StatusPill tone="info">Refund</StatusPill>
                    </span>
                    <span className="mt-[2px] block text-caption text-ink-3">
                      {fmtDateTime(r.refundedAt)} · {r.refundedByName ?? "unknown"} · {r.reason}
                    </span>
                  </td>
                  <td role="cell" data-label="Mode" className={cell("text-label text-ink-2", { label: true })}>
                    {MODE_LABEL[r.mode]}
                    {r.reference && <span className="block break-all text-caption text-ink-3">{r.reference}</span>}
                  </td>
                  <td role="cell" data-label="Amount" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                    {inr(r.amount)}
                  </td>
                  <td role="cell" className={cell("whitespace-nowrap", { end: true })}>
                    {printsVoucher && (
                      <Link
                        href={`/print/refund/${r.id}`}
                        aria-label={`Print refund voucher ${r.refundNo}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <Printer size={12} strokeWidth={2} aria-hidden className="text-ink-3" />
                        Voucher
                      </Link>
                    )}
                  </td>
                </TR>
              ))}
            </TBody>
          </Table>
        )}

        {offersRefund && (
          <div className="border-t border-line">
            <p className="px-gutter pt-[14px] text-label text-ink-2">
              <Undo2 size={13} strokeWidth={2} aria-hidden className="mr-[4px] inline text-ok" />
              The patient has {inr(credit)} in credit. A refund pays it back, never more than the credit, and prints a voucher.
            </p>
            <form action={refundCredit} data-refund-credit className={FORM_ROW}>
              <NoImplicitSubmit />
              <SubmissionToken />
              <input type="hidden" name="encounterId" value={encounterId} />
              <input type="hidden" name="back" value={back} />
              <div>
                <Label htmlFor="refund-amount">Amount ₹</Label>
                <Input id="refund-amount" name="amount" type="number" min={1} max={credit} step={1} defaultValue={credit} required className="tnum text-right" />
              </div>
              <ModeFields idPrefix="refund" />
              <div className="min-w-0">
                <Label htmlFor="refund-reason">Reason</Label>
                <Input id="refund-reason" name="reason" required autoComplete="off" maxLength={TEXT_MAX} placeholder="Why the money is paid back" />
              </div>
              <SubmitButton variant="secondary">Refund</SubmitButton>
            </form>
          </div>
        )}
      </div>
    </Panel>
  );
}

/**
 * The Discounts panel: the discounts on the bill, any request above the
 * approval limit (billing applies or withdraws it; the administrator
 * approves or rejects a pending one), and, for billing before the final
 * bill, the form to give one. Drawn when there is something to show or do.
 */
export function DiscountsPanel({
  encounterId,
  status,
  closed,
  role,
  back,
  summary,
  discounts,
  requests,
}: {
  encounterId: number;
  status: string;
  closed: boolean;
  role: string;
  back: string;
  summary: BillSummary;
  discounts: DiscountRow[];
  requests: RequestRow[];
}) {
  const open = discountOpen(status, closed);
  const openRequest = requests.find((r) => r.status === "pending" || r.status === "approved");
  const gives = canAct(role, "applyDiscount") && open && !openRequest && summary.patientTotal > 0;
  const decides = canAct(role, "decideDiscountRequest");
  const charges = summary.patientTotal + summary.discounts;
  if (!gives && discounts.length === 0 && requests.length === 0) return null;
  // What may still be given at once: the visit's discounts in all stay within
  // both limits (discountNeedsApproval in @/lib/payments counts them together).
  const atOnce = Math.max(0, Math.min(DISCOUNT_APPROVAL_AMOUNT, Math.floor((charges * DISCOUNT_APPROVAL_PERCENT) / 100)) - summary.discounts);

  return (
    <Panel
      title="Discounts"
      note="on the patient's share only, before the final bill"
      actions={summary.discounts > 0 ? <StatusPill tone="info">{`− ${inr(summary.discounts)}`}</StatusPill> : null}
      bodyClassName="p-0"
    >
      <div data-discounts-panel className="@container">
        {discounts.length > 0 && (
          <ul className="divide-y divide-line border-b border-line">
            {discounts.map((d) => (
              <li key={d.id} data-discount-row={d.id} className="flex flex-wrap items-start justify-between gap-x-[16px] gap-y-[4px] px-gutter py-[10px]">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-[6px] text-body-sm text-ink">
                    <BadgePercent size={13} strokeWidth={2} aria-hidden className="text-info" />
                    {d.reason}
                    {d.percent ? ` (${d.percent}%)` : ""}
                    {d.reversed && <StatusPill tone="neutral">Reversed</StatusPill>}
                  </span>
                  <span className="mt-[2px] block text-caption text-ink-3">
                    {fmtDateTime(d.givenAt)} · {d.givenByName ?? "unknown"}
                    {d.approvedByName ? ` · approved by ${d.approvedByName}` : ""}
                    {d.note ? ` · ${d.note}` : ""}
                  </span>
                </span>
                <span className={cn("tnum font-semibold", d.reversed ? "text-ink-3 line-through" : "text-ink")}>− {inr(d.amount)}</span>
              </li>
            ))}
          </ul>
        )}

        {requests.map((q) => (
          <div
            key={q.id}
            data-discount-request={q.id}
            data-status={q.status}
            className={cn(
              "border-b border-line px-gutter py-[12px]",
              (q.status === "pending" || q.status === "approved") && "bg-warn-soft/40"
            )}
          >
            <div className="flex flex-wrap items-start justify-between gap-x-[16px] gap-y-[4px]">
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-[6px] text-body-sm text-ink">
                  Discount of {inr(q.amount)}
                  {q.percent ? ` (${q.percent}%)` : ""} · {q.reason}
                  <StatusPill tone={q.status === "pending" ? "warn" : q.status === "approved" ? "info" : q.status === "applied" ? "ok" : "neutral"}>
                    {DISCOUNT_STATUS_LABEL[q.status]}
                  </StatusPill>
                </span>
                <span className="mt-[2px] block text-caption text-ink-3">
                  Asked {fmtDateTime(q.requestedAt)} by {q.requestedByName ?? "unknown"}
                  {q.note ? ` · ${q.note}` : ""}
                  {q.decidedAt && q.status !== "pending"
                    ? ` · ${q.status === "withdrawn" && !q.decisionNote ? "taken out of the queue" : "decided"} ${fmtDateTime(q.decidedAt)} by ${q.decidedByName ?? "unknown"}`
                    : ""}
                  {q.decisionNote ? `: ${q.decisionNote}` : ""}
                </span>
              </span>
            </div>
            {q.status === "pending" && !decides && (
              <p className="mt-[6px] text-caption text-ink-3">
                Above the approval limit, so it waits for the administrator. Nothing is on the bill until it is approved and applied.
              </p>
            )}
            <div className="mt-[8px] flex flex-wrap items-start gap-[8px]">
              {q.status === "approved" && canAct(role, "applyApprovedDiscount") && open && (
                <form action={applyApprovedDiscount}>
                  <input type="hidden" name="encounterId" value={encounterId} />
                  <input type="hidden" name="requestId" value={q.id} />
                  <input type="hidden" name="back" value={back} />
                  <SubmitButton size="sm">Apply Approved Discount</SubmitButton>
                </form>
              )}
              {(q.status === "pending" || q.status === "approved") && canAct(role, "withdrawDiscountRequest") && (
                <form action={withdrawDiscountRequest}>
                  <input type="hidden" name="encounterId" value={encounterId} />
                  <input type="hidden" name="requestId" value={q.id} />
                  <input type="hidden" name="back" value={back} />
                  <SubmitButton variant="secondary" size="sm">
                    Withdraw Request
                  </SubmitButton>
                </form>
              )}
              {q.status === "pending" && decides && <DecideDiscount request={q} back={back} canApprove={open} />}
            </div>
          </div>
        ))}

        {gives && (
          <form action={applyDiscount} data-give-discount className="grid grid-cols-1 items-end gap-[10px] px-gutter py-[14px] @min-[560px]:grid-cols-2 @min-[860px]:grid-cols-[110px_90px_160px_minmax(0,1fr)_auto]">
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="encounterId" value={encounterId} />
            <input type="hidden" name="back" value={back} />
            <div>
              <Label htmlFor="discount-amount">Amount ₹</Label>
              <Input id="discount-amount" name="amount" type="number" min={1} max={summary.patientTotal} step={1} className="tnum text-right" />
            </div>
            <div>
              <Label htmlFor="discount-percent">or %</Label>
              <Input id="discount-percent" name="percent" type="number" min={1} max={100} step={1} className="tnum text-right" />
            </div>
            <div>
              <Label htmlFor="discount-reason">Reason</Label>
              <Select id="discount-reason" name="reason" defaultValue="" required>
                <option value="" disabled>
                  Choose…
                </option>
                {DISCOUNT_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-0">
              <Label htmlFor="discount-note">Note (optional)</Label>
              <Input id="discount-note" name="note" autoComplete="off" maxLength={TEXT_MAX} />
            </div>
            <SubmitButton variant="secondary">Give Discount</SubmitButton>
            <p className="text-caption text-ink-3 @min-[560px]:col-span-2 @min-[860px]:col-span-5">
              A percentage is of the patient share of the charges ({inr(charges)}). The visit&rsquo;s discounts in all are applied at
              once up to {inr(DISCOUNT_APPROVAL_AMOUNT)} and {DISCOUNT_APPROVAL_PERCENT}% of the patient share ({inr(atOnce)} more
              here); above that, the discount goes to the administrator for approval first.
            </p>
          </form>
        )}
        {canAct(role, "applyDiscount") && !open && discounts.length === 0 && requests.length === 0 && (
          <p className="px-gutter py-[12px] text-label text-ink-3">A discount is given before the final bill.</p>
        )}
      </div>
    </Panel>
  );
}

/** The administrator's decision on a pending discount: approve (billing then applies it) or reject with a reason. */
export function DecideDiscount({ request, back, canApprove }: { request: RequestRow; back: string; canApprove: boolean }) {
  return (
    <>
      {canApprove && (
        <form action={decideDiscountRequest}>
          <input type="hidden" name="requestId" value={request.id} />
          <input type="hidden" name="decision" value="approve" />
          <input type="hidden" name="back" value={back} />
          <SubmitButton size="sm">
            <Check size={13} strokeWidth={2} aria-hidden />
            Approve Discount
          </SubmitButton>
        </form>
      )}
      <details>
        <summary className={cn(buttonVariants({ variant: "danger-outline", size: "sm" }), "cursor-pointer list-none")}>
          <X size={13} strokeWidth={2} aria-hidden />
          Reject
        </summary>
        <form action={decideDiscountRequest} data-reject-discount className="mt-[8px] grid gap-[8px] rounded-control border border-line bg-surface-3 p-[10px]">
          <NoImplicitSubmit />
          <input type="hidden" name="requestId" value={request.id} />
          <input type="hidden" name="decision" value="reject" />
          <input type="hidden" name="back" value={back} />
          <div>
            <Label htmlFor={`reject-${request.id}-note`}>Why is it rejected?</Label>
            <Input id={`reject-${request.id}-note`} name="decisionNote" required maxLength={TEXT_MAX} autoComplete="off" className="h-[30px] text-label" />
          </div>
          <SubmitButton variant="danger" size="sm">
            Reject Discount
          </SubmitButton>
        </form>
      </details>
    </>
  );
}
