import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, Printer, Undo2 } from "lucide-react";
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
import { Badge, StatusBadge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { CardTitle } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { LedgerRow } from "@/components/ui/ledger-row";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { FIGURE_SIZE, FigureValue, StatValue } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { finalBillPrompt, voidBillPrompt } from "../_lib/confirm-prompts";
import { PayerPatientSplit } from "../_lib/figures";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/**
 * §5.10: charge posting.
 *
 * The screen is a work surface with an instrument beside it. On the left the
 * clerk works down two visually distinct states: items still to post, then the
 * ledger of what has been posted, grouped exactly as the printed bill groups it.
 * On the right, the money: the running gross, how it divides between payer and
 * patient as it accumulates, and the terms and stay facts that explain why.
 *
 * Nothing here computes money. Every figure comes from @/lib/billing, so a line
 * share always re-adds to the line amount and the lines always re-add to gross.
 *
 * Layout (Wave 6, the shared design system): the page heading (the app
 * header's breadcrumb is the one breadcrumb; the way back to the worklist is
 * the heading's action), the patient banner, then the work surface beside the
 * rail from 1280px (UI-17), one column below it. The panels carry the shared
 * titles with their basis beside them; the posted ledger reads in category
 * sections, each a band with its subtotals on the money columns; the rail is
 * the shared figure, payer split (Progress), settlement stack (LedgerRow) and
 * rail lists; the type is on the tokens. On a raised bill the ledger comes
 * first and the rare, one-way Void sits under it.
 *
 * The two one-way commits, Generate Final Bill and Void Bill, ask once,
 * inline, before they act (owner decision D-43 A, ConfirmSubmit): the first
 * press shows the question with the figures on the screen, Confirm sends the
 * same form as before. Without script the button sends at once (a
 * convenience, not a guard); the server's own checks stand either way.
 */

/** A panel whose body is one short statement, or a statement and its one form. */
const NOTE_BODY = "px-gutter py-[16px]";
/** The rail lists: rows on the gutter, hairlines between them. */
const RAIL_BODY = "px-gutter py-[4px]";
/** A posted ledger's category band and the unbilled total: one compact row on the raised neutral ground. */
const BAND = "h-[34px]";

export default async function PostChargesPage({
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
  // The raised bill's number, shown in the heading and in the raised-bill note.
  const billNumber = isBilled ? await billNo(enc.id) : null;

  const unbilledTotal = unbilled.reduce((n, i) => n + i.amount, 0);
  // What Post All posts: every outstanding item but a day still running on an
  // open stay, which is listed at its ward so far and posted once it has ended.
  const postable = unbilled.filter((i) => !i.running);
  const runningDay = unbilled.some((i) => i.running);
  // Something on the work list wants the clerk: an outstanding item, or a
  // consultation that may already be charged.
  const attention = unbilled.length > 0 || !!possiblyCharged;
  const isExcess = summary.balance < 0;
  const balance = Math.abs(summary.balance);

  // One continuous serial across the grouped ledger, so an on-screen line number
  // is the same number the final bill prints against that line.
  const serial = new Map(groups.flatMap((g) => g.lines).map((l, i) => [l.id, i + 1]));

  // Reversals (GAP-010): which lines were reversed, and which lines are the
  // reversal entries. While the bill is voided, every other line can be reversed.
  const { reversed, reversing } = reversalsByLine(summary.reversals);
  // Void and reversal are the billing desk's alone (D-09: the administrator
  // is refused both).
  const canVoid = canAct(user.role, "voidBill");
  const canReverse = reversalOpen(enc.status, voids.length) && canAct(user.role, "reverseBillLine");
  const inForce = (l: BillLine) => !reversed.has(l.id) && !reversing.has(l.id);

  const roomDiffPerDay = ward ? roomDifferentialPerDay(ward.dailyRate, payer) : 0;
  const stayDays = admission
    ? bedDays(admission.admittedAt, admission.dischargedAt ?? new Date())
    : 0;

  return (
    <>
      <PageHeader
        title="Post Charges"
        subtitle={
          <>
            {enc.type.toUpperCase()} · {enc.department} · {consultant.name} · Encounter #{enc.id}
            {billNumber && <> · Bill {billNumber}</>}
          </>
        }
        actions={
          // Where the page breadcrumb used to be: the way back to the worklist.
          <Link href="/billing" className={buttonVariants({ variant: "ghost" })}>
            <ArrowLeft size={15} strokeWidth={2} aria-hidden />
            Back to Billable Encounters
          </Link>
        }
      />

      <PatientHeader patient={patient} right={<StatusBadge status={enc.status} />} />

      {/* Two columns from xl, as every sibling work screen (UI-17): beside
          the 280px menu at 1024 a 320px rail left the work surface ~360px. */}
      <div
        data-bill-layout
        className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        {/* ── Work surface ─────────────────────────────────────────────────── */}
        <div className="flex min-w-0 flex-col gap-stack">
          {isBilled ? (
            <div
              data-bill-raised
              className="flex items-start gap-[10px] rounded-card border border-ok-border bg-ok-soft px-gutter py-[14px] shadow-card"
            >
              <CheckCircle2 size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0 text-ok" />
              <p className="text-body-sm text-ink-2">
                Bill {billNumber} was raised on {fmtDate(summary.billDate)}. Charges are final
                and the bill stays re-printable from the bill history.
              </p>
            </div>
          ) : (
            <>
              {/* ── Work to do ─────────────────────────────────────────────── */}
              <Panel
                className={attention ? "border-warn-border" : undefined}
                title={
                  <div className="flex min-w-0 flex-1 basis-[200px] items-start gap-[10px]">
                    <span
                      aria-hidden
                      className={cn("mt-[6px] h-[8px] w-[8px] shrink-0 rounded-full", attention ? "bg-warn" : "bg-ok")}
                    />
                    <CardTitle
                      title="Unbilled Items"
                      note={
                        unbilled.length
                          ? `${unbilled.length} chargeable item${unbilled.length === 1 ? "" : "s"} not yet on the bill`
                          : "nothing outstanding"
                      }
                    />
                  </div>
                }
                actions={
                  unbilled.length > 0 ? (
                    <>
                      <FigureValue value={inr(unbilledTotal)} size="xs" tone="warn" />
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
                    variant="compact"
                    icon={<CheckCircle2 />}
                    title="Everything is posted"
                    message="No consultation, lab order, imaging study or bed-day is waiting to be billed. Add any pharmacy or procedure charge below, then generate the final bill."
                  />
                ) : unbilled.length === 0 ? null : (
                  <Table>
                    <THead className="bg-warn-soft [&_th]:border-warn-border">
                      <tr>
                        <TH>Description</TH>
                        <TH className="w-[108px]">Category</TH>
                        <TH numeric className="w-[56px]">
                          Qty
                        </TH>
                        <TH numeric className="w-[88px]">
                          Rate
                        </TH>
                        <TH numeric className="w-[104px]">
                          Amount
                        </TH>
                        <TH className="w-[78px]" srLabel="Post" />
                      </tr>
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
                          <TD className="text-caption text-ink-3">{item.category}</TD>
                          <TD numeric className="text-ink-2">
                            {item.qty}
                          </TD>
                          <TD numeric className="text-label text-ink-2">
                            {inr(item.rate)}
                          </TD>
                          <TD numeric className="font-semibold">
                            {inr(item.amount)}
                          </TD>
                          <TD className="text-right">
                            {item.running ? (
                              // A day still running is not posted yet: see the note below the table.
                              <span className="text-caption text-ink-3">Running</span>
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
                          className={cn(BAND, "text-right text-micro font-semibold uppercase tracking-[0.06em] text-ink-2")}
                        >
                          Outstanding to post
                        </TD>
                        <TD numeric className={cn(BAND, "font-semibold text-warn")}>
                          {inr(unbilledTotal)}
                        </TD>
                        <TD className={BAND} />
                      </TR>
                    </tfoot>
                  </Table>
                )}
                {runningDay && (
                  <p data-running-note className="border-t border-line px-gutter py-[10px] text-label text-ink-3">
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
                title="Add Charge"
                note="pharmacy issues, procedures and nursing charges"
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
                    className="grid grid-cols-2 items-end gap-[10px] px-gutter py-[16px] @min-[680px]:grid-cols-[minmax(0,1fr)_140px_58px_104px_auto]"
                  >
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="encounterId" value={encounterId} />
                    {/* Each caption is the shared Label, tied to its control by
                        htmlFor (UI-34), and sits straight above it. */}
                    <div className="col-span-2 min-w-0 @min-[680px]:col-span-1">
                      <Label htmlFor="add-charge-description">Description</Label>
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
                      <Label htmlFor="add-charge-category">Category</Label>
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
                      <Label htmlFor="add-charge-qty">Qty</Label>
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
                      <Label htmlFor="add-charge-rate">Rate ₹</Label>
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
                {/* No quick-issue chips (GAP-063, owner decision D-16 A): they
                    posted fixed prices that differed from the drug master and
                    moved no stock. A pharmacy charge is typed here or comes
                    from dispensing. */}
              </Panel>
            </>
          )}

          {/* ── Work done: the ledger, in the printed bill's sections ──────── */}
          <Panel
            title="Posted Charges"
            note={
              hasLines
                ? `${summary.lines.length} line${summary.lines.length === 1 ? "" : "s"} in ${groups.length} categor${groups.length === 1 ? "y" : "ies"}`
                : "nothing posted yet"
            }
            actions={
              hasLines ? (
                <span className="inline-flex items-baseline gap-[6px] text-label text-ink-3">
                  Gross <FigureValue value={inr(summary.gross)} size="xs" />
                </span>
              ) : null
            }
            bodyClassName="p-0"
          >
            {hasLines && canReverse && (
              <p
                data-reversal-hint
                className="border-b border-line bg-surface-3 px-gutter py-[10px] text-label text-ink-3"
              >
                This bill was voided, so a wrong charge can be reversed with a reason. The charge
                stays on the bill and a reversal entry of the same amount, negative, is added to
                it; the revised bill and any claim carry the net amount.
              </p>
            )}
            {!hasLines ? (
              <EmptyState
                variant="line"
                title="Post the unbilled items above, or add a charge manually. Every posted line lands here with its payer and patient share, grouped the way the final bill prints it."
              />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH className="w-[44px]">#</TH>
                    <TH>Description</TH>
                    <TH numeric className="w-[52px]">
                      Qty
                    </TH>
                    <TH numeric className="w-[88px]">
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
                  </tr>
                </THead>

                {groups.map((g) => (
                  <TBody key={g.category}>
                    {/* The category's band: its name and line count, and its
                        subtotals on the money columns, as the bill prints it. */}
                    <TR data-bill-section className="border-t border-line-2 bg-surface-3 hover:bg-surface-3">
                      <TD
                        colSpan={4}
                        className={cn(BAND, "text-micro font-semibold uppercase tracking-[0.06em] text-ink-2")}
                      >
                        {g.category}
                        <span className="ml-[8px] text-caption font-normal normal-case tracking-normal text-ink-3">
                          {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </TD>
                      <TD numeric className={cn(BAND, "text-label font-semibold text-ink")}>
                        {inr(g.amount)}
                      </TD>
                      <TD numeric className={cn(BAND, "text-caption text-ink-3")}>
                        {inr(g.payerShare)}
                      </TD>
                      <TD numeric className={cn(BAND, "text-caption text-ink-3")}>
                        {inr(g.patientShare)}
                      </TD>
                    </TR>

                    {g.lines.map((l) => (
                      <TR key={l.id} data-line-id={l.id}>
                        <TD className="tnum text-caption text-ink-3">{serial.get(l.id)}</TD>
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
                        <TD numeric className="text-label text-ink-3">
                          {inr(l.rate)}
                        </TD>
                        <TD numeric className="font-semibold">
                          {inr(l.amount)}
                        </TD>
                        <TD numeric className="text-label text-ink-2">
                          {inr(l.payerShare)}
                        </TD>
                        <TD numeric className="text-label text-ink-2">
                          {inr(l.patientShare)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                ))}

                <tfoot className="border-t-2 border-ink">
                  <TR className="hover:bg-transparent">
                    <TD />
                    <TD className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                      Gross Total
                    </TD>
                    <TD />
                    <TD />
                    <TD numeric className={cn(FIGURE_SIZE.xs, "font-semibold")}>
                      {inr(summary.gross)}
                    </TD>
                    <TD numeric className="text-label font-semibold text-ink-2">
                      {inr(summary.payerTotal)}
                    </TD>
                    <TD numeric className="text-label font-semibold text-ink-2">
                      {inr(summary.patientTotal)}
                    </TD>
                  </TR>
                </tfoot>
              </Table>
            )}
          </Panel>

          {/* ── The one-way correction, under the ledger it would reopen ───── */}
          {isBilled && billNumber && (
            <Panel title="Void This Bill" bodyClassName={NOTE_BODY}>
              {claimFiled ? (
                <p className="text-body-sm text-ink-3">
                  An insurance claim has been filed against this bill, so it cannot be voided here.
                  Resolve the claim first.
                </p>
              ) : !canVoid ? (
                <p className="text-body-sm text-ink-3">
                  A final bill is voided by the billing desk, with a reason; the visit then
                  reopens for billing and the next final bill is issued as a revision.
                </p>
              ) : (
                <form action={voidBill} data-void-bill-form>
                  <input type="hidden" name="encounterId" value={enc.id} />
                  <p className="text-body-sm text-ink-3">
                    Voiding keeps this bill on record, reopens the visit so charges can be
                    corrected, and the next final bill is issued as a revision of this number.
                  </p>
                  {/* The reason, then the button under it: the question that
                      the first press opens (D-43 A) has the row to itself. */}
                  <div className="mt-[14px] grid max-w-[420px] gap-[12px]">
                    <label className="min-w-0">
                      <span className="mb-[6px] block text-label font-medium text-ink-2">Reason</span>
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
                    <ConfirmSubmit
                      variant="danger"
                      prompt={voidBillPrompt({ billNo: billNumber, gross: summary.gross })}
                    >
                      <Ban size={15} strokeWidth={2} />
                      Void Bill
                    </ConfirmSubmit>
                  </div>
                </form>
              )}
            </Panel>
          )}

          {/* ── Prescriptions: clinical reference, never billed here ───────── */}
          <Panel
            title="Prescriptions"
            note="advised by the consultant; medicines actually issued are billed as Pharmacy lines"
            actions={<Badge tone="neutral">Not charged here</Badge>}
            bodyClassName="p-0"
          >
            {prescriptions.length === 0 ? (
              <EmptyState variant="line" title="No prescription was raised on this encounter." />
            ) : (
              <Table>
                <THead>
                  <tr>
                    <TH>Drug</TH>
                    <TH className="w-[88px]">Dose</TH>
                    <TH className="w-[150px]">Frequency</TH>
                    <TH className="w-[88px]">Duration</TH>
                    <TH numeric className="w-[56px]">
                      Qty
                    </TH>
                    <TH className="w-[110px]">Ordered</TH>
                  </tr>
                </THead>
                <TBody>
                  {prescriptions.map((p) => (
                    <TR key={p.id}>
                      <TD className="font-medium">{p.drugName}</TD>
                      <TD className="text-label text-ink-2">{p.dose}</TD>
                      <TD className="text-label text-ink-2">{p.frequency}</TD>
                      <TD className="text-label text-ink-2">{p.duration}</TD>
                      <TD numeric className="text-ink-2">
                        {p.quantity}
                      </TD>
                      <TD className="tnum text-label text-ink-3">{fmtDate(p.orderedAt)}</TD>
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
          className="flex min-w-0 flex-col gap-stack xl:sticky xl:top-[184px] xl:[body:has([data-allergy-banner])_&]:top-[218px]"
        >
          <Panel
            title={isBilled ? "Final Bill" : "Running Total"}
            actions={
              isBilled ? (
                <StatusPill tone="done">Billed</StatusPill>
              ) : unbilled.length > 0 ? (
                <StatusPill tone="warn">{unbilled.length} to post</StatusPill>
              ) : hasLines ? (
                <StatusPill tone="ok">All posted</StatusPill>
              ) : null
            }
            bodyClassName="p-0"
          >
            <div className="px-gutter py-[16px]">
              <StatValue
                label="Gross charges posted"
                value={inr(summary.gross)}
                size="lg"
                note={
                  !isBilled && unbilled.length > 0 ? (
                    <span className="tnum font-medium text-warn">
                      + {inr(unbilledTotal)} waiting in {unbilled.length} unbilled item
                      {unbilled.length === 1 ? "" : "s"}
                    </span>
                  ) : undefined
                }
              />

              {hasLines && (
                <PayerPatientSplit
                  className="mt-[16px]"
                  payer={summary.payerTotal}
                  patient={summary.patientTotal}
                  payerAmount={inr(summary.payerTotal)}
                  patientAmount={inr(summary.patientTotal)}
                />
              )}

              {hasLines && (
                <div data-settlement className="mt-[14px] border-t border-line pt-[6px]">
                  <LedgerRow label="Gross charges" value={inr(summary.gross)} />
                  {summary.payerTotal > 0 && (
                    <LedgerRow
                      variant="less"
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
                    <LedgerRow variant="less" label="Less: advance received" value={`− ${inr(summary.advance)}`} />
                  )}
                  <LedgerRow
                    variant="total"
                    label={isExcess ? "Excess Advance" : "Balance Payable"}
                    value={inr(balance)}
                  />
                  {isExcess && (
                    <p className="mt-[6px] text-caption text-ink-3">
                      The advance held exceeds the patient share by this amount, so nothing is
                      collectable at the counter.
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* The card's one action, on its own band: the bill, the way to
                raise it, or why it cannot be raised yet. */}
            <div className="border-t border-line bg-surface-3 px-gutter py-[14px]">
              {isBilled ? (
                <Link
                  href={`/print/bill/${encounterId}`}
                  className={cn(buttonVariants({ variant: "primary" }), "w-full")}
                >
                  <Printer size={15} strokeWidth={2} aria-hidden />
                  Open Final Bill
                </Link>
              ) : finalRefusal === null ? (
                // D-43 A: the first press asks, inline, with the figures above
                // ("Confirm" raises the bill); without script it raises at once.
                <form action={generateFinalBill} data-final-bill-form>
                  <input type="hidden" name="encounterId" value={encounterId} />
                  <ConfirmSubmit
                    prompt={finalBillPrompt({
                      gross: summary.gross,
                      lines: summary.lines.length,
                      balance,
                      excess: isExcess,
                    })}
                    buttonClassName="w-full"
                  >
                    Generate Final Bill
                  </ConfirmSubmit>
                </form>
              ) : (
                <p className="text-caption text-ink-3">{finalRefusal}</p>
              )}
            </div>
          </Panel>

          {/* ── Terms the figures above obey ───────────────────────────────── */}
          <Panel title="Payer & Terms" bodyClassName={RAIL_BODY}>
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
              <p className="border-t border-line py-[10px] text-caption text-warn">
                {wardLabel(ward)} is tariffed at {inr(ward.dailyRate)} a day against{" "}
                {inr(payer.coveredRoomRate)} covered, so {inr(roomDiffPerDay)} a day is patient-borne.
                {ctx.bedMoves > 0 && " Each day is charged at the ward of that day, so the days in other wards differ."}
              </p>
            )}
          </Panel>

          {/* ── Stay facts ─────────────────────────────────────────────────── */}
          <Panel title={admission ? "Admission" : "Visit"} bodyClassName={RAIL_BODY}>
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
        <div className="mt-stack grid items-start gap-stack xl:grid-cols-2">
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
                      <TD className="font-mono text-label text-ink-2 line-through">{v.billNo}</TD>
                      <TD numeric>{inr(v.gross)}</TD>
                      <TD className="text-ink-2">{v.reason}</TD>
                      <TD className="whitespace-nowrap text-label text-ink-3">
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
        <details className="mt-[4px]">
          <summary className="inline-flex cursor-pointer list-none items-center gap-[4px] rounded-chip text-label font-medium text-accent hover:underline">
            <Undo2 size={12} strokeWidth={2} aria-hidden />
            Reverse
          </summary>
          <form
            action={reverseBillLine}
            className="mt-[8px] flex flex-wrap items-end gap-[8px] rounded-control border border-line bg-surface-3 p-[10px]"
          >
            <NoImplicitSubmit />
            <input type="hidden" name="encounterId" value={line.encounterId} />
            <input type="hidden" name="lineId" value={line.id} />
            <div className="min-w-[200px] flex-1">
              <Label htmlFor={`reverse-${line.id}-reason`}>Reason</Label>
              <Select
                id={`reverse-${line.id}-reason`}
                name="reason"
                required
                defaultValue=""
                className="h-[30px] text-label"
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
              <Label htmlFor={`reverse-${line.id}-note`}>Note (optional)</Label>
              <Input
                id={`reverse-${line.id}-note`}
                name="note"
                maxLength={300}
                autoComplete="off"
                className="h-[30px] text-label"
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
      className={cn("px-gutter py-[14px]", separated && "border-t border-warn-border")}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-[16px] gap-y-[4px]">
        <p className="flex flex-wrap items-center gap-[8px] text-body text-ink">
          <span className="font-medium">{item.description}</span>
          <StatusPill tone="warn">Possibly already charged</StatusPill>
        </p>
        <FigureValue value={inr(item.amount)} size="xs" tone="muted" />
      </div>
      <p className="mt-[6px] text-label text-ink-3">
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
      <form action={postCharge} className="mt-[10px] flex flex-wrap items-center gap-x-[16px] gap-y-[8px]">
        <SubmissionToken />
        <input type="hidden" name="encounterId" value={encounterId} />
        <input type="hidden" name="sourceKind" value={item.sourceKind} />
        <input type="hidden" name="sourceId" value={item.sourceId} />
        <label className="flex cursor-pointer items-start gap-[8px] text-label text-ink-2">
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
