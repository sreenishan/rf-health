import Link from "next/link";
import { Boxes, CalendarClock, CalendarX, IndianRupee, Package, Pill, TrendingDown } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { receiveBatch } from "@/app/actions/pharmacy";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue } from "@/components/ui/stat";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  EXPIRY_WARNING_DAYS,
  earliestReceivableExpiry,
  loadStock,
  stockTotals,
  unitNoun,
  type StockDrug,
} from "../_lib/data";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { BatchBadge, DASH } from "../_lib/ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Stock on hand — the drug master with every batch under it.
 *
 * A pharmacy screen exists to surface two states, so both are carried all the
 * way up: what has fallen below its reorder level, and what is about to expire.
 * Everything else is quiet neutral text. Expired quantity is deliberately kept
 * out of "on hand": it cannot be issued, so counting it as stock would be a lie
 * the counter would discover at the worst possible moment.
 *
 * Presentation (Wave 5): the figures on the shared figure card; each drug's
 * line carries its form, strength and unit rate under its name (one identity
 * cell, as the worklists' UI-06), so the ledger is five columns and fits beside
 * the rail; batches sit indented under their drug. Test hooks kept: the
 * "Drug Master & Batches" and "Receive Batch" panels by heading, one tbody per
 * drug whose first cell starts with the drug's name, each batch row holding
 * "<batch> · exp <date>" and "<n> <units> on the shelf", and the Receive form's
 * names and labels.
 */
export default async function StockPage() {
  await requirePageAccess();
  await ensureSeeded();

  const now = new Date();
  const rows = await loadStock(now);
  const totals = stockTotals(rows);

  const attention = rows.filter(
    (r) => r.belowReorder || r.expiringQty > 0 || r.expiredQty > 0
  );

  const figures: FigureCardItem[] = [
    { label: "Stock items", value: totals.drugs, icon: Boxes },
    { label: "Units on hand", value: totals.units, icon: Package, note: "in-date stock only" },
    { label: "Stock value", value: inr(totals.value), icon: IndianRupee },
    {
      label: "Below reorder",
      value: totals.belowReorder,
      icon: TrendingDown,
      tone: totals.belowReorder > 0 ? "warn" : "ok",
      note: totals.outOfStock > 0 ? `${totals.outOfStock} at zero` : "none at zero",
    },
    {
      label: `Expiring ≤ ${EXPIRY_WARNING_DAYS}d`,
      value: totals.expiringBatches,
      icon: CalendarClock,
      tone: totals.expiringBatches > 0 ? "warn" : "ok",
      note: "batches",
    },
    {
      label: "Expired",
      value: totals.expiredBatches,
      icon: CalendarX,
      tone: totals.expiredBatches > 0 ? "critical" : "ok",
      note: "batches, not issuable",
    },
  ];

  return (
    <>
      <PageHeader
        title="Stock on Hand"
        subtitle={
          rows.length
            ? `Drug master and batch ledger · ${totals.drugs} items · expiry flagged ${EXPIRY_WARNING_DAYS} days ahead`
            : "No drug has been set up in the master yet"
        }
        actions={
          <Link href="/pharmacy" className={buttonVariants({ variant: "secondary" })}>
            <Pill size={14} strokeWidth={2} aria-hidden />
            Dispensing
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Stock summary" figures={figures} size="md" />}

      {/* UI-30: the rail sits beside the ledger from xl (1280px), so at 1440 the
          Receive Batch form and Needs Attention are in view beside the ledger,
          not under it. Below xl, Needs Attention comes first, above the ledger
          (the copy in the rail is hidden there), and Receive Batch follows the
          ledger. */}
      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {attention.length > 0 && (
          <div data-attention-first className="min-w-0 xl:hidden">
            <NeedsAttention rows={attention} now={now} />
          </div>
        )}

        {/* ── The ledger ───────────────────────────────────────────────────── */}
        <Panel
          className="min-w-0"
          title="Drug Master & Batches"
          note="batches listed nearest expiry first, the order they are issued in"
          bodyClassName="p-0"
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={<Boxes strokeWidth={1.75} />}
              title="The drug master is empty"
              message="Batches are received against a drug from the master, so nothing can be taken into the store until the master carries at least one item. It is maintained from Masters."
              action={
                <Link href="/pharmacy" className={buttonVariants({ variant: "primary" })}>
                  Back to dispensing
                </Link>
              }
            />
          ) : (
            <Table aria-label="Drug master and batches">
              <THead>
                <tr>
                  <TH className="min-w-[200px]">Drug / Batch</TH>
                  <TH numeric className="w-[1%]">
                    On Hand
                  </TH>
                  <TH numeric className="w-[1%]">
                    Reorder
                  </TH>
                  <TH numeric className="w-[1%]">
                    Value
                  </TH>
                  <TH className="w-[1%] min-w-[150px]">State</TH>
                </tr>
              </THead>

              {rows.map((r) => (
                <TBody key={r.drug.id}>
                  <TR
                    className={cn(
                      "border-t border-line-2",
                      r.outOfStock
                        ? "bg-critical-soft/50 hover:bg-critical-soft/60"
                        : r.belowReorder
                          ? "bg-warn-soft/50 hover:bg-warn-soft/60"
                          : "bg-surface-3/70 hover:bg-surface-3"
                    )}
                  >
                    <TD className="py-[10px]">
                      <span className="font-semibold text-ink">{r.drug.name}</span>
                      {r.drug.scheduleClass && (
                        <span className="ml-[6px] text-micro font-semibold uppercase tracking-[0.06em] text-ink-3">
                          {r.drug.scheduleClass}
                        </span>
                      )}
                      <span className={cn("mt-[2px] block", NOTE)}>
                        {r.drug.form}
                        {r.drug.strength ? ` · ${r.drug.strength}` : ""} ·{" "}
                        <span className="tnum">{inr(r.drug.unitRate)}</span> / {unitNoun(r.drug.form, 1)}
                      </span>
                    </TD>
                    <TD numeric>
                      <FigureValue
                        value={r.onHand}
                        size="xs"
                        tone={r.outOfStock ? "critical" : r.belowReorder ? "warn" : "default"}
                      />
                    </TD>
                    <TD numeric className="text-label text-ink-3">
                      {r.drug.reorderLevel}
                    </TD>
                    <TD numeric className="whitespace-nowrap text-label font-medium text-ink">
                      {inr(r.value)}
                    </TD>
                    <TD className="py-[10px]">
                      <span className="flex flex-wrap items-center gap-[4px]">
                        {r.outOfStock ? (
                          <StatusPill tone="critical">Out of stock</StatusPill>
                        ) : r.belowReorder ? (
                          <StatusPill tone="warn">Below reorder</StatusPill>
                        ) : (
                          <StatusPill tone="ok">Stocked</StatusPill>
                        )}
                        {r.expiredQty > 0 && (
                          <StatusPill tone="critical" dot={false}>
                            {r.expiredQty} expired
                          </StatusPill>
                        )}
                      </span>
                    </TD>
                  </TR>

                  {r.batches.length === 0 ? (
                    <TR>
                      <TD colSpan={5} className={cn("h-[36px] first:pl-[40px]", NOTE)}>
                        No batch has ever been received for this item.
                      </TD>
                    </TR>
                  ) : (
                    r.batches.map((b) => (
                      <TR key={b.id}>
                        <TD className="h-[44px] py-[6px] first:pl-[40px]">
                          <span className="tnum text-body-sm font-medium text-ink">{b.batchNo}</span>
                          <span className="tnum text-body-sm text-ink-3"> · exp {fmtDate(b.expiryAt)}</span>
                          <span className={cn("block", NOTE)}>
                            {b.qtyOnHand === 0
                              ? "fully issued"
                              : `${b.qtyOnHand} ${unitNoun(r.drug.form, b.qtyOnHand)} on the shelf`}
                          </span>
                        </TD>
                        <TD
                          numeric
                          className={cn(
                            "h-[44px] text-body-sm",
                            b.state === "expired" ? "text-critical line-through" : "text-ink"
                          )}
                        >
                          {b.qtyOnHand}
                        </TD>
                        <TD className="h-[44px]" />
                        <TD numeric className="h-[44px] whitespace-nowrap text-label text-ink-3">
                          {b.state === "expired" ? DASH : inr(b.qtyOnHand * r.drug.unitRate)}
                        </TD>
                        <TD className="h-[44px]">{b.qtyOnHand > 0 ? <BatchBadge batch={b} /> : null}</TD>
                      </TR>
                    ))
                  )}
                </TBody>
              ))}

              <tfoot className="border-t-2 border-ink">
                <tr>
                  <TD className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                    {totals.drugs} stock items
                  </TD>
                  <TD numeric>
                    <FigureValue value={totals.units} size="xs" />
                  </TD>
                  <TD />
                  <TD numeric className="whitespace-nowrap">
                    <FigureValue value={inr(totals.value)} size="xs" />
                  </TD>
                  <TD />
                </tr>
              </tfoot>
            </Table>
          )}
        </Panel>

        {/* ── Goods inward and the two flags ───────────────────────────────── */}
        <aside data-pharmacy-rail className="min-w-0 space-y-stack xl:sticky xl:top-[68px]">
          <Panel title="Receive Batch" bodyClassName="px-gutter-sm pb-[18px] pt-[16px] sm:px-gutter">
            {rows.length === 0 ? (
              <p className="text-body-sm text-ink-3">
                Nothing can be received until the drug master carries an item.
              </p>
            ) : (
              <form action={receiveBatch} className="space-y-[14px]">
                <NoImplicitSubmit />
                <SubmissionToken />
                {/* Nothing is chosen or dated for the storekeeper: the drug and
                    the expiry are read off the pack, and the server refuses a
                    batch without them or one that is not good beyond today. */}
                <div>
                  <Label htmlFor="receive-drug">Drug</Label>
                  <Select id="receive-drug" name="drugId" required defaultValue="">
                    <option value="" disabled>
                      Choose a drug…
                    </option>
                    {rows.map((r) => (
                      <option key={r.drug.id} value={r.drug.id}>
                        {r.drug.name}
                        {r.drug.strength ? ` ${r.drug.strength}` : ""} · {r.drug.form}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-[12px]">
                  <div className="min-w-0">
                    <Label htmlFor="receive-batch-no">Batch No.</Label>
                    <Input
                      id="receive-batch-no"
                      name="batchNo"
                      required
                      autoComplete="off"
                      placeholder="As printed on the pack"
                      className={cn("tnum", PROMPT_PLACEHOLDER)}
                    />
                  </div>
                  <div className="min-w-0">
                    <Label htmlFor="receive-quantity">Quantity</Label>
                    <Input
                      id="receive-quantity"
                      name="qty"
                      type="number"
                      min={1}
                      max={2147483647}
                      step={1}
                      required
                      className="tnum text-right"
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor="receive-expiry">Expiry</Label>
                  <Input
                    id="receive-expiry"
                    name="expiryAt"
                    type="date"
                    required
                    min={earliestReceivableExpiry(now)}
                    className="tnum"
                  />
                </div>
                <SubmitButton className="w-full">
                  Receive Into Store
                </SubmitButton>
                <p className="text-caption text-ink-3">
                  Stock only ever arrives this way and only ever leaves through an issue. Nothing
                  here is edited or written off.
                </p>
              </form>
            )}
          </Panel>

          {attention.length > 0 && (
            <div className="hidden xl:block">
              <NeedsAttention rows={attention} now={now} />
            </div>
          )}
        </aside>
      </div>
    </>
  );
}

/** The quiet caption line under a row's main fact. */
const NOTE = "text-caption text-ink-3";

/** The drugs below their reorder level or holding expiring or expired stock, one rail line each. */
function NeedsAttention({ rows, now }: { rows: StockDrug[]; now: Date }) {
  return (
    <Panel title="Needs Attention" note={<span className="tnum">{rows.length} items</span>} bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
      <RailList>
        {rows.map((r) => (
          <RailRow
            key={r.drug.id}
            wrap="label"
            label={r.drug.name}
            value={
              r.outOfStock
                ? "Out of stock"
                : r.belowReorder
                  ? `${r.onHand} left · reorder at ${r.drug.reorderLevel}`
                  : r.expiringQty > 0
                    ? `${r.expiringQty} expiring by ${fmtDate(r.nearestExpiry ?? now)}`
                    : `${r.expiredQty} expired`
            }
            tone={r.outOfStock || (r.expiredQty > 0 && !r.belowReorder && r.expiringQty === 0) ? "critical" : "warn"}
          />
        ))}
      </RailList>
    </Panel>
  );
}
