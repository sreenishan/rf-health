import Link from "next/link";
import { Boxes, CalendarClock, CalendarX, Layers, Search, TrendingDown } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { drugLabel, unitNoun } from "@/lib/drug-identity";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { EXPIRY_WARNING_DAYS, daysBetween } from "@/app/(app)/pharmacy/_lib/batches";
import {
  batchesNeedingAttention,
  drugForms,
  inventoryByDrug,
  wardStockBelowMinimum,
  type InventoryBatchRow,
  type InventoryDrugRow,
  type WardShortRow,
} from "@/lib/inventory-overview-data";

export const dynamic = "force-dynamic";

const PATH = "/inventory-overview";
const S = STACK_660;
const NOTE = "text-caption text-ink-3";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums whitespace-nowrap @min-[660px]:text-right";
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";

const VIEWS = ["stock", "near", "expired", "reorder", "ward"] as const;
type View = (typeof VIEWS)[number];

const VALUE_BASIS =
  "Values are quantity × the drug's unit rate, the selling rate. The system holds no purchase price, so this is not the cost of the stock.";

/**
 * Inventory Overview (hospital feedback step 5c, owner approval 18 Nov 2026,
 * design note section 2): a read-only view of the pharmacy store and the
 * wards' stock for management. Five figures (stock on hand in units and value,
 * batches near expiry, expired batches still on the shelf, drugs below their
 * reorder level, ward stock items below their minimum), each with its own
 * table, filtered by drug name and form (GET, nothing is written). The
 * administrator and logins granted Inventory Overview (requirePageAccess opens
 * it to exactly them, through MODULE_NAV). Pharmacy keeps its own Stock on
 * Hand screen, which this one links to only for those who may open it.
 */
export default async function InventoryOverviewPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; form?: string; view?: string }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const sp = await searchParams;
  const now = new Date();

  const forms = await drugForms();
  const q = sp.q?.trim().slice(0, 100) ?? "";
  const form = sp.form && forms.includes(sp.form) ? sp.form : "";
  const view: View = (VIEWS as readonly string[]).includes(sp.view ?? "") ? (sp.view as View) : "stock";
  const filter = { q: q || undefined, form: form || undefined };
  const filtered = !!q || !!form;

  const [drugs, attentionBatches, wardShort] = await Promise.all([
    inventoryByDrug(filter, now),
    batchesNeedingAttention(filter, now),
    wardStockBelowMinimum(filter),
  ]);
  const expired = attentionBatches.filter((b) => b.expiryAt < now);
  const near = attentionBatches.filter((b) => b.expiryAt >= now);
  const belowReorder = drugs.filter((d) => d.onHand < d.reorderLevel);

  const units = drugs.reduce((n, d) => n + d.onHand, 0);
  const value = drugs.reduce((n, d) => n + d.value, 0);
  const sumQty = (rows: InventoryBatchRow[]) => rows.reduce((n, b) => n + b.qtyOnHand, 0);
  const sumValue = (rows: InventoryBatchRow[]) => rows.reduce((n, b) => n + b.qtyOnHand * b.unitRate, 0);
  const outOfStock = drugs.filter((d) => d.onHand === 0).length;
  const shortWards = new Set(wardShort.map((w) => w.wardId)).size;

  const figures: FigureCardItem[] = [
    {
      label: "Stock on hand",
      value: inr(value),
      icon: Boxes,
      note: `${units.toLocaleString("en-IN")} units in date · ${drugs.length} ${drugs.length === 1 ? "item" : "items"}`,
    },
    {
      label: `Near expiry ≤ ${EXPIRY_WARNING_DAYS}d`,
      value: near.length,
      icon: CalendarClock,
      tone: near.length > 0 ? "warn" : "ok",
      note: near.length ? `batches · ${sumQty(near).toLocaleString("en-IN")} units · ${inr(sumValue(near))}` : "batches",
    },
    {
      label: "Expired on shelf",
      value: expired.length,
      icon: CalendarX,
      tone: expired.length > 0 ? "critical" : "ok",
      note: expired.length ? `batches · ${sumQty(expired).toLocaleString("en-IN")} units · ${inr(sumValue(expired))}` : "batches",
    },
    {
      label: "Below reorder",
      value: belowReorder.length,
      icon: TrendingDown,
      tone: belowReorder.length > 0 ? "warn" : "ok",
      note: outOfStock > 0 ? `drugs · ${outOfStock} at zero` : "drugs · none at zero",
    },
    {
      label: "Ward below min.",
      value: wardShort.length,
      icon: Layers,
      tone: wardShort.length > 0 ? "warn" : "ok",
      note: wardShort.length ? `items · in ${shortWards} ${shortWards === 1 ? "ward" : "wards"}` : "items",
    },
  ];

  const href = (v: View) => {
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (form) p.set("form", form);
    if (v !== "stock") p.set("view", v);
    const s = p.toString();
    return s ? `${PATH}?${s}` : PATH;
  };
  const counts: Record<View, number> = {
    stock: drugs.length,
    near: near.length,
    expired: expired.length,
    reorder: belowReorder.length,
    ward: wardShort.length,
  };
  const VIEW_LABEL: Record<View, string> = {
    stock: "Stock on Hand",
    near: "Near Expiry",
    expired: "Expired",
    reorder: "Below Reorder",
    ward: "Ward Stock",
  };
  const clearHref = view === "stock" ? PATH : `${PATH}?view=${view}`;
  const canOpenStock = canAccess(user.role, "/pharmacy/stock");
  const canOpenWardStock = canAccess(user.role, "/ward-stock");

  return (
    <>
      <PageHeader
        title="Inventory Overview"
        subtitle="Pharmacy store and ward stock, read only. Values are at the selling rate (quantity × unit rate)."
        actions={
          canOpenStock ? (
            <Link href="/pharmacy/stock" className={buttonVariants({ variant: "secondary" })}>
              <Boxes size={14} strokeWidth={2} aria-hidden />
              Pharmacy Stock
            </Link>
          ) : undefined
        }
      />

      <FigureCard label="Inventory summary" figures={figures} size="md" />

      <SegmentedNav
        label="Inventory tables"
        className="mb-[16px]"
        items={VIEWS.map((v) => ({ href: href(v), label: `${VIEW_LABEL[v]} (${counts[v]})`, current: v === view }))}
      />

      <Panel bodyClassName="p-0">
        <form method="get" action={PATH} className={FILTER_BAR}>
          {view !== "stock" && <input type="hidden" name="view" value={view} />}
          <div className="w-full sm:w-[260px]">
            <Label htmlFor="inventory-q">Drug name</Label>
            <div className="relative">
              <Search
                size={16}
                strokeWidth={2}
                aria-hidden
                className="pointer-events-none absolute left-[12px] top-1/2 -translate-y-1/2 text-ink-3"
              />
              <Input id="inventory-q" type="search" name="q" defaultValue={q} autoComplete="off" maxLength={100} className="pl-[36px]" />
            </div>
          </div>
          <div className="w-full sm:w-[180px]">
            <Label htmlFor="inventory-form">Form</Label>
            <Select id="inventory-form" name="form" defaultValue={form}>
              <option value="">All forms</option>
              {forms.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && counts[view] > 0 && <ClearFiltersLink href={clearHref} className="inline-flex h-[36px] items-center" />}
        </form>

        <p className={cn("border-b border-line px-gutter-sm py-[10px] sm:px-gutter", NOTE)}>{VALUE_BASIS}</p>

        {view === "stock" && <StockTable rows={drugs} filtered={filtered} clearHref={clearHref} units={units} value={value} />}
        {view === "near" && (
          <BatchTable
            rows={near}
            now={now}
            kind="near"
            empty={
              filtered
                ? `No batch of the drugs matching these filters expires in the next ${EXPIRY_WARNING_DAYS} days.`
                : `No batches expire in the next ${EXPIRY_WARNING_DAYS} days.`
            }
            filtered={filtered}
            clearHref={clearHref}
          />
        )}
        {view === "expired" && (
          <BatchTable
            rows={expired}
            now={now}
            kind="expired"
            empty={
              filtered
                ? "No expired stock of the drugs matching these filters is on the shelf."
                : "No expired stock is on the shelf: every expired batch has been fully issued or was never stocked."
            }
            filtered={filtered}
            clearHref={clearHref}
          />
        )}
        {view === "reorder" && <ReorderTable rows={belowReorder} filtered={filtered} clearHref={clearHref} />}
        {view === "ward" && <WardTable rows={wardShort} filtered={filtered} clearHref={clearHref} linkWards={canOpenWardStock} />}
      </Panel>
    </>
  );
}

/** The drug's name (with its strength) and, under it, its form and unit rate. */
function DrugCell({ d }: { d: { name: string; strength: string | null; form: string; unitRate?: number } }) {
  return (
    <>
      <span className="font-medium text-ink">{drugLabel(d)}</span>
      <span className={cn("mt-[2px] block", NOTE)}>
        {d.form}
        {d.unitRate !== undefined && (
          <>
            {" "}
            · <span className="tnum">{inr(d.unitRate)}</span> / {unitNoun(d.form, 1)}
          </>
        )}
      </span>
    </>
  );
}

function Empty({ title, message, filtered, clearHref }: { title: string; message?: string; filtered: boolean; clearHref: string }) {
  return (
    <EmptyState
      icon={<Boxes strokeWidth={1.75} />}
      title={title}
      message={message}
      action={
        filtered ? (
          <Link href={clearHref} className={buttonVariants({ variant: "secondary" })}>
            Clear Filters
          </Link>
        ) : undefined
      }
    />
  );
}

function StockTable({
  rows,
  filtered,
  clearHref,
  units,
  value,
}: {
  rows: InventoryDrugRow[];
  filtered: boolean;
  clearHref: string;
  units: number;
  value: number;
}) {
  if (rows.length === 0) {
    return filtered ? (
      <Empty title="No drugs match these filters" message="Try another name or form." filtered clearHref={clearHref} />
    ) : (
      <Empty title="The drug master is empty" message="Nothing is stocked until a drug is set up in Masters." filtered={false} clearHref={clearHref} />
    );
  }
  return (
    <div className="@container">
      <Table role="table" aria-label="Stock on hand by drug" className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Drug</TH>
            <TH role="columnheader" numeric className="w-[1%]">
              On Hand
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Value
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Reorder Level
            </TH>
            <TH role="columnheader" className="w-[1%]">
              State
            </TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((d) => (
            <TR key={d.id} role="row" className={S.row}>
              <td role="cell" className={stackCell(S, { full: true })}>
                <DrugCell d={d} />
              </td>
              <td role="cell" data-label="On Hand" className={stackCell(S, { label: true }, NUM)}>
                {d.onHand.toLocaleString("en-IN")} <span className="text-ink-3">{unitNoun(d.form, d.onHand)}</span>
              </td>
              <td role="cell" data-label="Value" className={stackCell(S, { label: true }, cn(NUM, "font-medium text-ink"))}>
                {inr(d.value)}
              </td>
              <td role="cell" data-label="Reorder Level" className={stackCell(S, { label: true }, cn(NUM, "text-ink-3"))}>
                {d.reorderLevel.toLocaleString("en-IN")}
              </td>
              <td role="cell" data-label="State" className={stackCell(S, { label: true })}>
                <span className="flex flex-wrap items-center gap-[4px]">
                  {d.onHand === 0 ? (
                    <StatusPill tone="critical">Out of stock</StatusPill>
                  ) : d.onHand < d.reorderLevel ? (
                    <StatusPill tone="warn">Below reorder</StatusPill>
                  ) : (
                    <StatusPill tone="ok">Stocked</StatusPill>
                  )}
                  {d.nearExpiryQty > 0 && (
                    <StatusPill tone="warn" dot={false}>
                      {d.nearExpiryQty} near expiry
                    </StatusPill>
                  )}
                  {d.expiredQty > 0 && (
                    <StatusPill tone="critical" dot={false}>
                      {d.expiredQty} expired
                    </StatusPill>
                  )}
                </span>
              </td>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className={cn("border-t border-line px-gutter-sm py-[12px] text-body-sm text-ink-2 sm:px-gutter")}>
        <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "item" : "items"} ·{" "}
        <span className="font-semibold text-ink tnum">{units.toLocaleString("en-IN")}</span> units in date ·{" "}
        <span className="font-semibold text-ink tnum">{inr(value)}</span> at the selling rate. Expired stock is not counted.
      </p>
    </div>
  );
}

function BatchTable({
  rows,
  now,
  kind,
  empty,
  filtered,
  clearHref,
}: {
  rows: InventoryBatchRow[];
  now: Date;
  kind: "near" | "expired";
  empty: string;
  filtered: boolean;
  clearHref: string;
}) {
  if (rows.length === 0) return <Empty title={empty} filtered={filtered} clearHref={clearHref} />;
  const label = kind === "near" ? "Batches near expiry" : "Expired batches still on the shelf";
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Drug</TH>
            <TH role="columnheader">Batch</TH>
            <TH role="columnheader">{kind === "near" ? "Expires" : "Expired"}</TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Quantity
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Value
            </TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((b) => {
            const days = daysBetween(now, b.expiryAt);
            return (
              <TR key={b.batchId} role="row" className={cn(S.row, kind === "expired" && S.critical)}>
                <td role="cell" className={stackCell(S, { full: true })}>
                  <DrugCell d={b} />
                </td>
                <td role="cell" data-label="Batch" className={stackCell(S, { label: true }, "tnum text-ink-2")}>
                  {b.batchNo}
                </td>
                <td role="cell" data-label={kind === "near" ? "Expires" : "Expired"} className={stackCell(S, { label: true })}>
                  <span className="tnum whitespace-nowrap text-ink">{fmtDate(b.expiryAt)}</span>
                  <span className={cn("block", kind === "near" ? "text-caption text-warn" : "text-caption text-critical")}>
                    {kind === "near"
                      ? days === 0
                        ? "today"
                        : `in ${days} ${days === 1 ? "day" : "days"}`
                      : `${-days} ${-days === 1 ? "day" : "days"} ago`}
                  </span>
                </td>
                <td role="cell" data-label="Quantity" className={stackCell(S, { label: true }, NUM)}>
                  {b.qtyOnHand.toLocaleString("en-IN")} <span className="text-ink-3">{unitNoun(b.form, b.qtyOnHand)}</span>
                </td>
                <td role="cell" data-label="Value" className={stackCell(S, { label: true }, cn(NUM, "font-medium text-ink"))}>
                  {inr(b.qtyOnHand * b.unitRate)}
                </td>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}

function ReorderTable({ rows, filtered, clearHref }: { rows: InventoryDrugRow[]; filtered: boolean; clearHref: string }) {
  if (rows.length === 0) {
    return (
      <Empty
        title={filtered ? "No drug matching these filters is below its reorder level" : "No drug is below its reorder level"}
        filtered={filtered}
        clearHref={clearHref}
      />
    );
  }
  return (
    <div className="@container">
      <Table role="table" aria-label="Drugs below their reorder level" className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Drug</TH>
            <TH role="columnheader" numeric className="w-[1%]">
              On Hand
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Reorder Level
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Short By
            </TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((d) => (
            <TR key={d.id} role="row" className={cn(S.row, d.onHand === 0 && S.critical)}>
              <td role="cell" className={stackCell(S, { full: true })}>
                <DrugCell d={d} />
              </td>
              <td
                role="cell"
                data-label="On Hand"
                className={stackCell(S, { label: true }, cn(NUM, d.onHand === 0 ? "font-medium text-critical" : "font-medium text-warn"))}
              >
                {d.onHand.toLocaleString("en-IN")} <span className="text-ink-3">{unitNoun(d.form, d.onHand)}</span>
              </td>
              <td role="cell" data-label="Reorder Level" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                {d.reorderLevel.toLocaleString("en-IN")}
              </td>
              <td role="cell" data-label="Short By" className={stackCell(S, { label: true }, cn(NUM, "text-ink"))}>
                {(d.reorderLevel - d.onHand).toLocaleString("en-IN")}
              </td>
            </TR>
          ))}
        </TBody>
      </Table>
      <p className={cn("border-t border-line px-gutter-sm py-[12px] sm:px-gutter", NOTE)}>
        On hand counts in-date stock only, as the pharmacy&apos;s own Stock on Hand does.
      </p>
    </div>
  );
}

function WardTable({
  rows,
  filtered,
  clearHref,
  linkWards,
}: {
  rows: WardShortRow[];
  filtered: boolean;
  clearHref: string;
  linkWards: boolean;
}) {
  if (rows.length === 0) {
    return (
      <Empty
        title={filtered ? "No ward stock item matching these filters is below its minimum" : "No ward stock item is below its minimum"}
        filtered={filtered}
        clearHref={clearHref}
      />
    );
  }
  return (
    <div className="@container">
      <Table role="table" aria-label="Ward stock below minimum" className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Ward</TH>
            <TH role="columnheader">Drug</TH>
            <TH role="columnheader" numeric className="w-[1%]">
              On Hand
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Minimum
            </TH>
            <TH role="columnheader" numeric className="w-[1%]">
              Short By
            </TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((w) => (
            <TR key={`${w.wardId}-${w.drugId}`} role="row" className={cn(S.row, w.qtyOnHand === 0 && S.critical)}>
              <td role="cell" className={stackCell(S, { full: true })}>
                {linkWards ? (
                  <Link href={`/ward-stock?ward=${w.wardId}`} className="font-medium text-ink hover:text-accent">
                    {w.ward}
                  </Link>
                ) : (
                  <span className="font-medium text-ink">{w.ward}</span>
                )}
              </td>
              <td role="cell" data-label="Drug" className={stackCell(S, { label: true })}>
                <DrugCell d={w} />
              </td>
              <td
                role="cell"
                data-label="On Hand"
                className={stackCell(S, { label: true }, cn(NUM, w.qtyOnHand === 0 ? "font-medium text-critical" : "font-medium text-warn"))}
              >
                {w.qtyOnHand.toLocaleString("en-IN")}
              </td>
              <td role="cell" data-label="Minimum" className={stackCell(S, { label: true }, cn(NUM, "text-ink-2"))}>
                {w.minLevel.toLocaleString("en-IN")}
              </td>
              <td role="cell" data-label="Short By" className={stackCell(S, { label: true }, cn(NUM, "text-ink"))}>
                {(w.minLevel - w.qtyOnHand).toLocaleString("en-IN")}
              </td>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
