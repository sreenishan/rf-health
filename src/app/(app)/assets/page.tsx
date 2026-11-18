import Link from "next/link";
import { AlertTriangle, ArrowLeftRight, CalendarClock, PackagePlus, Warehouse, Wrench } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Card } from "@/components/ui/card";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { assetDepartments, assetList, assetSummary, type AssetStatusFilter } from "@/lib/asset-data";
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABEL,
  ASSET_CONDITION_LABEL,
  ASSET_CONDITION_TONE,
  ASSET_STATUSES,
  ASSET_STATUS_LABEL,
  ASSET_STATUS_TONE,
  ENDING_WITHIN_DAYS,
  TRANSFER_STATUS_LABEL,
  assetFlags,
  isAssetCategory,
  isAssetCondition,
  isAssetStatus,
} from "@/lib/assets";
import { AssetsTabs } from "./_components/assets-tabs";

export const dynamic = "force-dynamic";

const S = STACK_652;
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";
const CELL = "min-w-0 flex-1 basis-[150px] justify-between";

/**
 * Assets (hospital feedback step 5b, owner approval 18 Nov 2026): every
 * asset, filtered by department, category and status (those still held by
 * default), or only those needing attention. Each row is flagged when its
 * warranty or AMC ends within 30 days, or it needs repair. The administrator
 * and logins granted Assets (requirePageAccess opens it to exactly them).
 */
export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ department?: string; category?: string; status?: string; show?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const today = isoDate(new Date());
  const depts = await assetDepartments();
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const category = sp.category && isAssetCategory(sp.category) ? sp.category : undefined;
  const status: AssetStatusFilter = sp.status === "all" || (sp.status && isAssetStatus(sp.status)) ? (sp.status as AssetStatusFilter) : "current";
  const attention = sp.show === "attention";
  const [rows, summary] = await Promise.all([assetList({ departmentId, category, status, attention, today }), assetSummary(today)]);
  const filtered = !!departmentId || !!category || status !== "current" || attention;

  return (
    <>
      <PageHeader
        title="Assets"
        subtitle="Equipment and assets by department, with their condition, warranty and AMC"
        actions={
          <Link href="/assets/new" className={buttonVariants({ variant: "primary" })}>
            <PackagePlus size={15} strokeWidth={2} aria-hidden />
            Add Asset
          </Link>
        }
      />
      <AssetsTabs current="assets" openTransfers={summary.openTransfers} />

      <section aria-label="Assets summary" className="mb-[20px]">
        <Card as="div">
          <ul className="flex flex-wrap gap-px bg-line">
            <StatCell label="Assets Held" icon={<Warehouse strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.held} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Needs Repair" icon={<Wrench strokeWidth={2} />} iconClassName={summary.needsRepair ? "text-critical" : undefined} className={CELL}>
              <FigureValue value={summary.needsRepair} tone={summary.needsRepair ? "critical" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell
              label={`Warranty or AMC Ending (${ENDING_WITHIN_DAYS} days)`}
              icon={<CalendarClock strokeWidth={2} />}
              iconClassName={summary.endingSoon ? "text-warn" : undefined}
              className={CELL}
            >
              <FigureValue value={summary.endingSoon} tone={summary.endingSoon ? "warn" : "default"} className="mt-[6px]" />
            </StatCell>
            <StatCell label="Open Transfers" icon={<ArrowLeftRight strokeWidth={2} />} className={CELL}>
              <FigureValue value={summary.openTransfers} className="mt-[6px]" />
            </StatCell>
          </ul>
        </Card>
      </section>

      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="assets-department">Department</Label>
            <Select id="assets-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
              <option value="">All departments</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[180px]">
            <Label htmlFor="assets-category">Category</Label>
            <Select id="assets-category" name="category" defaultValue={category ?? ""}>
              <option value="">All categories</option>
              {ASSET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {ASSET_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </div>
          <div className="w-full sm:w-[170px]">
            <Label htmlFor="assets-status">Status</Label>
            <Select id="assets-status" name="status" defaultValue={status}>
              <option value="current">Held (not disposed)</option>
              {ASSET_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {ASSET_STATUS_LABEL[s]}
                </option>
              ))}
              <option value="all">All</option>
            </Select>
          </div>
          <div className="w-full sm:w-[190px]">
            <Label htmlFor="assets-show">Show</Label>
            <Select id="assets-show" name="show" defaultValue={attention ? "attention" : ""}>
              <option value="">Every asset</option>
              <option value="attention">Needs attention</option>
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && <ClearFiltersLink href="/assets" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "asset" : "assets"}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<Warehouse strokeWidth={1.75} />}
            title={filtered ? "No assets match these filters" : "No assets recorded yet"}
            message={
              filtered
                ? attention
                  ? "Nothing here needs attention: no warranty or AMC ends within 30 days and nothing needs repair."
                  : "Try another department, category or status."
                : "Add the first asset with Add Asset."
            }
          />
        ) : (
          <div className="@container">
            <Table role="table" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <TR role="row">
                  <TH role="columnheader">Asset</TH>
                  <TH role="columnheader">Department</TH>
                  <TH role="columnheader">Condition</TH>
                  <TH role="columnheader">Status</TH>
                  <TH role="columnheader">Attention</TH>
                  <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                </TR>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((r) => {
                  const flags = assetFlags(r, today);
                  return (
                    <TR key={r.id} role="row" className={S.row}>
                      <td role="cell" className={stackCell(S, { full: true })}>
                        <Link href={`/assets/${r.id}`} className="block font-medium text-ink hover:text-accent">
                          {r.name}
                        </Link>
                        <span className="block text-caption text-ink-3">
                          {r.assetTag} · {ASSET_CATEGORY_LABEL[r.category]}
                        </span>
                      </td>
                      <td role="cell" data-label="Department" className={stackCell(S, { label: true }, "text-ink-2")}>
                        {r.department}
                        {r.location && <span className="block text-caption text-ink-3">{r.location}</span>}
                      </td>
                      <td role="cell" data-label="Condition" className={stackCell(S, { label: true })}>
                        {isAssetCondition(r.condition) ? (
                          <Badge tone={ASSET_CONDITION_TONE[r.condition]} dot>
                            {ASSET_CONDITION_LABEL[r.condition]}
                          </Badge>
                        ) : (
                          r.condition
                        )}
                      </td>
                      <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                        <Badge tone={ASSET_STATUS_TONE[r.status]} dot>
                          {ASSET_STATUS_LABEL[r.status]}
                        </Badge>
                        {r.openTransferStatus && (
                          <span className="mt-[4px] block text-caption text-ink-3">Transfer: {TRANSFER_STATUS_LABEL[r.openTransferStatus]}</span>
                        )}
                      </td>
                      <td role="cell" data-label="Attention" className={stackCell(S, { label: true })}>
                        {flags.length === 0 ? (
                          <span className="text-ink-3">None</span>
                        ) : (
                          <span className="flex flex-wrap gap-[4px]">
                            {flags.map((f) => (
                              <Badge key={f.key} tone={f.tone} icon={<AlertTriangle />}>
                                {f.text}
                              </Badge>
                            ))}
                          </span>
                        )}
                      </td>
                      <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                        <Link href={`/assets/${r.id}`} aria-label={`Open ${r.assetTag} ${r.name}`} className={ROW_ACTION}>
                          Open
                        </Link>
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
