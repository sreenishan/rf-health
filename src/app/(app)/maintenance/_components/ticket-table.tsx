import Link from "next/link";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_652, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { fmtDateTime } from "@/lib/utils";
import type { TicketRow } from "@/lib/maintenance-data";
import { PRIORITY_LABEL, PRIORITY_TONE, TICKET_KIND_LABEL, TICKET_STATUS_LABEL, TICKET_STATUS_TONE, fmtCost } from "@/lib/maintenance";

const S = STACK_652;
const ROW_ACTION =
  "-mr-[10px] inline-flex h-[30px] items-center whitespace-nowrap rounded-control px-[10px] text-label font-medium text-accent hover:bg-accent-soft pointer-coarse:h-[40px]";

/**
 * Maintenance tickets as a table that stacks into records on a narrow
 * screen: the ticket and its problem, the equipment, priority, status (with
 * who has it, or the cost once resolved) and when it was reported. `linked`:
 * each row opens the ticket's page (the maintenance team's screens); off on
 * Report a Fault, whose readers may not open them. `showEquipment` false on
 * an asset's own page.
 */
export function TicketTable({
  rows,
  label,
  linked = true,
  showEquipment = true,
}: {
  rows: TicketRow[];
  label: string;
  linked?: boolean;
  showEquipment?: boolean;
}) {
  return (
    <div className="@container">
      <Table role="table" aria-label={label} className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <TR role="row">
            <TH role="columnheader">Ticket</TH>
            {showEquipment && <TH role="columnheader">Equipment</TH>}
            <TH role="columnheader">Priority</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader">Reported</TH>
            {linked && <TH role="columnheader" srLabel="Actions" className="w-[1%] text-right" />}
          </TR>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((t) => (
            <TR key={t.id} role="row" data-ticket={t.id} className={S.row}>
              <td role="cell" className={stackCell(S, { full: true })}>
                {linked ? (
                  <Link href={`/maintenance/tickets/${t.id}`} className="font-medium text-ink hover:text-accent">
                    #{t.id} {TICKET_KIND_LABEL[t.kind]}
                  </Link>
                ) : (
                  <span className="font-medium text-ink">
                    #{t.id} {TICKET_KIND_LABEL[t.kind]}
                  </span>
                )}
                <span className="line-clamp-2 break-words text-caption text-ink-3">{t.problem}</span>
              </td>
              {showEquipment && (
                <td role="cell" data-label="Equipment" className={stackCell(S, { label: true }, "text-ink-2")}>
                  <span className="block break-words">{t.assetName}</span>
                  <span className="block text-caption text-ink-3">
                    {t.assetTag} · {t.department}
                  </span>
                </td>
              )}
              <td role="cell" data-label="Priority" className={stackCell(S, { label: true })}>
                <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY_LABEL[t.priority]}</Badge>
              </td>
              <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                <Badge tone={TICKET_STATUS_TONE[t.status]} dot>
                  {TICKET_STATUS_LABEL[t.status]}
                </Badge>
                {t.status === "resolved" ? (
                  <span className="mt-[4px] block text-caption text-ink-3">Cost {fmtCost(t.cost)}</span>
                ) : (
                  t.status !== "cancelled" && (
                    <span className="mt-[4px] block text-caption text-ink-3">{t.assignedToName ? `With ${t.assignedToName}` : "Not assigned yet"}</span>
                  )
                )}
              </td>
              <td role="cell" data-label="Reported" className={stackCell(S, { label: true }, "text-ink-2")}>
                {fmtDateTime(t.reportedAt)}
                <span className="block text-caption text-ink-3">by {t.reportedByName ?? "unknown"}</span>
              </td>
              {linked && (
                <td role="cell" className={stackCell(S, { end: true }, "@min-[652px]:w-[1%]")}>
                  <Link href={`/maintenance/tickets/${t.id}`} aria-label={`Open ticket ${t.id}`} className={ROW_ACTION}>
                    Open
                  </Link>
                </td>
              )}
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
