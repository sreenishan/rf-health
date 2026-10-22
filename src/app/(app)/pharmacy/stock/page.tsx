import Link from "next/link";
import { Boxes } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { receiveBatch } from "@/app/actions/pharmacy";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Label, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  EXPIRY_WARNING_DAYS,
  earliestReceivableExpiry,
  loadStock,
  stockTotals,
  unitNoun,
} from "../_lib/data";
import { BatchBadge, DASH, Figure, RailList, RailRow } from "../_lib/ui";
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
            Dispensing
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Stock items" value={totals.drugs} />
          <Figure label="Units on hand" value={totals.units} note="in-date stock only" />
          <Figure label="Stock value" value={inr(totals.value)} />
          <Figure
            label="Below reorder"
            value={totals.belowReorder}
            tone={totals.belowReorder > 0 ? "warn" : "ok"}
            note={totals.outOfStock > 0 ? `${totals.outOfStock} at zero` : "none at zero"}
          />
          <Figure
            label={`Expiring ≤ ${EXPIRY_WARNING_DAYS}d`}
            value={totals.expiringBatches}
            tone={totals.expiringBatches > 0 ? "warn" : "ok"}
            note="batches"
          />
          <Figure
            label="Expired"
            value={totals.expiredBatches}
            tone={totals.expiredBatches > 0 ? "critical" : "ok"}
            note="batches, not issuable"
          />
        </StatStrip>
      )}

      <div className="grid grid-cols-1 items-start gap-4 2xl:grid-cols-[minmax(0,1fr)_360px]">
        {/* ── The ledger ───────────────────────────────────────────────────── */}
        <Panel
          className="min-w-0"
          title={
            <div className="flex items-baseline gap-2">
              <h2 className="text-[12px] font-semibold text-ink">Drug Master & Batches</h2>
              <span className="text-[11px] text-ink-3">
                batches listed nearest expiry first, the order they are issued in
              </span>
            </div>
          }
          bodyClassName="p-0"
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={<Boxes size={28} strokeWidth={1.5} />}
              title="The drug master is empty"
              message="Batches are received against a drug from the master, so nothing can be taken into the store until the master carries at least one item. It is maintained from Masters."
              action={
                <Link href="/pharmacy" className={buttonVariants({ variant: "primary" })}>
                  Back to dispensing
                </Link>
              }
            />
          ) : (
            <Table>
              <THead>
                <TR>
                  <TH>Drug / Batch</TH>
                  <TH className="w-[92px]">Form</TH>
                  <TH className="w-[98px]">Strength</TH>
                  <TH numeric className="w-[76px]">
                    Rate
                  </TH>
                  <TH numeric className="w-[82px]">
                    On Hand
                  </TH>
                  <TH numeric className="w-[74px]">
                    Reorder
                  </TH>
                  <TH numeric className="w-[88px]">
                    Value
                  </TH>
                  <TH className="w-[164px]">State</TH>
                </TR>
              </THead>

              {rows.map((r) => (
                <TBody key={r.drug.id}>
                  <TR
                    className={
                      r.outOfStock
                        ? "border-t border-line-2 bg-critical-soft/50 hover:bg-critical-soft/60"
                        : r.belowReorder
                          ? "border-t border-line-2 bg-warn-soft/50 hover:bg-warn-soft/60"
                          : "border-t border-line-2 bg-surface-3/70 hover:bg-surface-3"
                    }
                  >
                    <TD className="font-medium">
                      {r.drug.name}
                      {r.drug.scheduleClass && (
                        <span className="ml-1.5 text-[10.5px] font-normal uppercase tracking-[0.06em] text-ink-3">
                          {r.drug.scheduleClass}
                        </span>
                      )}
                    </TD>
                    <TD className="text-[12px] text-ink-2">{r.drug.form}</TD>
                    <TD className="text-[12px] text-ink-2">{r.drug.strength ?? DASH}</TD>
                    <TD numeric className="text-[12px] text-ink-2">
                      {inr(r.drug.unitRate)}
                    </TD>
                    <TD
                      numeric
                      className={
                        r.outOfStock
                          ? "text-[14px] font-semibold text-critical"
                          : r.belowReorder
                            ? "text-[14px] font-semibold text-warn"
                            : "text-[14px] font-semibold"
                      }
                    >
                      {r.onHand}
                    </TD>
                    <TD numeric className="text-[12px] text-ink-3">
                      {r.drug.reorderLevel}
                    </TD>
                    <TD numeric className="text-[12.5px] font-medium">
                      {inr(r.value)}
                    </TD>
                    <TD>
                      <span className="flex flex-wrap items-center gap-1">
                        {r.outOfStock ? (
                          <Badge tone="critical" dot>
                            Out of stock
                          </Badge>
                        ) : r.belowReorder ? (
                          <Badge tone="warn" dot>
                            Below reorder
                          </Badge>
                        ) : (
                          <Badge tone="ok" dot>
                            Stocked
                          </Badge>
                        )}
                        {r.expiredQty > 0 && (
                          <Badge tone="critical">{r.expiredQty} expired</Badge>
                        )}
                      </span>
                    </TD>
                  </TR>

                  {r.batches.length === 0 ? (
                    <TR>
                      <TD colSpan={8} className="h-8 pl-6 text-[11.5px] text-ink-3">
                        No batch has ever been received for this item.
                      </TD>
                    </TR>
                  ) : (
                    r.batches.map((b) => (
                      <TR key={b.id}>
                        <TD className="h-9 pl-6 text-[12px] text-ink-2">
                          <span className="tnum font-medium text-ink">{b.batchNo}</span>
                          <span className="tnum text-ink-3"> · exp {fmtDate(b.expiryAt)}</span>
                        </TD>
                        <TD colSpan={3} className="h-9 text-[11.5px] text-ink-3">
                          {b.qtyOnHand === 0
                            ? "fully issued"
                            : `${b.qtyOnHand} ${unitNoun(r.drug.form, b.qtyOnHand)} on the shelf`}
                        </TD>
                        <TD
                          numeric
                          className={
                            b.state === "expired"
                              ? "h-9 text-[12.5px] text-critical line-through"
                              : "h-9 text-[12.5px] text-ink"
                          }
                        >
                          {b.qtyOnHand}
                        </TD>
                        <TD className="h-9" />
                        <TD numeric className="h-9 text-[12px] text-ink-3">
                          {b.state === "expired" ? DASH : inr(b.qtyOnHand * r.drug.unitRate)}
                        </TD>
                        <TD className="h-9">
                          {b.qtyOnHand > 0 ? <BatchBadge batch={b} /> : null}
                        </TD>
                      </TR>
                    ))
                  )}
                </TBody>
              ))}

              <tfoot className="border-t-2 border-ink">
                <TR className="hover:bg-transparent">
                  <TD
                    colSpan={4}
                    className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                  >
                    {totals.drugs} stock items
                  </TD>
                  <TD numeric className="text-[14px] font-semibold">
                    {totals.units}
                  </TD>
                  <TD />
                  <TD numeric className="text-[14px] font-semibold">
                    {inr(totals.value)}
                  </TD>
                  <TD />
                </TR>
              </tfoot>
            </Table>
          )}
        </Panel>

        {/* ── Goods inward and the two flags ───────────────────────────────── */}
        <aside className="sticky top-[68px] space-y-3">
          <Panel
            title={<h2 className="text-[12px] font-semibold text-ink">Receive Batch</h2>}
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            {rows.length === 0 ? (
              <p className="text-[11.5px] leading-relaxed text-ink-3">
                Nothing can be received until the drug master carries an item.
              </p>
            ) : (
              <form action={receiveBatch} className="space-y-2.5">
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
                <div className="grid grid-cols-2 gap-2">
                  <div>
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
                  <div>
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
                <p className="text-[11px] leading-snug text-ink-3">
                  Stock only ever arrives this way and only ever leaves through an issue. Nothing
                  here is edited or written off.
                </p>
              </form>
            )}
          </Panel>

          {attention.length > 0 && (
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Needs Attention</h2>}
              actions={
                <span className="tnum text-[11px] text-ink-3">{attention.length} items</span>
              }
              bodyClassName="px-[20px] py-[4px]"
            >
              <RailList>
                {attention.map((r) => (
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
          )}
        </aside>
      </div>
    </>
  );
}
