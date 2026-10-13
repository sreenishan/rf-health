import Link from "next/link";
import { Receipt } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBillableEncounters, getUnbilledItems } from "@/lib/billing";
import { inr } from "@/lib/money";
import { fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Figure } from "./_lib/figures";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.10 — the billing clerk's worklist. Discharged inpatients and consulted
 * outpatients, with what is still waiting to be posted on each and what it is
 * worth. The strip above the table is the desk's own position: how much work is
 * outstanding, and how much money is sitting un-invoiced behind it.
 */
export default async function BillingQueuePage() {
  await requirePageAccess();
  await ensureSeeded();

  const rows = await Promise.all((await getBillableEncounters()).map(async (r) => {
      const items = await getUnbilledItems(r.encounterId);
      return { ...r, unbilledAmount: items.reduce((n, i) => n + i.amount, 0) };
    }));

  const pendingItems = rows.reduce((n, r) => n + r.unbilledCount, 0);
  const pendingValue = rows.reduce((n, r) => n + r.unbilledAmount, 0);
  const postedValue = rows.reduce((n, r) => n + r.postedTotal, 0);
  const readyToBill = rows.filter((r) => r.unbilledCount === 0).length;

  return (
    <>
      <PageHeader
        title="Billable Encounters"
        subtitle={
          rows.length
            ? "Discharged inpatients and consulted outpatients waiting to be invoiced"
            : "Nothing waiting to be billed"
        }
        actions={
          <Link href="/billing/history" className={buttonVariants({ variant: "secondary" })}>
            Bill History
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Encounters open" value={rows.length} />
          <Figure
            label="Charges to post"
            value={pendingItems}
            tone={pendingItems > 0 ? "warn" : "default"}
            note={`across ${rows.length - readyToBill} encounter${rows.length - readyToBill === 1 ? "" : "s"}`}
          />
          <Figure
            label="Value to post"
            value={inr(pendingValue)}
            tone={pendingValue > 0 ? "warn" : "default"}
          />
          <Figure label="Posted, not yet billed" value={inr(postedValue)} />
          <Figure
            label="Fully posted"
            value={`${readyToBill} of ${rows.length}`}
            note="ready for a final bill"
          />
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Receipt size={28} strokeWidth={1.5} />}
            title="No encounters awaiting billing"
            message="Encounters appear here once an inpatient is discharged or an outpatient consultation is complete. Bills already raised stay available in the history."
            action={
              <Link href="/billing/history" className={buttonVariants({ variant: "primary" })}>
                View bill history
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient / UHID</TH>
                <TH className="w-[54px]">Type</TH>
                <TH className="w-[170px]">Consultant</TH>
                <TH className="w-[92px]">Closed</TH>
                <TH className="w-[158px]">Payer</TH>
                <TH className="w-[104px]">Status</TH>
                <TH numeric className="w-[92px]">
                  To Post
                </TH>
                <TH numeric className="w-[96px]">
                  Posted
                </TH>
                <TH className="w-[104px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.encounterId}>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/patients/${r.patientId}`}
                      className="font-medium hover:text-accent hover:underline"
                    >
                      {r.patientName}
                    </Link>
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {r.uhid}
                    </span>
                  </TD>
                  <TD>
                    <Badge tone="neutral">{r.type.toUpperCase()}</Badge>
                  </TD>
                  <TD className="whitespace-nowrap text-[12.5px] text-ink-2">
                    {r.consultantName}
                    <span className="block text-[11.5px] text-ink-3">{r.department}</span>
                  </TD>
                  <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                    {fmtDate(r.closedAt)}
                  </TD>
                  <TD className="whitespace-nowrap text-[12px] text-ink-2">{r.payerName}</TD>
                  <TD>
                    {r.unbilledCount > 0 ? (
                      <Badge tone="warn" dot>
                        {r.unbilledCount} to post
                      </Badge>
                    ) : (
                      <Badge tone="ok" dot>
                        All posted
                      </Badge>
                    )}
                  </TD>
                  <TD
                    numeric
                    className={
                      r.unbilledAmount > 0
                        ? "text-[13.5px] font-semibold text-warn"
                        : "text-[12px] text-ink-3"
                    }
                  >
                    {r.unbilledAmount > 0 ? inr(r.unbilledAmount) : "–"}
                  </TD>
                  <TD
                    numeric
                    className={
                      r.postedTotal > 0 ? "text-[13.5px] font-semibold" : "text-[12px] text-ink-3"
                    }
                  >
                    {r.postedTotal > 0 ? inr(r.postedTotal) : "–"}
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/billing/${r.encounterId}`}
                      className={buttonVariants({ variant: "primary", size: "sm" })}
                    >
                      Post Charges
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <TR className="hover:bg-transparent">
                <TD
                  colSpan={6}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                >
                  Total across {rows.length} encounter{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="text-[14px] font-semibold text-warn">
                  {inr(pendingValue)}
                </TD>
                <TD numeric className="text-[14px] font-semibold">
                  {inr(postedValue)}
                </TD>
                <TD />
              </TR>
            </tfoot>
          </Table>
        )}
      </Panel>
    </>
  );
}
