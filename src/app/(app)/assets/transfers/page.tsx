import Link from "next/link";
import { ArrowLeftRight, ArrowRight } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Label, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { ClearFiltersLink } from "@/components/clear-filters-link";
import { requirePageAccess } from "@/lib/auth";
import { fmtDateTime } from "@/lib/utils";
import { isoDate } from "@/lib/scheduling";
import { assetDepartments, assetSummary, transferList, type TransferFilter } from "@/lib/asset-data";
import { ASSET_TRANSFER_STATUSES, TRANSFER_STATUS_LABEL, TRANSFER_STATUS_TONE, isTransferStatus } from "@/lib/assets";
import { AssetsTabs } from "../_components/assets-tabs";

export const dynamic = "force-dynamic";

const S = STACK_652;
const FILTER_BAR = "flex flex-wrap items-end gap-[12px] border-b border-line px-gutter-sm py-[14px] text-body-sm sm:px-gutter";
const TOTAL = "ml-auto inline-flex h-[36px] items-center gap-[4px] whitespace-nowrap text-ink-3";
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Asset transfers (hospital feedback step 5b, owner approval 18 Nov 2026):
 * the open ones (requested, or approved and on their way) by default, or any
 * status, for one department at either end. Each opens its asset, where the
 * next step is taken: approve or reject (the administrator or the head of
 * the receiving department), then receive (the receiving department).
 */
export default async function AssetTransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; department?: string }>;
}) {
  await requirePageAccess();
  const sp = await searchParams;
  const depts = await assetDepartments();
  const departmentId = depts.find((d) => String(d.id) === sp.department)?.id;
  const status: TransferFilter = sp.status === "all" || (sp.status && isTransferStatus(sp.status)) ? (sp.status as TransferFilter) : "open";
  const [rows, summary] = await Promise.all([transferList({ status, departmentId }), assetSummary(isoDate(new Date()))]);
  const filtered = !!departmentId || status !== "open";

  return (
    <>
      <PageHeader title="Assets" subtitle="Transfers between departments: requested, decided and received" />
      <AssetsTabs current="transfers" openTransfers={summary.openTransfers} />
      <Panel bodyClassName="p-0">
        <form method="get" className={FILTER_BAR}>
          <div className="w-full sm:w-[200px]">
            <Label htmlFor="transfers-status">Status</Label>
            <Select id="transfers-status" name="status" defaultValue={status}>
              <option value="open">Open</option>
              {ASSET_TRANSFER_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {TRANSFER_STATUS_LABEL[s]}
                </option>
              ))}
              <option value="all">All</option>
            </Select>
          </div>
          <div className="w-full sm:w-[220px]">
            <Label htmlFor="transfers-department">Department (from or to)</Label>
            <Select id="transfers-department" name="department" defaultValue={departmentId ? String(departmentId) : ""}>
              <option value="">All departments</option>
              {depts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.active ? "" : " (inactive)"}
                </option>
              ))}
            </Select>
          </div>
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>
            Apply
          </button>
          {filtered && <ClearFiltersLink href="/assets/transfers" className="inline-flex h-[36px] items-center" />}
          <span className={TOTAL}>
            <span className="font-semibold text-ink tnum">{rows.length}</span> {rows.length === 1 ? "transfer" : "transfers"}
          </span>
        </form>
        {rows.length === 0 ? (
          <EmptyState
            icon={<ArrowLeftRight strokeWidth={1.75} />}
            title={filtered ? "No transfers match these filters" : "No open transfers"}
            message={
              filtered
                ? "Try another status or department."
                : "Nothing is waiting for a decision or on its way. Request a transfer from an asset's page."
            }
          />
        ) : (
          <div className="@container">
            <Table role="table" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <TR role="row">
                  <TH role="columnheader">Asset</TH>
                  <TH role="columnheader">Move</TH>
                  <TH role="columnheader">Requested</TH>
                  <TH role="columnheader">Status</TH>
                  <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />
                </TR>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {rows.map((t) => (
                  <TR key={t.id} role="row" className={S.row}>
                    <td role="cell" className={stackCell(S, { full: true })}>
                      <Link href={`/assets/${t.assetId}`} className="block font-medium text-ink hover:text-accent">
                        {t.assetName}
                      </Link>
                      <span className="block text-caption text-ink-3">{t.assetTag}</span>
                    </td>
                    <td role="cell" data-label="Move" className={stackCell(S, { label: true }, "text-ink-2")}>
                      <span className="flex flex-wrap items-center gap-[6px]">
                        {t.fromDepartment}
                        <ArrowRight size={13} strokeWidth={2} aria-label="to" />
                        {t.toDepartment}
                      </span>
                      <span className="block break-words text-caption text-ink-3">{t.reason}</span>
                    </td>
                    <td role="cell" data-label="Requested" className={stackCell(S, { label: true }, "text-ink-2")}>
                      {fmtDateTime(t.requestedAt)}
                      <span className="block text-caption text-ink-3">by {t.requestedByName ?? "unknown"}</span>
                    </td>
                    <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                      <Badge tone={TRANSFER_STATUS_TONE[t.status]} dot>
                        {TRANSFER_STATUS_LABEL[t.status]}
                      </Badge>
                      {t.decidedAt && (
                        <span className="mt-[4px] block text-caption text-ink-3">
                          {t.status === "rejected" ? "Rejected" : "Approved"} by {t.decidedByName ?? "unknown"}
                        </span>
                      )}
                      {t.receivedAt && (
                        <span className="block text-caption text-ink-3">
                          Received {fmtDateTime(t.receivedAt)} by {t.receivedByName ?? "unknown"}
                        </span>
                      )}
                    </td>
                    <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                      <Link
                        href={`/assets/${t.assetId}${t.status === "requested" || t.status === "approved" ? "#transfer" : ""}`}
                        aria-label={`Open the transfer of ${t.assetTag} ${t.assetName}`}
                        className={ROW_ACTION}
                      >
                        Open
                      </Link>
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
