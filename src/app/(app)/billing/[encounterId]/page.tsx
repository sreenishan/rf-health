import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CheckCircle2, Printer, Undo2 } from "lucide-react";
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
import { BackLink } from "@/components/back-link";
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
import { HeldName, RefUnits } from "@/components/nowrap-units";
import { FIGURE_SIZE, FigureValue, StatValue } from "@/components/ui/stat";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_560, STACK_550, STACK_550_FOOT, stackCell } from "@/components/ui/stacked-table";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { finalBillPrompt, voidBillPrompt } from "../_lib/confirm-prompts";
import { PayerPatientSplit } from "../_lib/figures";
import { requirePageAccess } from "@/lib/auth";
import { canSeeRecordClinical } from "@/lib/access";
import { canAct } from "@/lib/action-roles";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { visitPayments } from "@/lib/payments-data";
import { OPEN_DISCOUNT_REQUEST } from "@/lib/payments";
import { isClosedVisit } from "@/lib/visit-closure";
import { DiscountsPanel, PaymentsPanel } from "../_lib/payments-ui";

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
const BAND = "@min-[550px]:h-[34px]";

/**
 * The work tables (Unbilled Items, Posted Charges and Prescriptions) are tables from 550px of card (STACK_550):
 * beside the rail at 1280 (about 583px with a scrollbar, cells on 8px sides) and 1440 (about 743px), the full
 * width at 1024 and on a tablet. Their fixed figure columns gave way to columns as wide as their figures (`FIT`),
 * and the description wraps on a 120px floor (a word longer than that breaks inside it), so beside the rail at
 * 1280 Posted Charges needs at most about 570px with seven-figure amounts. On a phone they are small stacked records, the
 * description first, so the figures, the reversal and Post never go behind a sideways scroll; a band (a
 * category's subtotals, a total) is one wrapping line of captioned figures (STACK_550_FOOT). Same rows, cells,
 * forms and test hooks.
 */
const S = STACK_550;
const FOOT = STACK_550_FOOT;
/** A column as wide as its figures or its words (no fixed width), so the description takes the rest. */
const FIT = "w-[1%] whitespace-nowrap";
const cell = (className?: string, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums whitespace-nowrap @min-[550px]:text-right";
/** A band or total's cell that only the table draws (an empty column under the line numbers or the rates). */
const TABLE_ONLY = "hidden @min-[550px]:table-cell";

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
  // The prescriptions are clinical: not shown to, nor read for, the billing desk (stage 2, owner 13 Nov 2026).
  // The administrator, who reads every clinical screen, keeps them.
  const showsPrescriptions = canSeeRecordClinical(user.role);
  const prescriptions = showsPrescriptions ? await getEncounterPrescriptions(encounterId) : [];
  const isBilled = enc.status === STATUS_BILLED;
  // Earlier versions of this bill that were voided, newest first.
  const voids = await db
      .select({ id: billVoid.id, billNo: billVoid.billNo, gross: billVoid.gross, reason: billVoid.reason, voidedAt: billVoid.voidedAt, by: appUser.name })
      .from(billVoid)
      .leftJoin(appUser, eq(appUser.id, billVoid.voidedBy))
      .where(eq(billVoid.encounterId, encounterId))
      .orderBy(desc(billVoid.voidedAt), desc(billVoid.id));
  const claimFiled = !!(await db.select({ id: claim.id }).from(claim).where(eq(claim.encounterId, encounterId)).then(first));
  const billHistory = await auditEntries({ entity: "bill", entityId: encounterId });
  const hasLines = summary.lines.length > 0;
  // Receipts, refunds, discounts and discount requests (billing payments, 24 Nov 2026).
  const money = await visitPayments(encounterId);
  const openDiscount = money.requests.some((r) => r.status === "pending" || r.status === "approved");
  // Null when the server would accept Generate Final Bill; otherwise the reason
  // (an open discount request holds it up too, as generateFinalBill says).
  const finalRefusal =
    finalBillRefusal(enc, unbilled.length, summary.lines.length, await missingConsultationTariff(enc)) ??
    (openDiscount ? OPEN_DISCOUNT_REQUEST : null);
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
            {/* Each short fact is one unit, so a line never ends on "Dr.", "Encounter" or "Bill", and a no-break
                space before each dot keeps it at the end of a line, never the start of the next. */}
            {enc.type.toUpperCase()}
            {"\u00a0"}· {enc.department}
            {"\u00a0"}· <HeldName name={consultant.name} />
            {"\u00a0"}· <span className="whitespace-nowrap">Encounter #{enc.id}</span>
            {billNumber && (
              <>
                {"\u00a0"}· <span className="whitespace-nowrap">Bill {billNumber}</span>
              </>
            )}
          </>
        }
        actions={
          // Where the page breadcrumb used to be: the way back to the worklist.
          <BackLink href="/billing">Back to Billable Encounters</BackLink>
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
                  <div className="@container">
                  <Table role="table" aria-label="Unbilled items" className={S.table}>
                    <THead role="rowgroup" className={cn(S.head, "bg-warn-soft [&_th]:border-warn-border")}>
                      <tr role="row">
                        <TH role="columnheader">Description</TH>
                        <TH role="columnheader" className="w-[1%]">
                          Category
                        </TH>
                        <TH role="columnheader" numeric className={FIT}>
                          Qty
                        </TH>
                        <TH role="columnheader" numeric className={FIT}>
                          Rate
                        </TH>
                        <TH role="columnheader" numeric className={FIT}>
                          Amount
                        </TH>
                        <TH role="columnheader" className={FIT} srLabel="Post" />
                      </tr>
                    </THead>
                    <TBody role="rowgroup" className={S.body}>
                      {unbilled.map((item) => (
                        <TR
                          key={`${item.sourceKind}:${item.sourceId}`}
                          role="row"
                          data-source={`${item.sourceKind}:${item.sourceId}`}
                          data-running={item.running ? "" : undefined}
                          className={cn(S.row, "hover:bg-warn-soft/50")}
                        >
                          <td role="cell" className={cell("text-ink", { full: true })}>
                            {item.description}
                          </td>
                          <td role="cell" data-label="Category" className={cell("text-caption text-ink-3", { label: true })}>
                            {item.category}
                          </td>
                          <td role="cell" data-label="Qty" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                            {item.qty}
                          </td>
                          <td role="cell" data-label="Rate" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                            {inr(item.rate)}
                          </td>
                          <td role="cell" data-label="Amount" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                            {inr(item.amount)}
                          </td>
                          <td role="cell" className={cell(undefined, { end: true })}>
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
                          </td>
                        </TR>
                      ))}
                    </TBody>
                    <tfoot className="block @min-[550px]:table-footer-group">
                      <TR
                        role="row"
                        className={cn(FOOT.row, "border-t border-warn-border bg-warn-soft/60 hover:bg-warn-soft/60")}
                      >
                        <td
                          role="cell"
                          colSpan={4}
                          className={cn(FOOT.cell, FOOT.title, BAND, "text-ink-2 @min-[550px]:text-right")}
                        >
                          Outstanding to post
                        </td>
                        <td role="cell" className={cn(FOOT.cell, NUM, BAND, "font-semibold text-warn")}>
                          {inr(unbilledTotal)}
                        </td>
                        <td role="cell" className={cn(FOOT.cell, BAND, TABLE_ONLY)} />
                      </TR>
                    </tfoot>
                  </Table>
                  </div>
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
              <div className="@container">
              <Table role="table" aria-label="Posted charges" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader" className={FIT}>#</TH>
                    <TH role="columnheader" className="min-w-[120px]">
                      Description
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Qty
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Rate
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Amount
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Payer
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Patient
                    </TH>
                  </tr>
                </THead>

                {groups.map((g) => (
                  <TBody key={g.category} role="rowgroup" className={S.body}>
                    {/* The category's band: its name and line count, and its
                        subtotals on the money columns, as the bill prints it;
                        a stacked ledger's band is one line of captioned figures. */}
                    <TR
                      data-bill-section
                      role="row"
                      className={cn(FOOT.row, "border-t border-line-2 bg-surface-3 hover:bg-surface-3")}
                    >
                      <td role="cell" colSpan={4} className={cn(FOOT.cell, FOOT.title, BAND, "text-ink-2")}>
                        {g.category}
                        <span className="ml-[8px] text-caption font-normal normal-case tracking-normal text-ink-3">
                          {g.lines.length} line{g.lines.length === 1 ? "" : "s"}
                        </span>
                      </td>
                      <td
                        role="cell"
                        data-label="Amount"
                        className={cn(FOOT.cell, FOOT.figure, BAND, "text-label font-semibold text-ink")}
                      >
                        {inr(g.amount)}
                      </td>
                      <td role="cell" data-label="Payer" className={cn(FOOT.cell, FOOT.figure, BAND, "text-caption text-ink-3")}>
                        {inr(g.payerShare)}
                      </td>
                      <td
                        role="cell"
                        data-label="Patient"
                        className={cn(FOOT.cell, FOOT.figure, BAND, "text-caption text-ink-3")}
                      >
                        {inr(g.patientShare)}
                      </td>
                    </TR>

                    {g.lines.map((l) => (
                      <TR key={l.id} data-line-id={l.id} role="row" className={S.row}>
                        <td role="cell" data-label="#" className={cell("tnum text-caption text-ink-3", { label: true })}>
                          {serial.get(l.id)}
                        </td>
                        {/* The description leads a stacked record (order applies to the grid only). */}
                        <td role="cell" className={cell("order-first text-ink @min-[550px]:order-none", { full: true })}>
                          <PostedLineDescription
                            line={l}
                            serial={serial}
                            reversedBy={reversed.get(l.id)}
                            reverses={reversing.get(l.id)}
                            reversible={canReverse && inForce(l)}
                          />
                        </td>
                        <td role="cell" data-label="Qty" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                          {l.qty}
                        </td>
                        <td role="cell" data-label="Rate" className={cell(cn(NUM, "text-label text-ink-3"), { label: true })}>
                          {inr(l.rate)}
                        </td>
                        <td role="cell" data-label="Amount" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                          {inr(l.amount)}
                        </td>
                        <td role="cell" data-label="Payer" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                          {inr(l.payerShare)}
                        </td>
                        <td role="cell" data-label="Patient" className={cell(cn(NUM, "text-label text-ink-2"), { label: true })}>
                          {inr(l.patientShare)}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                ))}

                <tfoot className={FOOT.foot}>
                  <TR role="row" className={cn(FOOT.row, "hover:bg-transparent")}>
                    <td role="cell" className={cn(FOOT.cell, TABLE_ONLY)} />
                    <td role="cell" className={cn(FOOT.cell, FOOT.title)}>
                      Gross Total
                    </td>
                    <td role="cell" className={cn(FOOT.cell, TABLE_ONLY)} />
                    <td role="cell" className={cn(FOOT.cell, TABLE_ONLY)} />
                    <td
                      role="cell"
                      data-label="Amount"
                      className={cn(FOOT.cell, FOOT.figure, FIGURE_SIZE.xs, "font-semibold")}
                    >
                      {inr(summary.gross)}
                    </td>
                    <td
                      role="cell"
                      data-label="Payer"
                      className={cn(FOOT.cell, FOOT.figure, "text-label font-semibold text-ink-2")}
                    >
                      {inr(summary.payerTotal)}
                    </td>
                    <td
                      role="cell"
                      data-label="Patient"
                      className={cn(FOOT.cell, FOOT.figure, "text-label font-semibold text-ink-2")}
                    >
                      {inr(summary.patientTotal)}
                    </td>
                  </TR>
                </tfoot>
              </Table>
              </div>
            )}
          </Panel>

          {/* ── Discounts and money received (billing payments, 24 Nov 2026) ── */}
          <DiscountsPanel
            encounterId={encounterId}
            status={enc.status}
            closed={isClosedVisit(enc.status)}
            role={user.role}
            back={`/billing/${encounterId}`}
            summary={summary}
            discounts={money.discounts}
            requests={money.requests}
          />
          <PaymentsPanel
            encounterId={encounterId}
            status={enc.status}
            closed={isClosedVisit(enc.status)}
            role={user.role}
            back={`/billing/${encounterId}`}
            summary={summary}
            receipts={money.receipts}
            refunds={money.refunds}
          />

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

          {/* ── Prescriptions: clinical reference, never billed here; not for the billing desk ── */}
          {showsPrescriptions && (
          <Panel
            title="Prescriptions"
            note="advised by the consultant; medicines actually issued are billed as Pharmacy lines"
            actions={<Badge tone="neutral">Not charged here</Badge>}
            bodyClassName="p-0"
          >
            {prescriptions.length === 0 ? (
              <EmptyState variant="line" title="No prescription was raised on this encounter." />
            ) : (
              <div className="@container">
              <Table role="table" aria-label="Prescriptions on this encounter" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader">Drug</TH>
                    <TH role="columnheader">Dose</TH>
                    <TH role="columnheader">Frequency</TH>
                    <TH role="columnheader" className="w-[1%]">
                      Duration
                    </TH>
                    <TH role="columnheader" numeric className={FIT}>
                      Qty
                    </TH>
                    <TH role="columnheader" className={FIT}>
                      Ordered
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {prescriptions.map((p) => (
                    <TR key={p.id} role="row" className={S.row}>
                      <td role="cell" className={cell("font-medium", { full: true })}>
                        {p.drugName}
                      </td>
                      <td role="cell" data-label="Dose" className={cell("text-label text-ink-2", { label: true })}>
                        {p.dose}
                      </td>
                      <td role="cell" data-label="Frequency" className={cell("text-label text-ink-2", { label: true })}>
                        {p.frequency}
                      </td>
                      <td role="cell" data-label="Duration" className={cell("text-label text-ink-2", { label: true })}>
                        {p.duration}
                      </td>
                      <td role="cell" data-label="Qty" className={cell(cn(NUM, "text-ink-2"), { label: true })}>
                        {p.quantity}
                      </td>
                      <td role="cell" data-label="Ordered" className={cell("tnum whitespace-nowrap text-label text-ink-3", { label: true })}>
                        {fmtDate(p.orderedAt)}
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
              </div>
            )}
          </Panel>
          )}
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
                // The same Billed badge as the patient header's: one look for one status on the screen.
                <StatusBadge status={enc.status} />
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
                  <LedgerRow label="Patient share" value={inr(summary.patientTotal + summary.discounts)} variant="sub" />
                  {summary.roomDifferential > 0 && (
                    <LedgerRow
                      variant="note"
                      label="incl. room-rent differential"
                      value={inr(summary.roomDifferential)}
                    />
                  )}
                  {summary.discounts > 0 && (
                    <LedgerRow variant="less" label="Less: discount" value={`− ${inr(summary.discounts)}`} />
                  )}
                  {summary.advance > 0 && (
                    <LedgerRow
                      variant="less"
                      label="Less: advance (recorded at admission, before receipts)"
                      value={`− ${inr(summary.advance)}`}
                    />
                  )}
                  {summary.received > 0 && (
                    <LedgerRow variant="less" label="Less: received" value={`− ${inr(summary.received)}`} />
                  )}
                  {summary.refunded > 0 && <LedgerRow label="Add: refunded" value={`+ ${inr(summary.refunded)}`} />}
                  <LedgerRow
                    variant="total"
                    label={isExcess ? "Credit" : "Balance Due"}
                    value={inr(balance)}
                  />
                  {isExcess && (
                    <p className="mt-[6px] text-caption text-ink-3">
                      What the patient paid exceeds the patient share by this amount, so nothing is
                      collectable at the counter; refund it from Payments once the bill is final.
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
              <RailRow label="Policy no." breakAnywhere value={ctx.policyNo ? <RefUnits value={ctx.policyNo} /> : "–"} />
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
                  {/* The advance typed at admission before receipts existed (24 Nov 2026);
                      a stay admitted since takes its advance as a Deposit receipt. */}
                  {admission.advanceAmount > 0 && (
                    <RailRow label="Advance at admission" value={inr(admission.advanceAmount)} />
                  )}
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
        // Side by side from 2xl only: at 1280 and 1440 half the row (about 460 and 540px) would stack the voided
        // bills' table, so there it runs the full width with the bill's history under it.
        <div className="mt-stack grid items-start gap-stack 2xl:grid-cols-2">
          {voids.length > 0 && (
            <Panel title={`Voided Bills (${voids.length})`} bodyClassName="p-0">
              {/* About 520px (compact): a table from 560px of card, stacked records below it (STACK_560). */}
              <div className="@container">
                <Table density="compact" role="table" aria-label="Voided bills" className={STACK_560.table}>
                  <THead role="rowgroup" className={STACK_560.head}>
                    <tr role="row">
                      <TH role="columnheader">Bill No</TH>
                      <TH role="columnheader" numeric>
                        Total
                      </TH>
                      <TH role="columnheader">Reason</TH>
                      <TH role="columnheader">Voided</TH>
                    </tr>
                  </THead>
                  <TBody role="rowgroup" className={STACK_560.body}>
                    {voids.map((v) => (
                      <TR key={v.id} role="row" className={STACK_560.row}>
                        <td
                          role="cell"
                          data-label="Bill No"
                          className={stackCell(STACK_560, { label: true }, "font-mono text-label text-ink-2")}
                        >
                          {/* Struck through on its own span, so a stacked record's caption above it is not. */}
                          <span className="line-through">{v.billNo}</span>
                        </td>
                        <td
                          role="cell"
                          data-label="Total"
                          className={stackCell(STACK_560, { label: true }, "tnum tabular-nums @min-[560px]:text-right")}
                        >
                          {inr(v.gross)}
                        </td>
                        <td role="cell" data-label="Reason" className={stackCell(STACK_560, { label: true }, "text-ink-2")}>
                          {v.reason}
                        </td>
                        <td
                          role="cell"
                          data-label="Voided"
                          className={stackCell(STACK_560, { label: true }, "text-label text-ink-3 @min-[560px]:whitespace-nowrap")}
                        >
                          {fmtDateTime(v.voidedAt)} · {v.by ?? "unknown"}
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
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
