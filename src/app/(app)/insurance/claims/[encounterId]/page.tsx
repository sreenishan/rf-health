import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, TriangleAlert } from "lucide-react";
import {
  billNo,
  getBillingContext,
  getBillSummary,
  groupLinesByCategory,
  reversalsByLine,
  STATUS_BILLED,
} from "@/lib/billing";
import { recordClaimOutcome, submitClaim } from "@/app/actions/insurance";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import { BillLineDescription } from "@/components/bill-line-description";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Textarea } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { LedgerRow } from "@/components/ui/ledger-row";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { HeldName, RefUnits } from "@/components/nowrap-units";
import { FIGURE_SIZE, StatValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_550, STACK_550_FOOT, stackCell } from "@/components/ui/stacked-table";
import { claimNo, getClaim, getPreauth, recovery } from "../../_lib/data";
import { OutstandingAfter } from "../../_lib/outstanding-after";
import { submitClaimPrompt } from "../../_lib/confirm-prompts";
import { ConfirmSubmit } from "@/components/confirm-submit";
import {
  ClaimBadge,
  Fact,
  FACT_ROW,
  FactGrid,
  FOOTER_NOTE,
  FORM_FOOTER,
  PreauthBadge,
  RecoveryBar,
} from "../../_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { aiOffered } from "@/lib/ai/server";
import { AiClaimChecker } from "@/components/ai-assist";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/** A category's heading row in the bill table (the billing screen's band: 34px on the raised neutral
 * ground, the category in ink-2, its line count as a caption): a micro-label, its line count, its subtotals. */
const GROUP_ROW = "border-t border-line-2 bg-surface-3 hover:bg-surface-3";
const GROUP_CELL = "@min-[550px]:h-[34px] text-micro font-semibold uppercase tracking-[0.06em] text-ink-2";
const GROUP_NOTE = "ml-[8px] text-caption font-normal normal-case tracking-normal text-ink-3";
/**
 * The Final Bill (at most about 560px with seven-figure amounts, its description wrapping on a 120px floor) is a
 * table from 550px of card: every desktop (the column beside the rail is about 583px at 1280 with a scrollbar, its
 * cells on 8px sides) and a tablet. Below it (a phone) each line is a small stacked record (STACK_550),
 * its description first, so the amount and its payer and patient shares never go behind a sideways scroll; a
 * category's band and the total are one line of captioned figures (STACK_550_FOOT).
 */
const S = STACK_550;
const FOOT = STACK_550_FOOT;
const cell = (className?: string, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[550px]:text-right";
/** A band's cell drawn at the band's height in the table. */
const BAND_FIGURE = "@min-[550px]:h-[34px]";
/** A rail panel's body: label/value rows edge to edge on the panel's gutters. */
const RAIL_BODY = "px-gutter py-[4px]";
/** A warning or an explanation under the rail's figures. */
const RAIL_NOTE = "mt-[12px] border-t pt-[10px] text-caption";

/**
 * §5.13 — one claim against one final bill.
 *
 * The claimed amount is never typed. It is the payer's share of the final bill,
 * summed from the `payer_share` the billing desk posted on each `bill_line`,
 * and the ledger on the left shows that sum line by line so the figure in the
 * rail can be traced to the bill it came from.
 *
 * Forward-only: submitted → queried → settled or rejected. Once a settlement is
 * recorded the form is gone and what is left is the recovery position.
 *
 * Presentation (Wave 6): no page breadcrumb (the header's breadcrumb is the
 * one; the way back to the worklist is the heading's action); string-titled panels with their basis beside the title; the captions
 * are the shared `Label htmlFor` (UI-34); the rail's figure, ledger and
 * label/value rows are the shared StatValue, LedgerRow and RailList.
 *
 * D-17 (owner decision A): the settlement's two amounts start empty, and a
 * live "Outstanding after this" line under them says what the claim will
 * still be owed once the settlement is recorded with the amounts as typed
 * (../../_lib/outstanding.ts reads them as the server will). It only shows.
 *
 * D-43 (owner decision A): Submit Claim, a one-way commit (a bill with a claim
 * filed against it can no longer be voided), asks once, inline, before it acts
 * (ConfirmSubmit): the first press shows the question with the claim number,
 * the payer, the amount and the bill; Confirm sends the same form as before.
 * Without script the button sends at once (a convenience, not a guard); the
 * server's own checks stand either way.
 */
export default async function ClaimRecordPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  const user = await requirePageAccess();
  const { encounterId: raw } = await params;
  const encounterId = parseId(raw);
  if (!encounterId) notFound();

  const ctx = await getBillingContext(encounterId);
  if (!ctx) notFound();

  const { encounter: enc, patient, consultant, payer, admission } = ctx;
  if (payer.type === "cash") notFound();

  const summary = await getBillSummary(encounterId);
  const groups = groupLinesByCategory(summary.lines);
  // The bill's line numbers, as the billing screen and the printed bill number
  // them, and its reversals (GAP-010), so a reversed line and its entry say so.
  const serial = new Map(groups.flatMap((g) => g.lines).map((l, i) => [l.id, i + 1]));
  const { reversed, reversing } = reversalsByLine(summary.reversals);
  const cl = await getClaim(encounterId);
  const pa = await getPreauth(encounterId);
  const rec = recovery(cl);

  /** What a claim would be raised for: the payer's share of the posted bill. */
  const claimable = summary.payerTotal;
  const isBilled = enc.status === STATUS_BILLED;
  // A bill number belongs to a final bill only (GAP-066): before billing, and
  // while a voided bill awaits its revision, there is none to show, and the
  // printed bill is the provisional one.
  const billNumber = isBilled ? await billNo(encounterId) : null;
  // The number a claim raised now gets (its year is the claim's own): shown
  // on the Raise Claim panel and named by Submit Claim's question.
  const nextClaimNo = claimNo(encounterId, new Date());
  const isClosed = !!cl && (cl.status === "settled" || cl.status === "rejected");
  const recovered = rec.claimed > 0 ? Math.round((rec.settled / rec.claimed) * 100) : 0;
  // AI claim pack check before submission: the rules' checklist and an AI review (read only).
  const aiClaim = !cl && (await aiOffered(user.role, "claim_check"));

  return (
    <>
      <PageHeader
        title="Claim"
        subtitle={
          <>
            {/* Short facts as units, a no-break space before each dot: a line never ends on "Dr." or "Bill" and
                never starts with a dot. */}
            {enc.type.toUpperCase()}
            {"\u00a0"}· {enc.department}
            {"\u00a0"}· <HeldName name={consultant.name} />
            {"\u00a0"}· {billNumber ? <span className="whitespace-nowrap">Bill {billNumber}</span> : "Not billed yet"}
            {cl && <>{"\u00a0"}· {cl.claimNo}</>}
          </>
        }
        actions={
          <>
            {/* Where the page breadcrumb used to be: the way back to the worklist. */}
            {canAccess(user.role, "/insurance/claims") && <BackLink href="/insurance/claims">Back to Claims</BackLink>}
            <Link
              href={`/print/bill/${encounterId}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              <FileText size={14} strokeWidth={2} aria-hidden />
              {billNumber ? "Open Final Bill" : "Open Provisional Bill"}
            </Link>
          </>
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-stack">
          {!cl ? (
            /* ── Raise the claim ────────────────────────────────────────── */
            <Panel title="Raise Claim" note={`against ${payer.name}`} bodyClassName="p-0">
              <FactGrid>
                {/* The number it gets if submitted now (its year is the claim's own). */}
                <Fact label="Claim No." value={nextClaimNo} />
                <Fact label="Bill" value={billNumber ?? "Not billed yet"} />
                <Fact label="Bill date" value={billNumber ? fmtDate(summary.billDate) : "–"} />
                <Fact label="Bill gross" value={inr(summary.gross)} />
              </FactGrid>

              <div className={FORM_FOOTER}>
                <p className={cn(FOOTER_NOTE, "min-w-0 max-w-[62ch] sm:flex-1")}>
                  The claimed amount is the payer&rsquo;s share of the final bill:{" "}
                  <span className="font-medium text-ink tnum">{inr(claimable)}</span> across{" "}
                  {summary.lines.length} posted line{summary.lines.length === 1 ? "" : "s"}, with{" "}
                  {inr(summary.patientTotal)} borne by the patient. It is read from the bill, not
                  entered here.
                </p>
                {isBilled && billNumber && claimable > 0 ? (
                  <form action={submitClaim} data-submit-claim-form className="min-w-0 sm:max-w-[440px]">
                    <SubmissionToken />
                    <input type="hidden" name="encounterId" value={encounterId} />
                    {/* D-43 A: the first press asks, inline, with the figures
                        beside it; Confirm sends this same form. */}
                    <ConfirmSubmit
                      prompt={submitClaimPrompt({
                        claimNo: nextClaimNo,
                        payer: payer.name,
                        amount: claimable,
                        billNo: billNumber,
                      })}
                    >
                      Submit Claim · {inr(claimable)}
                    </ConfirmSubmit>
                  </form>
                ) : (
                  <span className="shrink-0 text-label font-medium text-warn">
                    {claimable > 0 ? "Bill not finalised" : "Nothing payable by the payer"}
                  </span>
                )}
              </div>
            </Panel>
          ) : (
            /* ── The record, and the settlement if it is still open ──────── */
            <Panel title="Claim" actions={<ClaimBadge status={cl.status} />} bodyClassName="p-0">
              <FactGrid>
                <Fact label="Claim No." value={cl.claimNo} />
                <Fact label="Payer" value={payer.name} />
                <Fact label="Submitted on" value={fmtDateTime(cl.submittedAt)} />
                <Fact label="Claimed amount" value={inr(cl.claimedAmount)} />
              </FactGrid>

              {isClosed ? (
                <FactGrid className="border-t border-line bg-surface-3">
                  <Fact label="Settled" value={inr(rec.settled)} tone={rec.settled > 0 ? "ok" : "muted"} />
                  <Fact
                    label="Disallowed"
                    value={rec.disallowed > 0 ? inr(rec.disallowed) : "Nil"}
                    tone={rec.disallowed > 0 ? "critical" : "muted"}
                  />
                  <Fact
                    label="Still outstanding"
                    value={rec.outstanding > 0 ? inr(rec.outstanding) : "Nil"}
                    tone={rec.outstanding > 0 ? "warn" : "muted"}
                  />
                  <Fact label="Closed on" value={fmtDateTime(cl.settledAt)} />
                  <div className={FACT_ROW}>
                    <div className="microlabel">Payer remarks</div>
                    <p className="mt-[4px] text-body leading-relaxed text-ink-2">
                      {cl.remarks ?? "No remarks recorded."}
                    </p>
                  </div>
                </FactGrid>
              ) : (
                <form action={recordClaimOutcome} className="border-t border-line">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={encounterId} />

                  {/* Both amounts start empty (GAP-071, owner decision D-17 A):
                      a settlement is recorded once and is final, so it is never
                      one click on the full claim. Both are required for the one
                      outcome that uses them; a query or a rejection skips the
                      check and needs neither. */}
                  <div className="grid grid-cols-1 items-start gap-[16px] px-gutter-sm py-[16px] sm:px-gutter md:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
                    <div className="grid min-w-0 gap-[12px]">
                      <div className="grid min-w-0 grid-cols-2 gap-[12px]">
                        <div className="min-w-0">
                          <Label htmlFor="claim-settled">Settled amount ₹</Label>
                          <Input
                            id="claim-settled"
                            name="settledAmount"
                            type="number"
                            min={0}
                            max={cl.claimedAmount}
                            step={1}
                            required
                            className="tnum text-right"
                          />
                        </div>
                        <div className="min-w-0">
                          <Label htmlFor="claim-disallowed">Disallowed ₹</Label>
                          <Input
                            id="claim-disallowed"
                            name="disallowedAmount"
                            type="number"
                            min={0}
                            max={cl.claimedAmount}
                            step={1}
                            required
                            className="tnum text-right"
                          />
                        </div>
                      </div>
                      {/* D-17: what the claim will still be owed once this
                          settlement is recorded, live as the amounts are typed.
                          It shows only; nothing in it is sent. */}
                      <OutstandingAfter
                        claimed={cl.claimedAmount}
                        settledField="claim-settled"
                        disallowedField="claim-disallowed"
                      />
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor="claim-remarks">Payer remarks</Label>
                      <Textarea
                        id="claim-remarks"
                        name="remarks"
                        placeholder="The payer's reasons, as written on their letter"
                        className={`min-h-[60px] ${PROMPT_PLACEHOLDER}`}
                      />
                    </div>
                  </div>

                  <div className={FORM_FOOTER}>
                    <p className={cn(FOOTER_NOTE, "min-w-0 sm:flex-1")}>
                      A settlement needs both amounts (0 where nothing was disallowed). Anything
                      neither settled nor disallowed stays outstanding against the claim
                      of <span className="font-medium text-ink-2 tnum">{inr(cl.claimedAmount)}</span>.
                    </p>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <SubmitButton name="outcome" value="settled">
                        Record Settlement
                      </SubmitButton>
                      {cl.status === "submitted" && (
                        <SubmitButton name="outcome" value="queried" variant="secondary" formNoValidate>
                          Payer Raised Query
                        </SubmitButton>
                      )}
                      <SubmitButton name="outcome" value="rejected" variant="danger-outline" formNoValidate>
                        Record Rejection
                      </SubmitButton>
                    </div>
                  </div>
                </form>
              )}
            </Panel>
          )}

          {aiClaim && <AiClaimChecker encounterId={encounterId} />}

          {/* ── Where the claimed amount comes from ────────────────────────── */}
          <Panel
            title="Final Bill"
            note={`${summary.lines.length} line${summary.lines.length === 1 ? "" : "s"} in ${groups.length} categor${
              groups.length === 1 ? "y" : "ies"
            }; the payer column is the claim`}
            actions={
              <span className="text-label text-ink-3">
                Payer share{" "}
                <span className="ml-[2px] text-card-title font-semibold text-ink tnum">{inr(claimable)}</span>
              </span>
            }
            bodyClassName="p-0"
          >
            {summary.lines.length === 0 ? (
              <EmptyState
                variant="line"
                title="No charge has been posted on this encounter, so there is nothing to claim. Charges are posted and the bill finalised at the billing desk."
              />
            ) : (
              <div className="@container">
              <Table role="table" aria-label="Final bill" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <TR role="row">
                    <TH role="columnheader" className="w-[44px]">
                      #
                    </TH>
                    <TH role="columnheader" className="min-w-[120px]">
                      Description
                    </TH>
                    <TH role="columnheader" className="w-[120px]">
                      Category
                    </TH>
                    <TH role="columnheader" numeric className="w-[56px]">
                      Qty
                    </TH>
                    <TH role="columnheader" numeric className="w-[104px]">
                      Amount
                    </TH>
                    <TH role="columnheader" numeric className="w-[112px]">
                      Payer
                    </TH>
                    <TH role="columnheader" numeric className="w-[104px]">
                      Patient
                    </TH>
                  </TR>
                </THead>

                {groups.map((g) => (
                  <TBody key={g.category} role="rowgroup" className={S.body}>
                    <TR role="row" className={cn(FOOT.row, GROUP_ROW)}>
                      <td role="cell" colSpan={4} className={cn(FOOT.cell, FOOT.title, GROUP_CELL)}>
                        {g.category}
                        <span className={GROUP_NOTE}>
                          {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </td>
                      <td
                        role="cell"
                        data-label="Amount"
                        className={cn(FOOT.cell, FOOT.figure, BAND_FIGURE, "text-label font-semibold text-ink")}
                      >
                        {inr(g.amount)}
                      </td>
                      <td
                        role="cell"
                        data-label="Payer"
                        className={cn(FOOT.cell, FOOT.figure, BAND_FIGURE, "text-label font-semibold text-ink")}
                      >
                        {inr(g.payerShare)}
                      </td>
                      <td
                        role="cell"
                        data-label="Patient"
                        className={cn(FOOT.cell, FOOT.figure, BAND_FIGURE, "text-caption text-ink-3")}
                      >
                        {inr(g.patientShare)}
                      </td>
                    </TR>
                    {g.lines.map((l) => (
                      <TR key={l.id} data-line-id={l.id} role="row" className={S.row}>
                        <td role="cell" data-label="#" className={cell("text-caption tnum text-ink-3", { label: true })}>
                          {serial.get(l.id)}
                        </td>
                        {/* The description leads a stacked record (order applies to the grid only). */}
                        <td role="cell" className={cell("order-first text-ink", { full: true })}>
                          <BillLineDescription
                            line={l}
                            serial={serial}
                            reversedBy={reversed.get(l.id)}
                            reverses={reversing.get(l.id)}
                          />
                        </td>
                        <td role="cell" data-label="Category" className={cell("text-caption text-ink-3", { label: true })}>
                          {l.category}
                        </td>
                        <td role="cell" data-label="Qty" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                          {l.qty}
                        </td>
                        <td role="cell" data-label="Amount" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                          {inr(l.amount)}
                        </td>
                        <td role="cell" data-label="Payer" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                          {inr(l.payerShare)}
                        </td>
                        <td role="cell" data-label="Patient" className={cell(cn(NUM, "text-caption text-ink-3"), { label: true })}>
                          {inr(l.patientShare)}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                ))}

                <tfoot className={FOOT.foot}>
                  <TR role="row" className={cn(FOOT.row, "hover:bg-transparent")}>
                    <td role="cell" colSpan={4} className={cn(FOOT.cell, FOOT.title)}>
                      Bill total
                    </td>
                    <td role="cell" data-label="Amount" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                      {inr(summary.gross)}
                    </td>
                    <td
                      role="cell"
                      data-label="Payer"
                      className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold", FIGURE_SIZE.xs)}
                    >
                      {inr(summary.payerTotal)}
                    </td>
                    <td
                      role="cell"
                      data-label="Patient"
                      className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap text-label font-semibold text-ink-2")}
                    >
                      {inr(summary.patientTotal)}
                    </td>
                  </TR>
                </tfoot>
              </Table>
              </div>
            )}
          </Panel>
        </div>

        {/* ── The instrument ───────────────────────────────────────────────── */}
        <aside className="space-y-stack">
          <Panel
            className={rec.disallowed > 0 ? "border-critical-border" : undefined}
            title="Recovery"
            actions={cl ? <ClaimBadge status={cl.status} /> : null}
            bodyClassName="px-gutter-sm py-[16px] sm:px-gutter"
          >
            <StatValue
              label={cl ? "Claimed from payer" : "Claimable (payer share of bill)"}
              value={inr(cl ? rec.claimed : claimable)}
              tone={cl ? "default" : "muted"}
            />

            {cl && (
              <div className="mt-[14px]">
                <RecoveryBar claimed={rec.claimed} settled={rec.settled} disallowed={rec.disallowed} />
                <div className="mt-[8px] flex items-baseline justify-between gap-[8px] text-caption text-ink-3">
                  <span>
                    Recovered <span className="font-medium text-ok tnum">{recovered}%</span>
                  </span>
                  <span>
                    Outstanding{" "}
                    <span className={cn("font-medium tnum", rec.outstanding > 0 && "text-warn")}>
                      {inr(rec.outstanding)}
                    </span>
                  </span>
                </div>
              </div>
            )}

            <div className="mt-[14px] border-t border-line pt-[6px]">
              <LedgerRow label="Bill gross" value={inr(summary.gross)} />
              <LedgerRow label="Borne by patient" value={`− ${inr(summary.patientTotal)}`} />
              <LedgerRow
                label={cl ? "Claimed" : "Claimable"}
                value={inr(cl ? rec.claimed : claimable)}
                variant="sub"
              />
              {cl && (
                <>
                  <LedgerRow variant="less" label="Less: settled" value={`− ${inr(rec.settled)}`} tone="ok" />
                  <LedgerRow
                    variant="less"
                    label="Less: disallowed"
                    value={`− ${inr(rec.disallowed)}`}
                    tone={rec.disallowed > 0 ? "critical" : "default"}
                  />
                  <LedgerRow
                    variant="total"
                    tone={rec.outstanding > 0 ? "warn" : "default"}
                    label="Outstanding"
                    value={inr(rec.outstanding)}
                  />
                </>
              )}
            </div>

            {cl && rec.disallowed > 0 && (
              <p className={cn(RAIL_NOTE, "flex gap-[6px] border-critical-border text-critical")}>
                <TriangleAlert size={14} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
                <span>
                  {inr(rec.disallowed)} was disallowed by {payer.name}
                  {cl.status === "rejected" ? ", as the claim was repudiated in full" : ""}. It is
                  written off or contested; it does not come back on its own.
                </span>
              </p>
            )}
            {!cl && (
              <p className={cn(RAIL_NOTE, "border-line text-ink-3")}>
                Nothing has been claimed on this bill yet. The claim is raised for the payer share
                exactly as the bill posted it.
              </p>
            )}
          </Panel>

          {/* ── The authorisation this bill was run under ──────────────────── */}
          <Panel
            title="Pre-Authorisation"
            actions={pa ? <PreauthBadge status={pa.status} /> : null}
            bodyClassName={RAIL_BODY}
          >
            {pa ? (
              <RailList>
                <RailRow label="Request no." value={pa.requestNo} />
                <RailRow label="Estimated" value={inr(pa.estimatedAmount)} />
                <RailRow
                  label="Approved"
                  value={pa.approvedAmount === null ? "Nil" : inr(pa.approvedAmount)}
                  tone={pa.status === "rejected" ? "critical" : "default"}
                />
                <RailRow
                  label="Bill against it"
                  value={inr(summary.gross)}
                  tone={
                    pa.approvedAmount !== null && summary.gross > pa.approvedAmount
                      ? "warn"
                      : "default"
                  }
                />
                <RailRow label="Decided" value={fmtDate(pa.decidedAt)} />
              </RailList>
            ) : (
              <p className="py-[10px] text-caption text-ink-3">
                This stay was billed without a pre-authorisation on file. The claim stands on the
                final bill alone, which is the usual reason a payer raises a query.
              </p>
            )}
          </Panel>

          {/* ── Payer terms and the bill's own settlement ──────────────────── */}
          <Panel title="Payer & Bill" bodyClassName={RAIL_BODY}>
            <RailList>
              <RailRow label="Payer" value={payer.name} />
              <RailRow label="Policy no." breakAnywhere value={ctx.policyNo ? <RefUnits value={ctx.policyNo} /> : "–"} />
              <RailRow label="Patient co-pay" value={`${payer.copayPercent}%`} />
              <RailRow label="Bill no." value={billNumber ?? "Not billed yet"} />
              <RailRow label="Bill date" value={billNumber ? fmtDate(summary.billDate) : "–"} />
              {summary.roomDifferential > 0 && (
                <RailRow label="Room differential" value={inr(summary.roomDifferential)} tone="warn" />
              )}
              {admission && <RailRow label="Advance held" value={inr(summary.advance)} />}
              <RailRow label="Patient balance" value={inr(summary.balance)} />
            </RailList>
          </Panel>
        </aside>
      </div>
    </>
  );
}
