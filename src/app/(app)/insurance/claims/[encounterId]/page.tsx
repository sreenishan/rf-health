import Link from "next/link";
import { notFound } from "next/navigation";
import { TriangleAlert } from "lucide-react";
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
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { BillLineDescription } from "@/components/bill-line-description";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { claimNo, getClaim, getPreauth, recovery } from "../../_lib/data";
import {
  Cap,
  ClaimBadge,
  Fact,
  Figure,
  LedgerRow,
  PreauthBadge,
  RailList,
  RailRow,
  RecoveryBar,
} from "../../_lib/ui";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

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
 */
export default async function ClaimRecordPage({
  params,
}: {
  params: Promise<{ encounterId: string }>;
}) {
  await requirePageAccess();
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
  const isClosed = !!cl && (cl.status === "settled" || cl.status === "rejected");
  const recovered = rec.claimed > 0 ? Math.round((rec.settled / rec.claimed) * 100) : 0;

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/insurance/claims" className="hover:text-accent hover:underline">
            Claims
          </Link>
        }
        title="Claim"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} ·{" "}
            {billNumber ? <>Bill {billNumber}</> : "Not billed yet"}
            {cl && <> · {cl.claimNo}</>}
          </>
        }
        actions={
          <Link
            href={`/print/bill/${encounterId}`}
            className={buttonVariants({ variant: "secondary" })}
          >
            {billNumber ? "Open Final Bill" : "Open Provisional Bill"}
          </Link>
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          {!cl ? (
            /* ── Raise the claim ────────────────────────────────────────── */
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Raise Claim</h2>
                  <span className="text-[11px] text-ink-3">against {payer.name}</span>
                </div>
              }
              bodyClassName="p-0"
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 px-3 py-3">
                {/* The number it gets if submitted now (its year is the claim's own). */}
                <Fact label="Claim No." value={claimNo(encounterId, new Date())} />
                <Fact label="Bill" value={billNumber ?? "Not billed yet"} />
                <Fact label="Bill date" value={billNumber ? fmtDate(summary.billDate) : "–"} />
                <Fact label="Bill gross" value={inr(summary.gross)} />
              </div>

              <div className="flex items-center justify-between gap-4 border-t border-line bg-surface-3 px-[20px] py-2.5">
                <p className="max-w-[58ch] text-[11.5px] leading-relaxed text-ink-3">
                  The claimed amount is the payer&rsquo;s share of the final bill:{" "}
                  <span className="tnum font-medium text-ink">{inr(claimable)}</span> across{" "}
                  {summary.lines.length} posted line{summary.lines.length === 1 ? "" : "s"}, with{" "}
                  {inr(summary.patientTotal)} borne by the patient. It is read from the bill, not
                  entered here.
                </p>
                {isBilled && claimable > 0 ? (
                  <form action={submitClaim}>
                    <SubmissionToken />
                    <input type="hidden" name="encounterId" value={encounterId} />
                    <SubmitButton>Submit Claim · {inr(claimable)}</SubmitButton>
                  </form>
                ) : (
                  <span className="shrink-0 text-[11.5px] font-medium text-warn">
                    {claimable > 0 ? "Bill not finalised" : "Nothing payable by the payer"}
                  </span>
                )}
              </div>
            </Panel>
          ) : (
            /* ── The record, and the settlement if it is still open ──────── */
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Claim</h2>}
              actions={<ClaimBadge status={cl.status} />}
              bodyClassName="p-0"
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 px-3 py-3">
                <Fact label="Claim No." value={cl.claimNo} />
                <Fact label="Payer" value={payer.name} />
                <Fact label="Submitted on" value={fmtDateTime(cl.submittedAt)} />
                <Fact label="Claimed amount" value={inr(cl.claimedAmount)} />
              </div>

              {isClosed ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 border-t border-line bg-surface-3 px-[20px] py-3">
                  <Fact
                    label="Settled"
                    value={inr(rec.settled)}
                    tone={rec.settled > 0 ? "ok" : "muted"}
                  />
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
                  <div className="col-span-12 md:col-span-4">
                    <div className="microlabel">Payer remarks</div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">
                      {cl.remarks ?? "No remarks recorded."}
                    </p>
                  </div>
                </div>
              ) : (
                <form action={recordClaimOutcome} className="border-t border-line bg-surface-3">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={encounterId} />

                  {/* Both amounts start empty (GAP-071, owner decision D-17 A):
                      a settlement is recorded once and is final, so it is never
                      one click on the full claim. Both are required for the one
                      outcome that uses them; a query or a rejection skips the
                      check and needs neither. */}
                  <div className="grid grid-cols-1 md:grid-cols-[150px_150px_minmax(0,1fr)] items-start gap-3 px-3 py-3">
                    <div>
                      <Cap htmlFor="claim-settled">Settled amount ₹</Cap>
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
                    <div>
                      <Cap htmlFor="claim-disallowed">Disallowed ₹</Cap>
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
                    <div className="min-w-0">
                      <Cap htmlFor="claim-remarks">Payer remarks</Cap>
                      <Textarea
                        id="claim-remarks"
                        name="remarks"
                        placeholder="The payer's reasons, as written on their letter"
                        className={`min-h-[56px] ${PROMPT_PLACEHOLDER}`}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-[20px] py-2.5">
                    <p className="text-[11.5px] leading-snug text-ink-3">
                      A settlement needs both amounts (0 where nothing was disallowed). Anything
                      neither settled nor disallowed stays outstanding against the claim
                      of <span className="tnum font-medium text-ink-2">{inr(cl.claimedAmount)}</span>.
                    </p>
                    <div className="flex items-center gap-2">
                      <SubmitButton name="outcome" value="settled">
                        Record Settlement
                      </SubmitButton>
                      {cl.status === "submitted" && (
                        <SubmitButton name="outcome" value="queried" variant="secondary" formNoValidate>
                          Payer Raised Query
                        </SubmitButton>
                      )}
                      <SubmitButton
                        name="outcome"
                        value="rejected"
                        variant="secondary"
                        formNoValidate
                        className="text-critical hover:border-critical-border hover:bg-critical-soft hover:text-critical"
                      >
                        Record Rejection
                      </SubmitButton>
                    </div>
                  </div>
                </form>
              )}
            </Panel>
          )}

          {/* ── Where the claimed amount comes from ────────────────────────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Final Bill</h2>
                <span className="text-[11px] text-ink-3">
                  {summary.lines.length} line{summary.lines.length === 1 ? "" : "s"} in{" "}
                  {groups.length} categor{groups.length === 1 ? "y" : "ies"}; the payer column is
                  the claim
                </span>
              </div>
            }
            actions={
              <span className="text-[11px] text-ink-3">
                Payer share{" "}
                <span className="tnum text-[13px] font-semibold text-ink">{inr(claimable)}</span>
              </span>
            }
            bodyClassName="p-0"
          >
            {summary.lines.length === 0 ? (
              <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
                No charge has been posted on this encounter, so there is nothing to claim. Charges
                are posted and the bill finalised at the billing desk.
              </p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH className="w-[34px]">#</TH>
                    <TH>Description</TH>
                    <TH className="w-[112px]">Category</TH>
                    <TH numeric className="w-[52px]">
                      Qty
                    </TH>
                    <TH numeric className="w-[104px]">
                      Amount
                    </TH>
                    <TH numeric className="w-[112px]">
                      Payer
                    </TH>
                    <TH numeric className="w-[104px]">
                      Patient
                    </TH>
                  </TR>
                </THead>

                {groups.map((g) => (
                  <TBody key={g.category}>
                    <TR className="border-t border-line-2 bg-surface-3/70 hover:bg-surface-3/70">
                      <TD
                        colSpan={4}
                        className="h-7 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-2"
                      >
                        {g.category}
                        <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-3">
                          {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </TD>
                      <TD numeric className="h-7 text-[12.5px] font-semibold text-ink">
                        {inr(g.amount)}
                      </TD>
                      <TD numeric className="h-7 text-[12.5px] font-semibold text-ink">
                        {inr(g.payerShare)}
                      </TD>
                      <TD numeric className="h-7 text-[11.5px] text-ink-3">
                        {inr(g.patientShare)}
                      </TD>
                    </TR>
                    {g.lines.map((l) => (
                      <TR key={l.id} data-line-id={l.id}>
                        <TD className="tnum text-[11.5px] text-ink-3">{serial.get(l.id)}</TD>
                        <TD className="text-ink">
                          <BillLineDescription
                            line={l}
                            serial={serial}
                            reversedBy={reversed.get(l.id)}
                            reverses={reversing.get(l.id)}
                          />
                        </TD>
                        <TD className="text-[11.5px] text-ink-3">{l.category}</TD>
                        <TD numeric className="text-ink-2">
                          {l.qty}
                        </TD>
                        <TD numeric className="text-[13px] text-ink-2">
                          {inr(l.amount)}
                        </TD>
                        <TD numeric className="text-[13.5px] font-semibold">
                          {inr(l.payerShare)}
                        </TD>
                        <TD numeric className="text-[12px] text-ink-3">
                          {inr(l.patientShare)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                ))}

                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD
                      colSpan={4}
                      className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                    >
                      Bill total
                    </TD>
                    <TD numeric className="text-[14px] font-semibold">
                      {inr(summary.gross)}
                    </TD>
                    <TD numeric className="text-[15px] font-semibold">
                      {inr(summary.payerTotal)}
                    </TD>
                    <TD numeric className="text-[12.5px] font-semibold text-ink-2">
                      {inr(summary.patientTotal)}
                    </TD>
                  </TR>
                </tfoot>
              </Table>
            )}
          </Panel>
        </div>

        {/* ── The instrument ───────────────────────────────────────────────── */}
        <aside className="space-y-3">
          <Panel
            className={rec.disallowed > 0 ? "border-critical-border" : undefined}
            title={<h2 className="text-[12px] font-semibold text-ink">Recovery</h2>}
            actions={cl ? <ClaimBadge status={cl.status} /> : null}
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            <Figure
              label={cl ? "Claimed from payer" : "Claimable (payer share of bill)"}
              value={inr(cl ? rec.claimed : claimable)}
              size="xl"
              tone={cl ? "default" : "muted"}
            />

            {cl && (
              <div className="mt-3">
                <RecoveryBar
                  claimed={rec.claimed}
                  settled={rec.settled}
                  disallowed={rec.disallowed}
                />
                <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11px] text-ink-3">
                  <span>
                    Recovered <span className="tnum font-medium text-ok">{recovered}%</span>
                  </span>
                  <span>
                    Outstanding{" "}
                    <span
                      className={
                        rec.outstanding > 0 ? "tnum font-medium text-warn" : "tnum font-medium"
                      }
                    >
                      {inr(rec.outstanding)}
                    </span>
                  </span>
                </div>
              </div>
            )}

            <div className="mt-3 border-t border-line pt-1.5">
              <LedgerRow label="Bill gross" value={inr(summary.gross)} />
              <LedgerRow label="Borne by patient" value={`− ${inr(summary.patientTotal)}`} />
              <LedgerRow
                label={cl ? "Claimed" : "Claimable"}
                value={inr(cl ? rec.claimed : claimable)}
                variant="sub"
              />
              {cl && (
                <>
                  <LedgerRow label="Less: settled" value={`− ${inr(rec.settled)}`} tone="ok" />
                  <LedgerRow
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
              <p className="mt-2.5 flex gap-1.5 border-t border-critical-border pt-2 text-[11px] leading-relaxed text-critical">
                <TriangleAlert size={13} strokeWidth={2.5} className="mt-px shrink-0" />
                <span>
                  {inr(rec.disallowed)} was disallowed by {payer.name}
                  {cl.status === "rejected" ? ", as the claim was repudiated in full" : ""}. It is
                  written off or contested; it does not come back on its own.
                </span>
              </p>
            )}
            {!cl && (
              <p className="mt-2.5 border-t border-line pt-2 text-[11px] leading-relaxed text-ink-3">
                Nothing has been claimed on this bill yet. The claim is raised for the payer share
                exactly as the bill posted it.
              </p>
            )}
          </Panel>

          {/* ── The authorisation this bill was run under ──────────────────── */}
          <Panel
            title="Pre-Authorisation"
            actions={pa ? <PreauthBadge status={pa.status} /> : null}
            bodyClassName="px-[20px] py-[4px]"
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
              <p className="py-2 text-[11px] leading-relaxed text-ink-3">
                This stay was billed without a pre-authorisation on file. The claim stands on the
                final bill alone, which is the usual reason a payer raises a query.
              </p>
            )}
          </Panel>

          {/* ── Payer terms and the bill's own settlement ──────────────────── */}
          <Panel title="Payer & Bill" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Payer" value={payer.name} />
              <RailRow label="Policy no." value={ctx.policyNo ?? "–"} />
              <RailRow label="Patient co-pay" value={`${payer.copayPercent}%`} />
              <RailRow label="Bill no." value={billNumber ?? "Not billed yet"} />
              <RailRow label="Bill date" value={billNumber ? fmtDate(summary.billDate) : "–"} />
              {summary.roomDifferential > 0 && (
                <RailRow
                  label="Room differential"
                  value={inr(summary.roomDifferential)}
                  tone="warn"
                />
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
