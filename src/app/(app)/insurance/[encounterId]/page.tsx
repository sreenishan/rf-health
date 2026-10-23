import * as React from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, FileText, ReceiptText, TriangleAlert } from "lucide-react";
import {
  getBillingContext,
  getBillSummary,
  getUnbilledItems,
  groupLinesByCategory,
  reversalsByLine,
  ROOM_RENT,
  STATUS_BILLED,
  wardLabel,
  type UnbilledItem,
} from "@/lib/billing";
import { decidePreauth, raisePreauth } from "@/app/actions/insurance";
import { bedDays, inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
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
import { FIGURE_SIZE, StatValue } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { coverage, getPreauth, noteDiagnosis, preauthNo } from "../_lib/data";
import { CoverageBar, Fact, FactGrid, FOOTER_NOTE, FORM_FOOTER, PreauthBadge } from "../_lib/ui";
import { UseSuggested } from "../_lib/use-suggested";
import { dayBlocks, type DayRun } from "../_lib/day-runs";
import { DayRunRows } from "../_lib/day-run-rows";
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

/** A category's heading row in the bill table: a micro-label, its line count, its subtotal. */
const GROUP_ROW = "border-t border-line-2 bg-surface-3/70 hover:bg-surface-3/70";
const GROUP_CELL = "h-[32px] text-micro font-semibold uppercase tracking-[0.06em]";
const GROUP_NOTE = "ml-[6px] font-normal normal-case tracking-normal text-ink-3";
/** A rail panel's body: label/value rows edge to edge on the panel's gutters. */
const RAIL_BODY = "px-gutter-sm py-[4px] sm:px-gutter";
/** A warning or an explanation under the rail's figures. */
const RAIL_NOTE = "mt-[12px] border-t pt-[10px] text-[12px] leading-[18px]";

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
 *
 * Presentation (Wave 6): no page breadcrumb (the header's breadcrumb is the
 * one; the way back to the worklist is the heading's action); string-titled panels with their basis beside the title; the captions
 * are the shared `Label htmlFor` (UI-34); the rail's figure, ledger and
 * label/value rows are the shared StatValue, LedgerRow and RailList.
 *
 * UI-52: in the Bill So Far, consecutive room-rent days are one row per run
 * ("Room Rent · ICU Room · Days 1-17", the days as its quantity, the day's
 * rate, the run's total), with the days themselves a click away
 * (../_lib/day-runs.ts, ../_lib/day-run-rows.tsx). On this screen only: the
 * billing screen and the printed bill list every day.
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

  /** A posted line's row: its number, its description (with any reversal marks), its figures. */
  const postedRow = (l: (typeof summary.lines)[number]) => (
    <TR key={l.id} data-line-id={l.id}>
      <TD className="text-[12px] tnum text-ink-3">{serial.get(l.id)}</TD>
      <TD className="text-ink">
        <BillLineDescription
          line={l}
          serial={serial}
          reversedBy={reversed.get(l.id)}
          reverses={reversing.get(l.id)}
        />
      </TD>
      <TD className="text-[12px] text-ink-3">{l.category}</TD>
      <TD numeric className="text-ink-2">
        {l.qty}
      </TD>
      <TD numeric className="text-[12px] text-ink-3">
        {inr(l.rate)}
      </TD>
      <TD numeric className="font-semibold">
        {inr(l.amount)}
      </TD>
    </TR>
  );

  /** A charge accrued but not yet posted: no line number until the billing desk posts it. */
  const accruedRow = (i: UnbilledItem) => (
    <TR key={`${i.sourceKind}:${i.sourceId}`} className="hover:bg-warn-soft/40">
      <TD />
      <TD className="text-ink-2">{i.description}</TD>
      <TD className="text-[12px] text-ink-3">{i.category}</TD>
      <TD numeric className="text-ink-2">
        {i.qty}
      </TD>
      <TD numeric className="text-[12px] text-ink-3">
        {inr(i.rate)}
      </TD>
      <TD numeric className="font-medium text-ink-2">
        {inr(i.amount)}
      </TD>
    </TR>
  );

  /**
   * UI-52: a run of room-rent days in the line's own columns: the category, the
   * days as its quantity, the day's rate, and the run's total.
   */
  const runCells = (category: string, run: DayRun<unknown>, amountClass: string) => (
    <>
      <TD className="text-[12px] text-ink-3">{category}</TD>
      <TD numeric className="text-ink-2">
        {run.days}
      </TD>
      <TD numeric className="text-[12px] text-ink-3">
        {inr(run.rate)}
      </TD>
      <TD numeric className={amountClass}>
        {inr(run.amount)}
      </TD>
    </>
  );

  return (
    <>
      <PageHeader
        title="Pre-Authorisation"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} · Encounter #{enc.id}
            {pa && <> · {pa.requestNo}</>}
          </>
        }
        actions={
          <>
            {/* Where the page breadcrumb used to be: the way back to the worklist. */}
            {canAccess(user.role, "/insurance") && (
              <Link href="/insurance" className={buttonVariants({ variant: "ghost" })}>
                <ArrowLeft size={15} strokeWidth={2} aria-hidden />
                Back to Pre-Authorisation
              </Link>
            )}
            {/* Only to a role that may open the billing screen (GAP-201): not the
                insurance desk, which gets the printed final bill once there is
                one (UI-11; any signed-in login prints). */}
            {canAccess(user.role, `/billing/${encounterId}`) ? (
              <Link
                href={`/billing/${encounterId}`}
                className={buttonVariants({ variant: "secondary" })}
              >
                <ReceiptText size={14} strokeWidth={2} aria-hidden />
                Open Billing
              </Link>
            ) : enc.status === STATUS_BILLED ? (
              <Link
                href={`/print/bill/${encounterId}`}
                className={buttonVariants({ variant: "secondary" })}
              >
                <FileText size={14} strokeWidth={2} aria-hidden />
                Open Final Bill
              </Link>
            ) : null}
          </>
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-stack">
          {!pa ? (
            /* ── Raise the request ──────────────────────────────────────── */
            <Panel
              title="Raise Pre-Authorisation"
              note={`sought from ${payer.name} against the working diagnosis`}
              bodyClassName="p-0"
            >
              <form action={raisePreauth}>
                <SubmissionToken />
                <input type="hidden" name="encounterId" value={encounterId} />

                <div className="grid grid-cols-1 items-start gap-[16px] px-gutter-sm py-[16px] sm:px-gutter md:grid-cols-[170px_minmax(0,1fr)_170px]">
                  <div className="min-w-0">
                    <Label htmlFor="preauth-request-no">Request No.</Label>
                    {/* An <output> (not a field: nothing is sent) so the caption can name it. */}
                    <output
                      id="preauth-request-no"
                      className="flex h-[36px] items-center rounded-control border border-line bg-surface-3 px-[12px] font-mono text-label tnum text-ink-2"
                    >
                      {/* The number it gets if raised now (its year is the request's own). */}
                      {preauthNo(encounterId, new Date())}
                    </output>
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="preauth-diagnosis">Working diagnosis</Label>
                    <Textarea
                      id="preauth-diagnosis"
                      name="diagnosis"
                      required
                      defaultValue={diagnosis}
                      placeholder="The diagnosis the admission is being authorised for"
                      className="min-h-[60px]"
                    />
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="preauth-estimate">Estimated amount ₹</Label>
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
                    <p className="mt-[6px] text-caption text-ink-3">
                      Bill so far {inr(billSoFar)}
                      <br />
                      <UseSuggested target="preauth-estimate" value={suggestEstimate(billSoFar)} what="estimate" />
                    </p>
                  </div>
                </div>

                <div className={FORM_FOOTER}>
                  <p className={cn(FOOTER_NOTE, "min-w-0 sm:flex-1")}>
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
              title="Pre-Authorisation Request"
              actions={<PreauthBadge status={pa.status} />}
              bodyClassName="p-0"
            >
              <FactGrid>
                <Fact label="Request No." value={pa.requestNo} />
                <Fact label="Payer" value={payer.name} />
                <Fact label="Raised on" value={fmtDateTime(pa.requestedAt)} />
                <Fact label="Estimated amount" value={inr(pa.estimatedAmount)} />
                <div className="col-span-2 md:col-span-4">
                  <div className="microlabel">Diagnosis authorised for</div>
                  <p className="mt-[4px] text-body leading-relaxed text-ink">{pa.diagnosis}</p>
                </div>
              </FactGrid>

              {isDecided ? (
                <FactGrid className="border-t border-line bg-surface-3">
                  <div className="min-w-0">
                    <div className="microlabel">Decision</div>
                    <div className="mt-[4px]">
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
                    <p className="mt-[4px] text-body leading-relaxed text-ink-2">
                      {pa.remarks ?? "No remarks recorded."}
                    </p>
                  </div>
                </FactGrid>
              ) : (
                <form action={decidePreauth} className="border-t border-line">
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={encounterId} />

                  <div className="grid grid-cols-1 items-start gap-[16px] px-gutter-sm py-[16px] sm:px-gutter md:grid-cols-[190px_minmax(0,1fr)]">
                    <div className="min-w-0">
                      <Label htmlFor="preauth-approved">Amount approved ₹</Label>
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
                      <p className="mt-[6px] text-caption text-ink-3">Needed for a partial approval only</p>
                    </div>
                    <div className="min-w-0">
                      <Label htmlFor="preauth-remarks">Payer remarks</Label>
                      <Textarea
                        id="preauth-remarks"
                        name="remarks"
                        placeholder="The payer's conditions, as written on their letter"
                        className={`min-h-[60px] ${PROMPT_PLACEHOLDER}`}
                      />
                    </div>
                  </div>

                  <div className={FORM_FOOTER}>
                    <p className={cn(FOOTER_NOTE, "min-w-0 sm:flex-1")}>
                      Recorded once. Approving in full sanctions the whole estimate of{" "}
                      <span className="font-medium text-ink-2 tnum">{inr(pa.estimatedAmount)}</span>.
                    </p>
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <SubmitButton name="decision" value="approved" formNoValidate>
                        Approve in Full
                      </SubmitButton>
                      <SubmitButton name="decision" value="partially_approved" variant="secondary">
                        Approve Partially
                      </SubmitButton>
                      <SubmitButton name="decision" value="rejected" variant="danger-outline" formNoValidate>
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
            title="Bill So Far"
            note={`${summary.lines.length} posted line${summary.lines.length === 1 ? "" : "s"}${
              accrued.length > 0 ? ` · ${accrued.length} accrued, not yet posted` : ""
            }`}
            actions={
              <span className="text-label text-ink-3">
                Total <span className="ml-[2px] text-card-title font-semibold text-ink tnum">{inr(billSoFar)}</span>
              </span>
            }
            bodyClassName="p-0"
          >
            {summary.lines.length === 0 && accrued.length === 0 ? (
              <EmptyState
                variant="line"
                title="Nothing has been charged on this encounter yet. Charges appear here as the billing desk posts them and as bed-days accrue against the stay."
              />
            ) : (
              <Table aria-label="Bill so far">
                <THead>
                  <TR>
                    <TH className="w-[44px]">#</TH>
                    <TH>Description</TH>
                    <TH className="w-[120px]">Category</TH>
                    <TH numeric className="w-[56px]">
                      Qty
                    </TH>
                    <TH numeric className="w-[96px]">
                      Rate
                    </TH>
                    <TH numeric className="w-[112px]">
                      Amount
                    </TH>
                  </TR>
                </THead>

                {groups.map((g) => {
                  const heading = (
                    <TR className={GROUP_ROW}>
                      <TD colSpan={5} className={cn(GROUP_CELL, "text-ink-2")}>
                        {g.category}
                        <span className={GROUP_NOTE}>
                          posted · {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </TD>
                      <TD numeric className="h-[32px] text-label font-semibold text-ink">
                        {inr(g.amount)}
                      </TD>
                    </TR>
                  );
                  // UI-52: consecutive room-rent days as one row each run. A
                  // reversed line and a reversal entry are never folded away.
                  const blocks = dayBlocks(g.lines, (l) => !reversed.has(l.id) && !reversing.has(l.id));
                  return (
                    <React.Fragment key={g.category}>
                      {blocks[0]?.kind === "run" && <TBody>{heading}</TBody>}
                      {blocks.map((b, bi) =>
                        b.kind === "lines" ? (
                          <TBody key={bi} className={bi > 0 ? "border-t border-line" : undefined}>
                            {bi === 0 && heading}
                            {b.items.map(postedRow)}
                          </TBody>
                        ) : (
                          <DayRunRows
                            key={bi}
                            id={`day-run-line-${b.run.items[0].id}`}
                            serial={`${serial.get(b.run.items[0].id)}-${serial.get(b.run.items[b.run.items.length - 1].id)}`}
                            label={b.run.label}
                            days={b.run.days}
                            cells={runCells(g.category, b.run, "font-semibold")}
                          >
                            {b.run.items.map(postedRow)}
                          </DayRunRows>
                        )
                      )}
                    </React.Fragment>
                  );
                })}

                {accrued.length > 0 &&
                  (() => {
                    const heading = (
                      <TR className="border-t border-warn-border bg-warn-soft/70 hover:bg-warn-soft/70">
                        <TD colSpan={5} className={cn(GROUP_CELL, "text-warn")}>
                          Accrued, not yet posted
                          <span className={GROUP_NOTE}>bed-days and orders the billing desk has still to post</span>
                        </TD>
                        <TD numeric className="h-[32px] text-label font-semibold text-warn">
                          {inr(accruedTotal)}
                        </TD>
                      </TR>
                    );
                    // UI-52, as for the posted lines: a stay's accruing days in runs.
                    const blocks = dayBlocks(accrued);
                    return (
                      <>
                        {blocks[0]?.kind === "run" && <TBody>{heading}</TBody>}
                        {blocks.map((b, bi) =>
                          b.kind === "lines" ? (
                            <TBody key={`accrued-${bi}`} className={bi > 0 ? "border-t border-line" : undefined}>
                              {bi === 0 && heading}
                              {b.items.map(accruedRow)}
                            </TBody>
                          ) : (
                            <DayRunRows
                              key={`accrued-${bi}`}
                              id={`day-run-accrued-${bi}`}
                              label={b.run.label}
                              days={b.run.days}
                              rowClassName="hover:bg-warn-soft/40"
                              cells={runCells(ROOM_RENT, b.run, "font-medium text-ink-2")}
                            >
                              {b.run.items.map(accruedRow)}
                            </DayRunRows>
                          )
                        )}
                      </>
                    );
                  })()}

                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD colSpan={5} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                      Bill so far
                    </TD>
                    <TD
                      numeric
                      className={cn("whitespace-nowrap font-semibold", FIGURE_SIZE.xs, cover.over && "text-warn")}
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
        <aside className="space-y-stack">
          <Panel
            className={cover.over ? "border-warn-border" : undefined}
            title="Sanction vs Bill"
            actions={pa ? <PreauthBadge status={pa.status} /> : null}
            bodyClassName="px-gutter-sm py-[16px] sm:px-gutter"
          >
            <StatValue
              label={cover.approved === null ? "Nothing sanctioned yet" : "Approved amount"}
              value={cover.approved === null ? "–" : inr(cover.approved)}
              tone={
                cover.approved === null
                  ? "muted"
                  : pa?.status === "partially_approved"
                    ? "warn"
                    : "ok"
              }
            />

            <div className="mt-[14px]">
              <CoverageBar approved={cover.approved} billed={billSoFar} />
              <div className="mt-[8px] flex items-baseline justify-between gap-[8px] text-[12px] leading-[16px] text-ink-3">
                <span>
                  Billed <span className="font-medium text-ink tnum">{inr(billSoFar)}</span>
                </span>
                <span className={cn("tnum", cover.over && "font-semibold text-warn")}>
                  {cover.approved === null
                    ? "No sanction to measure against"
                    : cover.over
                      ? `${cover.utilisation ?? 0}% of sanction`
                      : `${cover.utilisation ?? 0}% used`}
                </span>
              </div>
            </div>

            <div className="mt-[14px] border-t border-line pt-[6px]">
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
              <p className={cn(RAIL_NOTE, "flex gap-[6px] border-warn-border text-warn")}>
                <TriangleAlert size={14} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
                <span>
                  The stay has billed {inr(cover.excess)} beyond the {inr(cover.approved ?? 0)}{" "}
                  {payer.name} sanctioned. Seek an enhancement before discharge, or the excess falls
                  on the patient at settlement.
                </span>
              </p>
            )}
            {cover.approved === null && pa?.status === "rejected" && (
              <p className={cn(RAIL_NOTE, "border-critical-border text-critical")}>
                The request was rejected, so nothing on this stay is authorised. The whole bill of{" "}
                {inr(billSoFar)} is payable by the patient unless a fresh request is raised with the
                payer outside the system.
              </p>
            )}
            {!pa && (
              <p className={cn(RAIL_NOTE, "border-line text-ink-3")}>
                Nothing has been sought from {payer.name} on this admission. Raise the request
                against the working diagnosis to put a sanctioned amount behind the stay.
              </p>
            )}
          </Panel>

          {/* ── Terms the figures above obey ───────────────────────────────── */}
          <Panel title="Payer & Policy" bodyClassName={RAIL_BODY}>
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
          <Panel title={admission ? "Admission" : "Visit"} bodyClassName={RAIL_BODY}>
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
