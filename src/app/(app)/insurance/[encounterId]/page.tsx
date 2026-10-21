import Link from "next/link";
import { notFound } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import {
  getBillingContext,
  getBillSummary,
  getUnbilledItems,
  groupLinesByCategory,
  reversalsByLine,
  STATUS_BILLED,
  wardLabel,
} from "@/lib/billing";
import { decidePreauth, raisePreauth } from "@/app/actions/insurance";
import { bedDays, inr } from "@/lib/money";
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
import { coverage, getPreauth, noteDiagnosis, preauthNo } from "../_lib/data";
import { Cap, CoverageBar, Fact, Figure, LedgerRow, PreauthBadge, RailList, RailRow } from "../_lib/ui";
import { UseSuggested } from "../_lib/use-suggested";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/**
 * The suggested pre-auth estimate, a round figure: the next ₹5,000 above the
 * running bill. Offered beside the empty Estimate as a one-click "Use", never
 * filled in (GAP-071, owner decision D-17 A).
 */
function suggestEstimate(billSoFar: number): number {
  return Math.max(25_000, Math.ceil(billSoFar / 5_000) * 5_000);
}

/**
 * §5.12 — one cashless stay's pre-authorisation.
 *
 * Same shape as the billing desk's posting screen: the document being worked on
 * the left, the money it turns on in a rail down the right. The rail carries
 * the single comparison this module exists for — what the payer sanctioned
 * against what the stay has cost so far — and says plainly when the second has
 * passed the first.
 *
 * Forward-only: a request is raised once and decided once. Once decided the
 * form is gone and what is left is the record.
 */
export default async function PreauthRecordPage({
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

  const { encounter: enc, patient, consultant, payer, admission, ward } = ctx;
  // Nothing to authorise on a self-paying patient.
  if (payer.type === "cash") notFound();

  const pa = await getPreauth(encounterId);
  const summary = await getBillSummary(encounterId);
  const groups = groupLinesByCategory(summary.lines);
  // The bill's line numbers, as the billing screen and the printed bill number
  // them, and its reversals (GAP-010), so a reversed line and its entry say so.
  const serial = new Map(groups.flatMap((g) => g.lines).map((l, i) => [l.id, i + 1]));
  const { reversed, reversing } = reversalsByLine(summary.reversals);
  const accrued = await getUnbilledItems(encounterId);
  const accruedTotal = accrued.reduce((n, i) => n + i.amount, 0);
  const billSoFar = summary.gross + accruedTotal;
  const cover = coverage(pa?.approvedAmount ?? null, billSoFar);

  const diagnosis = pa?.diagnosis ?? (await noteDiagnosis(encounterId)) ?? "";
  const stayDays = admission ? bedDays(admission.admittedAt, admission.dischargedAt ?? new Date()) : 0;
  const isDecided = !!pa && pa.status !== "requested";

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/insurance" className="hover:text-accent hover:underline">
            Pre-Authorisation
          </Link>
        }
        title="Pre-Authorisation"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} · Encounter #{enc.id}
            {pa && <> · {pa.requestNo}</>}
          </>
        }
        actions={
          // Only to a role that may open the billing screen (GAP-201): not the
          // insurance desk, which gets the printed final bill once there is
          // one (UI-11; any signed-in login prints).
          canAccess(user.role, `/billing/${encounterId}`) ? (
            <Link
              href={`/billing/${encounterId}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              Open Billing
            </Link>
          ) : enc.status === STATUS_BILLED ? (
            <Link
              href={`/print/bill/${encounterId}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              Open Final Bill
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          {!pa ? (
            /* ── Raise the request ──────────────────────────────────────── */
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Raise Pre-Authorisation</h2>
                  <span className="text-[11px] text-ink-3">
                    sought from {payer.name} against the working diagnosis
                  </span>
                </div>
              }
              bodyClassName="p-0"
            >
              <form action={raisePreauth}>
                <SubmissionToken />
                <input type="hidden" name="encounterId" value={encounterId} />

                <div className="grid grid-cols-1 md:grid-cols-[150px_minmax(0,1fr)_150px] items-start gap-3 border-b border-line px-[20px] py-3">
                  <div>
                    <Cap htmlFor="preauth-request-no">Request No.</Cap>
                    {/* An <output> (not a field: nothing is sent) so the caption can name it. */}
                    <output
                      id="preauth-request-no"
                      className="tnum flex h-8 items-center rounded-[5px] border border-line bg-surface-3 px-2.5 text-[12.5px] text-ink-2"
                    >
                      {/* The number it gets if raised now (its year is the request's own). */}
                      {preauthNo(encounterId, new Date())}
                    </output>
                  </div>
                  <div className="min-w-0">
                    <Cap htmlFor="preauth-diagnosis">Working diagnosis</Cap>
                    <Textarea
                      id="preauth-diagnosis"
                      name="diagnosis"
                      required
                      defaultValue={diagnosis}
                      placeholder="The diagnosis the admission is being authorised for"
                      className="min-h-[56px]"
                    />
                  </div>
                  <div>
                    <Cap htmlFor="preauth-estimate">Estimated amount ₹</Cap>
                    {/* Starts empty (GAP-071, owner decision D-17 A): the
                        suggestion is offered, never filled in. */}
                    <Input
                      id="preauth-estimate"
                      name="estimatedAmount"
                      type="number"
                      min={0}
                      step={1}
                      required
                      className="tnum text-right"
                    />
                    <p className="mt-1 text-[11px] leading-snug text-ink-3">
                      Bill so far {inr(billSoFar)}
                      <br />
                      <UseSuggested target="preauth-estimate" value={suggestEstimate(billSoFar)} what="estimate" />
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-4 bg-surface-3 px-3 py-2.5">
                  <p className="text-[11.5px] leading-snug text-ink-3">
                    The diagnosis is carried from the clinical note. A request is raised once, and
                    the payer&rsquo;s decision is recorded against it here.
                  </p>
                  <SubmitButton>Raise Pre-Authorisation</SubmitButton>
                </div>
              </form>
            </Panel>
          ) : (
            /* ── The record, and the decision if it is still open ────────── */
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Pre-Authorisation Request</h2>}
              actions={<PreauthBadge status={pa.status} />}
              bodyClassName="p-0"
            >
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 px-3 py-3">
                <Fact label="Request No." value={pa.requestNo} />
                <Fact label="Payer" value={payer.name} />
                <Fact label="Raised on" value={fmtDateTime(pa.requestedAt)} />
                <Fact label="Estimated amount" value={inr(pa.estimatedAmount)} />
                <div className="col-span-2 md:col-span-4">
                  <div className="microlabel">Diagnosis authorised for</div>
                  <p className="mt-1 text-[13px] leading-relaxed text-ink">{pa.diagnosis}</p>
                </div>
              </div>

              {isDecided ? (
                <div className="grid grid-cols-2 gap-x-4 gap-y-3 md:grid-cols-4 border-t border-line bg-surface-3 px-[20px] py-3">
                  <div className="min-w-0">
                    <div className="microlabel">Decision</div>
                    <div className="mt-1">
                      <PreauthBadge status={pa.status} />
                    </div>
                  </div>
                  <Fact
                    label="Approved amount"
                    value={pa.approvedAmount === null ? "Nil" : inr(pa.approvedAmount)}
                    tone={
                      pa.status === "approved"
                        ? "ok"
                        : pa.status === "partially_approved"
                          ? "warn"
                          : "critical"
                    }
                  />
                  <Fact label="Decided on" value={fmtDateTime(pa.decidedAt)} />
                  <Fact
                    label="Not sanctioned"
                    value={
                      pa.approvedAmount === null
                        ? inr(pa.estimatedAmount)
                        : inr(Math.max(0, pa.estimatedAmount - pa.approvedAmount))
                    }
                    tone={
                      pa.approvedAmount !== null && pa.approvedAmount >= pa.estimatedAmount
                        ? "muted"
                        : "warn"
                    }
                  />
                  <div className="col-span-2 md:col-span-4">
                    <div className="microlabel">Payer remarks</div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-ink-2">
                      {pa.remarks ?? "No remarks recorded."}
                    </p>
                  </div>
                </div>
              ) : (
                <form action={decidePreauth} className="border-t border-line bg-surface-3">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={encounterId} />

                  <div className="grid grid-cols-1 md:grid-cols-[170px_minmax(0,1fr)] items-start gap-3 px-3 py-3">
                    <div>
                      <Cap htmlFor="preauth-approved">Amount approved ₹</Cap>
                      {/* Starts empty (GAP-071, owner decision D-17 A), and is
                          required for the one outcome that uses it: Approve in
                          Full and Record Rejection skip the check. */}
                      <Input
                        id="preauth-approved"
                        name="approvedAmount"
                        type="number"
                        min={0}
                        max={pa.estimatedAmount}
                        step={1}
                        required
                        className="tnum text-right"
                      />
                      <p className="mt-1 text-[11px] leading-snug text-ink-3">
                        Needed for a partial approval only
                      </p>
                    </div>
                    <div className="min-w-0">
                      <Cap htmlFor="preauth-remarks">Payer remarks</Cap>
                      <Textarea
                        id="preauth-remarks"
                        name="remarks"
                        placeholder="The payer's conditions, as written on their letter"
                        className={`min-h-[56px] ${PROMPT_PLACEHOLDER}`}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-[20px] py-2.5">
                    <p className="text-[11.5px] leading-snug text-ink-3">
                      Recorded once. Approving in full sanctions the whole estimate of{" "}
                      <span className="tnum font-medium text-ink-2">{inr(pa.estimatedAmount)}</span>.
                    </p>
                    <div className="flex items-center gap-2">
                      <SubmitButton name="decision" value="approved" formNoValidate>
                        Approve in Full
                      </SubmitButton>
                      <SubmitButton name="decision" value="partially_approved" variant="secondary">
                        Approve Partially
                      </SubmitButton>
                      <SubmitButton
                        name="decision"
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

          {/* ── The evidence behind the comparison ─────────────────────────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Bill So Far</h2>
                <span className="text-[11px] text-ink-3">
                  {summary.lines.length} posted line{summary.lines.length === 1 ? "" : "s"}
                  {accrued.length > 0 && ` · ${accrued.length} accrued, not yet posted`}
                </span>
              </div>
            }
            actions={
              <span className="text-[11px] text-ink-3">
                Total <span className="tnum text-[13px] font-semibold text-ink">{inr(billSoFar)}</span>
              </span>
            }
            bodyClassName="p-0"
          >
            {summary.lines.length === 0 && accrued.length === 0 ? (
              <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
                Nothing has been charged on this encounter yet. Charges appear here as the billing
                desk posts them and as bed-days accrue against the stay.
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
                    <TH numeric className="w-[92px]">
                      Rate
                    </TH>
                    <TH numeric className="w-[110px]">
                      Amount
                    </TH>
                  </TR>
                </THead>

                {groups.map((g) => (
                  <TBody key={g.category}>
                    <TR className="border-t border-line-2 bg-surface-3/70 hover:bg-surface-3/70">
                      <TD
                        colSpan={5}
                        className="h-7 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-2"
                      >
                        {g.category}
                        <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-3">
                          posted · {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </TD>
                      <TD numeric className="h-7 text-[12.5px] font-semibold text-ink">
                        {inr(g.amount)}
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
                        <TD numeric className="text-[12px] text-ink-3">
                          {inr(l.rate)}
                        </TD>
                        <TD numeric className="text-[13.5px] font-semibold">
                          {inr(l.amount)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                ))}

                {accrued.length > 0 && (
                  <TBody>
                    <TR className="border-t border-warn-border bg-warn-soft/70 hover:bg-warn-soft/70">
                      <TD
                        colSpan={5}
                        className="h-7 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-warn"
                      >
                        Accrued, not yet posted
                        <span className="ml-1.5 font-normal normal-case tracking-normal text-ink-3">
                          bed-days and orders the billing desk has still to post
                        </span>
                      </TD>
                      <TD numeric className="h-7 text-[12.5px] font-semibold text-warn">
                        {inr(accruedTotal)}
                      </TD>
                    </TR>
                    {accrued.map((i) => (
                      <TR key={`${i.sourceKind}:${i.sourceId}`} className="hover:bg-warn-soft/40">
                        <TD />
                        <TD className="text-ink-2">{i.description}</TD>
                        <TD className="text-[11.5px] text-ink-3">{i.category}</TD>
                        <TD numeric className="text-ink-2">
                          {i.qty}
                        </TD>
                        <TD numeric className="text-[12px] text-ink-3">
                          {inr(i.rate)}
                        </TD>
                        <TD numeric className="text-[13px] font-medium text-ink-2">
                          {inr(i.amount)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                )}

                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD
                      colSpan={5}
                      className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                    >
                      Bill so far
                    </TD>
                    <TD
                      numeric
                      className={
                        cover.over ? "text-[15px] font-semibold text-warn" : "text-[15px] font-semibold"
                      }
                    >
                      {inr(billSoFar)}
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
            className={cover.over ? "border-warn-border" : undefined}
            title={<h2 className="text-[12px] font-semibold text-ink">Sanction vs Bill</h2>}
            actions={pa ? <PreauthBadge status={pa.status} /> : null}
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            <Figure
              label={cover.approved === null ? "Nothing sanctioned yet" : "Approved amount"}
              value={cover.approved === null ? "–" : inr(cover.approved)}
              size="xl"
              tone={
                cover.approved === null
                  ? "muted"
                  : pa?.status === "partially_approved"
                    ? "warn"
                    : "ok"
              }
            />

            <div className="mt-3">
              <CoverageBar approved={cover.approved} billed={billSoFar} />
              <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11px] text-ink-3">
                <span>
                  Billed <span className="tnum font-medium text-ink">{inr(billSoFar)}</span>
                </span>
                <span className={cover.over ? "font-semibold text-warn" : ""}>
                  {cover.approved === null
                    ? "No sanction to measure against"
                    : cover.over
                      ? `${cover.utilisation ?? 0}% of sanction`
                      : `${cover.utilisation ?? 0}% used`}
                </span>
              </div>
            </div>

            <div className="mt-3 border-t border-line pt-1.5">
              {pa && <LedgerRow label="Estimated at request" value={inr(pa.estimatedAmount)} />}
              <LedgerRow
                label="Approved by payer"
                value={cover.approved === null ? "–" : inr(cover.approved)}
              />
              <LedgerRow label="Posted charges" value={inr(summary.gross)} />
              {accruedTotal > 0 && (
                <LedgerRow variant="note" label="plus accrued, not yet posted" value={inr(accruedTotal)} />
              )}
              <LedgerRow label="Bill so far" value={inr(billSoFar)} variant="sub" />
              {summary.payerTotal > 0 && (
                <LedgerRow
                  variant="note"
                  label="of which payer share, posted"
                  value={inr(summary.payerTotal)}
                />
              )}
              <LedgerRow
                variant="total"
                tone={cover.over ? "warn" : "default"}
                label={
                  cover.approved === null
                    ? "Unauthorised"
                    : cover.over
                      ? "Beyond Sanction"
                      : "Sanction Left"
                }
                value={
                  cover.approved === null
                    ? inr(billSoFar)
                    : cover.over
                      ? inr(cover.excess)
                      : inr(cover.headroom)
                }
              />
            </div>

            {cover.over && (
              <p className="mt-2.5 flex gap-1.5 border-t border-warn-border pt-2 text-[11px] leading-relaxed text-warn">
                <TriangleAlert size={13} strokeWidth={2.5} className="mt-px shrink-0" />
                <span>
                  The stay has billed {inr(cover.excess)} beyond the {inr(cover.approved ?? 0)}{" "}
                  {payer.name} sanctioned. Seek an enhancement before discharge, or the excess falls
                  on the patient at settlement.
                </span>
              </p>
            )}
            {cover.approved === null && pa?.status === "rejected" && (
              <p className="mt-2.5 border-t border-critical-border pt-2 text-[11px] leading-relaxed text-critical">
                The request was rejected, so nothing on this stay is authorised. The whole bill of{" "}
                {inr(billSoFar)} is payable by the patient unless a fresh request is raised with the
                payer outside the system.
              </p>
            )}
            {!pa && (
              <p className="mt-2.5 border-t border-line pt-2 text-[11px] leading-relaxed text-ink-3">
                Nothing has been sought from {payer.name} on this admission. Raise the request
                against the working diagnosis to put a sanctioned amount behind the stay.
              </p>
            )}
          </Panel>

          {/* ── Terms the figures above obey ───────────────────────────────── */}
          <Panel title="Payer & Policy" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Payer" value={payer.name} />
              <RailRow label="Scheme" value={payer.type === "tpa" ? "TPA (cashless)" : "Corporate"} />
              <RailRow label="Policy no." value={ctx.policyNo ?? "–"} />
              <RailRow
                label="Patient co-pay"
                value={`${payer.copayPercent}%`}
                tone={payer.copayPercent > 0 ? "warn" : "default"}
              />
              <RailRow label="Payer bears" value={`${100 - payer.copayPercent}%`} />
              {payer.coveredRoomRate > 0 && (
                <RailRow label="Room rent covered" value={`${inr(payer.coveredRoomRate)} / day`} />
              )}
            </RailList>
          </Panel>

          {/* ── Stay facts ─────────────────────────────────────────────────── */}
          <Panel title={admission ? "Admission" : "Visit"} bodyClassName="px-[20px] py-[4px]">
            <RailList>
              {admission ? (
                <>
                  <RailRow label="Admitted" value={fmtDateTime(admission.admittedAt)} />
                  <RailRow
                    label="Discharged"
                    value={admission.dischargedAt ? fmtDateTime(admission.dischargedAt) : "In ward"}
                    tone={admission.dischargedAt ? "default" : "muted"}
                  />
                  <RailRow
                    label="Length of stay"
                    value={`${stayDays} bed-day${stayDays === 1 ? "" : "s"}`}
                  />
                  <RailRow
                    label="Ward / bed"
                    value={ward ? `${wardLabel(ward)} · ${ctx.bedNumber ?? "–"}` : "–"}
                  />
                  {ward && <RailRow label="Ward tariff" value={`${inr(ward.dailyRate)} / day`} />}
                  {ctx.bedMoves > 0 && (
                    <RailRow label="Bed moves" value={`${ctx.bedMoves} · each day at its ward`} />
                  )}
                  <RailRow label="Advance held" value={inr(admission.advanceAmount)} />
                </>
              ) : (
                <>
                  <RailRow label="Visit date" value={fmtDate(enc.startedAt)} />
                  <RailRow label="Department" value={enc.department} />
                  <RailRow label="Consultant" value={consultant.name} />
                  <RailRow label="Encounter" value={`${enc.type.toUpperCase()} · #${enc.id}`} />
                </>
              )}
            </RailList>
          </Panel>
        </aside>
      </div>
    </>
  );
}
