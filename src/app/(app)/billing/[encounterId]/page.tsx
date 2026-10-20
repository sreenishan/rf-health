import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CheckCircle2, Plus, Undo2 } from "lucide-react";
import { desc, eq } from "drizzle-orm";
import { appUser, billVoid, claim, db, first, type BillLine } from "@/lib/db";
import { auditEntries } from "@/lib/audit";
import { AuditTrail } from "@/components/audit-trail";
import {
  billNo,
  CONFIRM_SEPARATE_CONSULTATION,
  finalBillRefusal,
  getBillSummary,
  getBillingContext,
  getEncounterPrescriptions,
  getPendingCharges,
  groupLinesByCategory,
  missingConsultationTariff,
  reversalOpen,
  reversalsByLine,
  roomDifferentialPerDay,
  wardLabel,
  PHARMACY_QUICK_ADD,
  STATUS_BILLED,
  type LineReversal,
  type UnbilledItem,
} from "@/lib/billing";
import {
  addManualLine,
  generateFinalBill,
  postAllCharges,
  postCharge,
  reverseBillLine,
  voidBill,
} from "@/app/actions/billing";
import { BILL_CATEGORIES, REVERSAL_REASONS, VOID_REASONS } from "@/lib/constants";
import { bedDays, inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { BillLineDescription } from "@/components/bill-line-description";
import { Badge, StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Cap, Figure, LedgerRow, RailList, RailRow, SplitBar } from "../_lib/figures";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/**
 * §5.10 — charge posting.
 *
 * The screen is a work surface with an instrument beside it. On the left the
 * clerk works down two visually distinct states — items still to post, then the
 * ledger of what has been posted, grouped exactly as the printed bill groups it.
 * On the right, the money: the running gross, how it divides between payer and
 * patient as it accumulates, and the terms and stay facts that explain why.
 *
 * Nothing here computes money. Every figure comes from @/lib/billing, so a line
 * share always re-adds to the line amount and the lines always re-add to gross.
 */
export default async function PostChargesPage({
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

  const { encounter: enc, patient, consultant, payer, admission, ward } = ctx;
  // Outstanding items to post, and the visit consultation set aside when a
  // Consultation line on the bill may already charge it (see PendingCharges).
  const { outstanding: unbilled, possiblyCharged } = await getPendingCharges(encounterId);
  const summary = await getBillSummary(encounterId);
  const groups = groupLinesByCategory(summary.lines);
  const prescriptions = await getEncounterPrescriptions(encounterId);
  const isBilled = enc.status === STATUS_BILLED;
  // Earlier versions of this bill that were voided, newest first.
  const voids = await db
      .select({ id: billVoid.id, billNo: billVoid.billNo, gross: billVoid.gross, reason: billVoid.reason, voidedAt: billVoid.voidedAt, by: appUser.name })
      .from(billVoid)
      .leftJoin(appUser, eq(appUser.id, billVoid.voidedBy))
      .where(eq(billVoid.encounterId, encounterId))
      .orderBy(desc(billVoid.voidedAt));
  const claimFiled = !!(await db.select({ id: claim.id }).from(claim).where(eq(claim.encounterId, encounterId)).then(first));
  const billHistory = await auditEntries({ entity: "bill", entityId: encounterId });
  const hasLines = summary.lines.length > 0;
  // Null when the server would accept Generate Final Bill; otherwise the reason.
  const finalRefusal = finalBillRefusal(enc, unbilled.length, summary.lines.length, await missingConsultationTariff(enc));

  const unbilledTotal = unbilled.reduce((n, i) => n + i.amount, 0);
  // What Post All posts: every outstanding item but a day still running on an
  // open stay, which is listed at its ward so far and posted once it has ended.
  const postable = unbilled.filter((i) => !i.running);
  const runningDay = unbilled.some((i) => i.running);
  const isExcess = summary.balance < 0;
  const balance = Math.abs(summary.balance);

  // One continuous serial across the grouped ledger, so an on-screen line number
  // is the same number the final bill prints against that line.
  const serial = new Map(groups.flatMap((g) => g.lines).map((l, i) => [l.id, i + 1]));

  // Reversals (GAP-010): which lines were reversed, and which lines are the
  // reversal entries. While the bill is voided, every other line can be reversed.
  const { reversed, reversing } = reversalsByLine(summary.reversals);
  const canReverse = reversalOpen(enc.status, voids.length);
  const inForce = (l: BillLine) => !reversed.has(l.id) && !reversing.has(l.id);

  const roomDiffPerDay = ward ? roomDifferentialPerDay(ward.dailyRate, payer) : 0;
  const stayDays = admission
    ? bedDays(admission.admittedAt, admission.dischargedAt ?? new Date())
    : 0;

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/billing" className="hover:text-accent hover:underline">
            Billable Encounters
          </Link>
        }
        title="Post Charges"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} · Encounter #{enc.id}
            {isBilled && <> · Bill {billNo(enc.id)}</>}
          </>
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      {/* Two columns from xl, as every sibling work screen (UI-17): beside
          the 280px menu at 1024 a 320px rail left the work surface ~360px. */}
      <div
        data-bill-layout
        className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4"
      >
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="min-w-0 space-y-4">
          {isBilled ? (
            <>
              <Panel bodyClassName="px-[20px] py-[14px]">
                <p className="flex items-center gap-2 text-[12.5px] text-ink-2">
                  <CheckCircle2 size={15} strokeWidth={2} className="shrink-0 text-ok" />
                  Bill {billNo(enc.id)} was raised on {fmtDate(summary.billDate)}. Charges are final
                  and the bill stays re-printable from the bill history.
                </p>
              </Panel>
              <Panel title="Void This Bill">
                {claimFiled ? (
                  <p className="text-[13px] leading-[19px] text-ink-3">
                    An insurance claim has been filed against this bill, so it cannot be voided here.
                    Resolve the claim first.
                  </p>
                ) : (
                  <form action={voidBill}>
                    <input type="hidden" name="encounterId" value={enc.id} />
                    <p className="text-[13px] leading-[19px] text-ink-3">
                      Voiding keeps this bill on record, reopens the visit so charges can be
                      corrected, and the next final bill is issued as a revision of this number.
                    </p>
                    <div className="mt-[12px] flex flex-wrap items-end gap-[8px]">
                      <label className="min-w-[240px] flex-1">
                        <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Reason</span>
                        <Select name="reason" required defaultValue="">
                          <option value="" disabled>
                            Select a reason
                          </option>
                          {VOID_REASONS.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </Select>
                      </label>
                      <SubmitButton variant="danger">
                        <Ban size={15} strokeWidth={2} />
                        Void Bill
                      </SubmitButton>
                    </div>
                  </form>
                )}
              </Panel>
            </>
          ) : (
            <>
              {/* ── Work to do ─────────────────────────────────────────────── */}
              <Panel
                className="border-warn-border"
                title={
                  <div className="flex items-baseline gap-2">
                    <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
                      <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                      Unbilled Items
                    </h2>
                    <span className="text-[11px] text-ink-3">
                      {unbilled.length
                        ? `${unbilled.length} chargeable item${unbilled.length === 1 ? "" : "s"} not yet on the bill`
                        : "nothing outstanding"}
                    </span>
                  </div>
                }
                actions={
                  unbilled.length > 0 ? (
                    <>
                      <span className="tnum text-[13px] font-semibold text-warn">
                        {inr(unbilledTotal)}
                      </span>
                      {postable.length > 0 && (
                        <form action={postAllCharges}>
                          <SubmissionToken />
                          <input type="hidden" name="encounterId" value={encounterId} />
                          <SubmitButton size="sm">
                            Post All ({postable.length})
                          </SubmitButton>
                        </form>
                      )}
                    </>
                  ) : null
                }
                bodyClassName="p-0"
              >
                {unbilled.length === 0 && !possiblyCharged ? (
                  <EmptyState
                    icon={<CheckCircle2 size={28} strokeWidth={1.5} />}
                    title="Everything is posted"
                    message="No consultation, lab order, imaging study or bed-day is waiting to be billed. Add any pharmacy or procedure charge below, then generate the final bill."
                  />
                ) : unbilled.length === 0 ? null : (
                  <Table>
                    <THead className="bg-warn-soft [&_th]:border-warn-border">
                      <TR>
                        <TH>Description</TH>
                        <TH className="w-[104px]">Category</TH>
                        <TH numeric className="w-[52px]">
                          Qty
                        </TH>
                        <TH numeric className="w-[84px]">
                          Rate
                        </TH>
                        <TH numeric className="w-[100px]">
                          Amount
                        </TH>
                        <TH className="w-[74px]" />
                      </TR>
                    </THead>
                    <TBody>
                      {unbilled.map((item) => (
                        <TR
                          key={`${item.sourceKind}:${item.sourceId}`}
                          data-source={`${item.sourceKind}:${item.sourceId}`}
                          data-running={item.running ? "" : undefined}
                          className="hover:bg-warn-soft/50"
                        >
                          <TD className="text-ink">{item.description}</TD>
                          <TD className="text-[11.5px] text-ink-3">{item.category}</TD>
                          <TD numeric className="text-ink-2">
                            {item.qty}
                          </TD>
                          <TD numeric className="text-ink-2">
                            {inr(item.rate)}
                          </TD>
                          <TD numeric className="text-[14px] font-semibold">
                            {inr(item.amount)}
                          </TD>
                          <TD className="text-right">
                            {item.running ? (
                              // A day still running is not posted yet: see the note below the table.
                              <span className="text-[11.5px] text-ink-3">Running</span>
                            ) : (
                              <form action={postCharge}>
                                <SubmissionToken />
                                <input type="hidden" name="encounterId" value={encounterId} />
                                <input type="hidden" name="sourceKind" value={item.sourceKind} />
                                <input type="hidden" name="sourceId" value={item.sourceId} />
                                <SubmitButton variant="secondary" size="sm">
                                  Post
                                </SubmitButton>
                              </form>
                            )}
                          </TD>
                        </TR>
                      ))}
                    </TBody>
                    <tfoot>
                      <TR className="border-t border-warn-border bg-warn-soft/60 hover:bg-warn-soft/60">
                        <TD
                          colSpan={4}
                          className="h-9 text-right text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink-2"
                        >
                          Outstanding to post
                        </TD>
                        <TD numeric className="h-9 text-[14px] font-semibold text-warn">
                          {inr(unbilledTotal)}
                        </TD>
                        <TD />
                      </TR>
                    </tfoot>
                  </Table>
                )}
                {runningDay && (
                  <p data-running-note className="border-t border-line px-3 py-2.5 text-[12px] leading-[18px] text-ink-3">
                    The room rent of the day still running is shown at its ward so far and counted
                    in the running bill. It is posted once its 24 hours are up or the patient is
                    discharged, so a bed move later in that day is still charged right.
                  </p>
                )}
                {possiblyCharged && (
                  <PossiblyChargedConsultation
                    item={possiblyCharged}
                    encounterId={encounterId}
                    consultationLines={summary.lines.filter((l) => l.category === possiblyCharged.category && inForce(l))}
                    separated={unbilled.length > 0}
                  />
                )}
              </Panel>

              {/* ── The posting tool ───────────────────────────────────────── */}
              <Panel
                title={
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-[12px] font-semibold text-ink">Add Charge</h2>
                    <span className="text-[11px] text-ink-3">
                      pharmacy issues, procedures and nursing charges
                    </span>
                  </div>
                }
                bodyClassName="p-0"
              >
                {/* The row follows the panel's own width, not the window's
                    (UI-17): one line once the panel has room for it (680px,
                    so the description keeps room for its prompt), else the
                    description on its own line above two columns. */}
                <div className="@container">
                <form
                  action={addManualLine}
                  data-add-charge
                  className="grid grid-cols-2 items-end gap-2 px-3 py-2.5 @min-[680px]:grid-cols-[minmax(0,1fr)_140px_58px_104px_auto]"
                >
                  <SubmissionToken />
                  <input type="hidden" name="encounterId" value={encounterId} />
                  {/* Caption above control, as siblings — the same shape every
                      form in this app uses, at the density of a toolbar. */}
                  <div className="col-span-2 min-w-0 @min-[680px]:col-span-1">
                    <Cap htmlFor="add-charge-description">Description</Cap>
                    <Input
                      id="add-charge-description"
                      name="description"
                      required
                      autoComplete="off"
                      placeholder="What was issued or done"
                      className={PROMPT_PLACEHOLDER}
                    />
                  </div>
                  <div>
                    <Cap htmlFor="add-charge-category">Category</Cap>
                    {/* No category chosen for the clerk (UI-14). */}
                    <Select id="add-charge-category" name="category" defaultValue="" required>
                      <option value="" disabled>
                        Choose…
                      </option>
                      {BILL_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <Cap htmlFor="add-charge-qty">Qty</Cap>
                    <Input
                      id="add-charge-qty"
                      name="qty"
                      type="number"
                      min={1}
                      step={1}
                      defaultValue={1}
                      required
                      className="tnum text-right"
                    />
                  </div>
                  <div>
                    <Cap htmlFor="add-charge-rate">Rate ₹</Cap>
                    <Input
                      id="add-charge-rate"
                      name="rate"
                      type="number"
                      min={0}
                      step={1}
                      required
                      className="tnum text-right"
                    />
                  </div>
                  <SubmitButton>Add Charge</SubmitButton>
                </form>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 border-t border-line bg-surface-3 px-[20px] py-2">
                  <span className="microlabel mr-1">Quick issue</span>
                  {PHARMACY_QUICK_ADD.map((q) => (
                    <form key={q.description} action={addManualLine}>
                      <SubmissionToken />
                      <input type="hidden" name="encounterId" value={encounterId} />
                      <input type="hidden" name="description" value={q.description} />
                      <input type="hidden" name="category" value={q.category} />
                      <input type="hidden" name="qty" value={q.qty} />
                      <input type="hidden" name="rate" value={q.rate} />
                      <SubmitButton variant="secondary" size="sm">
                        <Plus size={11} strokeWidth={2.5} className="text-ink-3" />
                        {q.description}
                        <span className="tnum text-ink-3">
                          {q.qty} × {inr(q.rate)}
                        </span>
                      </SubmitButton>
                    </form>
                  ))}
                </div>
              </Panel>
            </>
          )}

          {/* ── Work done ──────────────────────────────────────────────────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Posted Charges</h2>
                <span className="text-[11px] text-ink-3">
                  {hasLines
                    ? `${summary.lines.length} line${summary.lines.length === 1 ? "" : "s"} in ${groups.length} categor${groups.length === 1 ? "y" : "ies"}`
                    : "nothing posted yet"}
                </span>
              </div>
            }
            actions={
              hasLines ? (
                <span className="text-[11px] text-ink-3">
                  Gross{" "}
                  <span className="tnum text-[13px] font-semibold text-ink">
                    {inr(summary.gross)}
                  </span>
                </span>
              ) : null
            }
            bodyClassName="p-0"
          >
            {hasLines && canReverse && (
              <p
                data-reversal-hint
                className="border-b border-line bg-surface-3 px-[20px] py-2 text-[12px] leading-[18px] text-ink-3"
              >
                This bill was voided, so a wrong charge can be reversed with a reason. The charge
                stays on the bill and a reversal entry of the same amount, negative, is added to
                it; the revised bill and any claim carry the net amount.
              </p>
            )}
            {!hasLines ? (
              <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
                Post the unbilled items above, or add a charge manually. Every posted line lands
                here with its payer and patient share, grouped the way the final bill prints it.
              </p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH className="w-[34px]">#</TH>
                    <TH>Description</TH>
                    <TH numeric className="w-[48px]">
                      Qty
                    </TH>
                    <TH numeric className="w-[84px]">
                      Rate
                    </TH>
                    <TH numeric className="w-[104px]">
                      Amount
                    </TH>
                    <TH numeric className="w-[100px]">
                      Payer
                    </TH>
                    <TH numeric className="w-[100px]">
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
                      <TD numeric className="h-7 text-[11.5px] text-ink-3">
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
                          <PostedLineDescription
                            line={l}
                            serial={serial}
                            reversedBy={reversed.get(l.id)}
                            reverses={reversing.get(l.id)}
                            reversible={canReverse && inForce(l)}
                          />
                        </TD>
                        <TD numeric className="text-ink-2">
                          {l.qty}
                        </TD>
                        <TD numeric className="text-[12px] text-ink-3">
                          {inr(l.rate)}
                        </TD>
                        <TD numeric className="text-[14px] font-semibold">
                          {inr(l.amount)}
                        </TD>
                        <TD numeric className="text-[12px] text-ink-2">
                          {inr(l.payerShare)}
                        </TD>
                        <TD numeric className="text-[12px] text-ink-2">
                          {inr(l.patientShare)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                ))}

                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD />
                    <TD className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink">
                      Gross Total
                    </TD>
                    <TD />
                    <TD />
                    <TD numeric className="text-[15px] font-semibold">
                      {inr(summary.gross)}
                    </TD>
                    <TD numeric className="text-[12.5px] font-semibold text-ink-2">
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

          {/* ── Prescriptions: clinical reference, never billed here ───────── */}
          <Panel
            title={
              <div className="flex items-baseline gap-2">
                <h2 className="text-[12px] font-semibold text-ink">Prescriptions</h2>
                <span className="text-[11px] text-ink-3">
                  advised by the consultant; medicines actually issued are billed as Pharmacy
                  lines
                </span>
              </div>
            }
            actions={<Badge tone="neutral">Not charged here</Badge>}
            bodyClassName="p-0"
          >
            {prescriptions.length === 0 ? (
              <p className="px-3 py-4 text-[12px] text-ink-3">
                No prescription was raised on this encounter.
              </p>
            ) : (
              <Table>
                <THead>
                  <TR>
                    <TH>Drug</TH>
                    <TH className="w-[86px]">Dose</TH>
                    <TH className="w-[150px]">Frequency</TH>
                    <TH className="w-[86px]">Duration</TH>
                    <TH numeric className="w-[56px]">
                      Qty
                    </TH>
                    <TH className="w-[110px]">Ordered</TH>
                  </TR>
                </THead>
                <TBody>
                  {prescriptions.map((p) => (
                    <TR key={p.id}>
                      <TD className="font-medium">{p.drugName}</TD>
                      <TD className="text-[12px] text-ink-2">{p.dose}</TD>
                      <TD className="text-[12px] text-ink-2">{p.frequency}</TD>
                      <TD className="text-[12px] text-ink-2">{p.duration}</TD>
                      <TD numeric className="text-ink-2">
                        {p.quantity}
                      </TD>
                      <TD className="tnum text-[12px] text-ink-3">{fmtDate(p.orderedAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </Panel>
        </div>

        {/* ── The instrument ───────────────────────────────────────────────── */}
        {/* Sticky only beside the work surface (xl), and below the sticky
            patient banner rather than under it: lower when the banner carries
            the red allergy strip. */}
        <aside
          data-bill-rail
          className="space-y-3 xl:sticky xl:top-[184px] xl:[body:has([data-allergy-banner])_&]:top-[218px]"
        >
          <Panel
            title={
              <h2 className="text-[12px] font-semibold text-ink">
                {isBilled ? "Final Bill" : "Running Total"}
              </h2>
            }
            actions={
              isBilled ? (
                <Badge tone="done" dot>
                  Billed
                </Badge>
              ) : unbilled.length > 0 ? (
                <Badge tone="warn" dot>
                  {unbilled.length} to post
                </Badge>
              ) : hasLines ? (
                <Badge tone="ok" dot>
                  All posted
                </Badge>
              ) : null
            }
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            <Figure label="Gross charges posted" value={inr(summary.gross)} size="xl" />
            {!isBilled && unbilled.length > 0 && (
              <p className="tnum mt-1.5 text-[11px] font-medium text-warn">
                + {inr(unbilledTotal)} waiting in {unbilled.length} unbilled item
                {unbilled.length === 1 ? "" : "s"}
              </p>
            )}

            {hasLines && (
              <div className="mt-3">
                <SplitBar payer={summary.payerTotal} patient={summary.patientTotal} />
                <div className="mt-1.5 flex items-baseline justify-between gap-2 text-[11px] text-ink-3">
                  <span>
                    Payer{" "}
                    <span className="tnum font-medium text-ink-2">{inr(summary.payerTotal)}</span>
                  </span>
                  <span>
                    Patient{" "}
                    <span className="tnum font-medium text-ink">{inr(summary.patientTotal)}</span>
                  </span>
                </div>
              </div>
            )}

            {hasLines && (
              <div className="mt-3 border-t border-line pt-1.5">
                <LedgerRow label="Gross charges" value={inr(summary.gross)} />
                {summary.payerTotal > 0 && (
                  <LedgerRow
                    label={`Less: covered by ${payer.name}`}
                    value={`− ${inr(summary.payerTotal)}`}
                  />
                )}
                <LedgerRow label="Patient share" value={inr(summary.patientTotal)} variant="sub" />
                {summary.roomDifferential > 0 && (
                  <LedgerRow
                    variant="note"
                    label="incl. room-rent differential"
                    value={inr(summary.roomDifferential)}
                  />
                )}
                {summary.advance > 0 && (
                  <LedgerRow label="Less: advance received" value={`− ${inr(summary.advance)}`} />
                )}
                <LedgerRow
                  variant="total"
                  label={isExcess ? "Excess Advance" : "Balance Payable"}
                  value={inr(balance)}
                />
                {isExcess && (
                  <p className="mt-1 text-[11px] leading-snug text-ink-3">
                    The advance held exceeds the patient share by this amount, so nothing is
                    collectable at the counter.
                  </p>
                )}
              </div>
            )}

            {isBilled ? (
              <Link
                href={`/print/bill/${encounterId}`}
                className={cn(buttonVariants({ variant: "primary" }), "mt-3 w-full")}
              >
                Open Final Bill
              </Link>
            ) : finalRefusal === null ? (
              <form action={generateFinalBill} className="mt-3">
                <input type="hidden" name="encounterId" value={encounterId} />
                <SubmitButton className="w-full">
                  Generate Final Bill
                </SubmitButton>
              </form>
            ) : (
              <p className="mt-3 border-t border-line pt-2 text-[11px] leading-snug text-ink-3">
                {finalRefusal}
              </p>
            )}
          </Panel>

          {/* ── Terms the figures above obey ───────────────────────────────── */}
          <Panel title="Payer & Terms" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Payer" value={payer.name} />
              <RailRow label="Policy no." value={ctx.policyNo ?? "–"} />
              <RailRow
                label="Patient co-pay"
                value={`${payer.copayPercent}%`}
                tone={payer.copayPercent >= 100 ? "default" : "warn"}
              />
              <RailRow
                label="Payer bears"
                value={payer.copayPercent >= 100 ? "Nil (self-pay)" : `${100 - payer.copayPercent}%`}
              />
              {payer.coveredRoomRate > 0 && (
                <RailRow label="Room rent covered" value={`${inr(payer.coveredRoomRate)} / day`} />
              )}
              {roomDiffPerDay > 0 && (
                <RailRow
                  label="Differential"
                  value={`${inr(roomDiffPerDay)} / day`}
                  tone="warn"
                />
              )}
            </RailList>
            {roomDiffPerDay > 0 && ward && (
              <p className="border-t border-line py-2 text-[11px] leading-relaxed text-warn">
                {wardLabel(ward)} is tariffed at {inr(ward.dailyRate)} a day against{" "}
                {inr(payer.coveredRoomRate)} covered, so {inr(roomDiffPerDay)} a day is patient-borne.
                {ctx.bedMoves > 0 && " Each day is charged at the ward of that day, so the days in other wards differ."}
              </p>
            )}
          </Panel>

          {/* ── Stay facts ─────────────────────────────────────────────────── */}
          <Panel title={admission ? "Admission" : "Visit"} bodyClassName="px-[20px] py-[4px]">
            <RailList>
              {admission ? (
                <>
                  <RailRow label="Admitted" value={fmtDateTime(admission.admittedAt)} />
                  <RailRow label="Discharged" value={fmtDateTime(admission.dischargedAt)} />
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
                    <RailRow
                      label="Bed moves"
                      value={`${ctx.bedMoves} · each day at its ward`}
                    />
                  )}
                  <RailRow
                    label="Advance held"
                    value={inr(admission.advanceAmount)}
                    tone={admission.advanceAmount > 0 ? "default" : "muted"}
                  />
                </>
              ) : (
                <>
                  <RailRow label="Visit date" value={fmtDateTime(enc.startedAt)} />
                  <RailRow label="Department" value={enc.department} />
                  <RailRow label="Consultant" value={consultant.name} />
                  <RailRow label="Encounter" value={`${enc.type.toUpperCase()} · #${enc.id}`} />
                </>
              )}
            </RailList>
          </Panel>
        </aside>
      </div>

      {(voids.length > 0 || billHistory.length > 0) && (
        <div className="mt-[20px] grid gap-[20px] xl:grid-cols-2">
          {voids.length > 0 && (
            <Panel title={`Voided Bills (${voids.length})`} bodyClassName="p-0">
              <Table density="compact">
                <THead>
                  <tr>
                    <TH>Bill No</TH>
                    <TH numeric>Total</TH>
                    <TH>Reason</TH>
                    <TH>Voided</TH>
                  </tr>
                </THead>
                <TBody>
                  {voids.map((v) => (
                    <TR key={v.id}>
                      <TD className="font-mono text-[12.5px] text-ink-2 line-through">{v.billNo}</TD>
                      <TD numeric>{inr(v.gross)}</TD>
                      <TD className="text-ink-2">{v.reason}</TD>
                      <TD className="whitespace-nowrap text-[12.5px] text-ink-3">
                        {fmtDateTime(v.voidedAt)} · {v.by ?? "unknown"}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Panel>
          )}
          <Panel title="Bill History" bodyClassName="p-0">
            <AuditTrail entries={billHistory} showEntity={false} empty="No changes to this bill." />
          </Panel>
        </div>
      )}
    </>
  );
}

/**
 * A posted line's description, with its reversal state (GAP-010, see
 * `BillLineDescription`): a reversed line says which entry reversed it, a
 * reversal entry says which line it reverses, why, who and when. Both stay on
 * the bill. While the bill is voided
 * (`reversible`), a line in force offers Reverse: a reason from the fixed list,
 * an optional note, and the confirming button. `reverseBillLine` re-checks
 * everything on the server.
 */
function PostedLineDescription({
  line,
  serial,
  reversedBy,
  reverses,
  reversible,
}: {
  line: BillLine;
  /** The on-screen line numbers, which the final bill prints too. */
  serial: Map<number, number>;
  /** The reversal of this line, when it was reversed. */
  reversedBy: LineReversal | undefined;
  /** The reversal this line is the entry of, when it is one. */
  reverses: LineReversal | undefined;
  reversible: boolean;
}) {
  return (
    <>
      <BillLineDescription line={line} serial={serial} reversedBy={reversedBy} reverses={reverses} />
      {reversible && (
        <details className="mt-1">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
            <Undo2 size={12} strokeWidth={2} />
            Reverse
          </summary>
          <form action={reverseBillLine} className="mt-1.5 flex flex-wrap items-end gap-2">
            <NoImplicitSubmit />
            <input type="hidden" name="encounterId" value={line.encounterId} />
            <input type="hidden" name="lineId" value={line.id} />
            <div className="min-w-[200px] flex-1">
              <Cap htmlFor={`reverse-${line.id}-reason`}>Reason</Cap>
              <Select
                id={`reverse-${line.id}-reason`}
                name="reason"
                required
                defaultValue=""
                className="h-[30px] text-[12.5px]"
              >
                <option value="" disabled>
                  Select a reason
                </option>
                {REVERSAL_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </Select>
            </div>
            <div className="min-w-[160px] flex-1">
              <Cap htmlFor={`reverse-${line.id}-note`}>Note (optional)</Cap>
              <Input
                id={`reverse-${line.id}-note`}
                name="note"
                maxLength={300}
                autoComplete="off"
                className="h-[30px] text-[12.5px]"
              />
            </div>
            <SubmitButton variant="danger" size="sm">
              Reverse Charge
            </SubmitButton>
          </form>
        </details>
      )}
    </>
  );
}

/**
 * The visit consultation when the bill already carries a Consultation line
 * (`possiblyCharged` in PendingCharges): flagged, with the lines that may
 * already charge it, and postable only with the box ticked that says it is a
 * separate consultation. `postCharge` refuses it without that box.
 */
function PossiblyChargedConsultation({
  item,
  encounterId,
  consultationLines,
  separated,
}: {
  item: UnbilledItem;
  encounterId: number;
  consultationLines: BillLine[];
  /** Outstanding items are listed above it. */
  separated: boolean;
}) {
  return (
    <div
      data-possibly-charged
      className={cn("px-[20px] py-[14px]", separated && "border-t border-warn-border")}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <p className="flex flex-wrap items-center gap-2 text-[13.5px] text-ink">
          <span className="font-medium">{item.description}</span>
          <Badge tone="warn">Possibly already charged</Badge>
        </p>
        <span className="tnum text-[14px] font-semibold text-ink-2">{inr(item.amount)}</span>
      </div>
      <p className="mt-[6px] text-[12px] leading-[18px] text-ink-3">
        This bill already has {consultationLines.length === 1 ? "a line" : "lines"} in category Consultation:{" "}
        {consultationLines.map((l) => `${l.description} (${inr(l.amount)})`).join(", ")}. It may already charge
        this visit&rsquo;s consultation, so this item is treated as charged: it is not counted as outstanding
        and does not hold up the final bill.{" "}
        {consultationLines.length === 1 ? "If that line is" : "If one of those lines is"} this visit&rsquo;s own{" "}
        {item.description} (for example added by hand while the tariff was missing), leave this item unposted.{" "}
        {consultationLines.length === 1
          ? "If it is a different consultation, such as a cross-consultation,"
          : "If they are all different consultations, such as cross-consultations,"}{" "}
        tick the box and post this one too.
      </p>
      <form action={postCharge} className="mt-[10px] flex flex-wrap items-center gap-x-4 gap-y-2">
        <SubmissionToken />
        <input type="hidden" name="encounterId" value={encounterId} />
        <input type="hidden" name="sourceKind" value={item.sourceKind} />
        <input type="hidden" name="sourceId" value={item.sourceId} />
        <label className="flex cursor-pointer items-start gap-[8px] text-[12.5px] text-ink-2">
          <input
            type="checkbox"
            name={CONFIRM_SEPARATE_CONSULTATION}
            value="yes"
            required
            className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
          />
          This is a separate consultation, not yet on the bill: charge it as well.
        </label>
        <SubmitButton variant="secondary" size="sm">
          Post Consultation
        </SubmitButton>
      </form>
    </div>
  );
}
