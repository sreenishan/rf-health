import Link from "next/link";
import { CircleCheck, ClipboardList, History, IndianRupee, ListPlus, Receipt, ReceiptText } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBillableEncounters } from "@/lib/billing";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { worklistAction } from "./_lib/worklist-action";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * §5.10 — the billing clerk's worklist. Discharged inpatients and consulted
 * outpatients, with what is still waiting to be posted on each and what it is
 * worth. The figures above the table are the desk's own position: how much work
 * is outstanding, and how much money is sitting un-invoiced behind it.
 *
 * Laid out as the released worklists are (#20-#22): the figures on the shared
 * figure card, then the worklist with one identity cell per row (PatientCell,
 * UI-06: the name opens the record, the visit type beside it, the UHID and the
 * payer under it), so the amounts and the row's action stay in view at 1024px.
 * Each row's state ("N to post" or "All posted") sits under its To Post amount.
 *
 * Oldest waiting first, by the Closed date (D-49, in getBillableEncounters).
 * Each row has one action, named for the next step and primary only where a
 * final bill is ready (D-49 / UI-40, ./_lib/worklist-action.ts).
 *
 * Test hooks: each row's links to /patients/<id> and /billing/<encounterId>;
 * `data-closed-at` on each row (its Closed instant, ISO); the summary's
 * "Encounters open" label followed by the row count.
 */
export default async function BillingQueuePage() {
  await requirePageAccess();
  await ensureSeeded();

  const rows = await getBillableEncounters();

  const pendingItems = rows.reduce((n, r) => n + r.unbilledCount, 0);
  const pendingValue = rows.reduce((n, r) => n + r.unbilledAmount, 0);
  const postedValue = rows.reduce((n, r) => n + r.postedTotal, 0);
  const readyToBill = rows.filter((r) => r.unbilledCount === 0).length;

  const figures: FigureCardItem[] = [
    { label: "Encounters open", value: rows.length, icon: ClipboardList },
    {
      label: "Charges to post",
      value: pendingItems,
      icon: ListPlus,
      tone: pendingItems > 0 ? "warn" : "default",
      note: `across ${rows.length - readyToBill} encounter${rows.length - readyToBill === 1 ? "" : "s"}`,
    },
    {
      label: "Value to post",
      value: inr(pendingValue),
      icon: IndianRupee,
      tone: pendingValue > 0 ? "warn" : "default",
    },
    { label: "Posted, not yet billed", value: inr(postedValue), icon: ReceiptText },
    {
      label: "Fully posted",
      value: `${readyToBill} of ${rows.length}`,
      icon: CircleCheck,
      note: "ready for a final bill",
    },
  ];

  return (
    <>
      <PageHeader
        title="Billable Encounters"
        subtitle={
          rows.length
            ? "Discharged inpatients and consulted outpatients waiting to be invoiced, oldest first"
            : "Nothing waiting to be billed"
        }
        actions={
          <Link href="/billing/history" className={buttonVariants({ variant: "secondary" })}>
            <History size={14} strokeWidth={2} aria-hidden />
            Bill History
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Billing summary" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Receipt strokeWidth={1.75} />}
            title="No encounters awaiting billing"
            message="Encounters appear here once an inpatient is discharged or an outpatient consultation is complete. Bills already raised stay available in the history."
            action={
              <Link href="/billing/history" className={buttonVariants({ variant: "primary" })}>
                View bill history
              </Link>
            }
          />
        ) : (
          <Table aria-label="Billable encounters">
            <THead>
              <tr>
                <TH className="min-w-[210px]">Patient</TH>
                <TH className="min-w-[150px]">Consultant</TH>
                <TH className="w-[1%]">Closed</TH>
                <TH numeric className="w-[1%]">
                  To Post
                </TH>
                <TH numeric className="w-[1%]">
                  Posted
                </TH>
                <TH className="w-[1%]" srLabel="Action" />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const action = worklistAction(r);
                return (
                  <TR key={r.encounterId} data-closed-at={r.closedAt.toISOString()}>
                    <TD className="py-[10px]">
                      {/* One identity cell (UI-06): the name opens the record, the
                          visit type beside it, the UHID and the payer under it. */}
                      <PatientCell
                        name={r.patientName}
                        href={`/patients/${r.patientId}`}
                        uhid={r.uhid}
                        meta={r.payerName}
                        trailing={<Badge tone="neutral">{r.type.toUpperCase()}</Badge>}
                      />
                    </TD>
                    <TD className="py-[10px] text-label text-ink-2">
                      {r.consultantName}
                      <span className="block text-[12px] leading-[16px] text-ink-3">{r.department}</span>
                    </TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDate(r.closedAt)}</TD>
                    <TD numeric className="whitespace-nowrap py-[10px]">
                      {r.unbilledAmount > 0 ? (
                        <span className="block font-semibold text-warn">{inr(r.unbilledAmount)}</span>
                      ) : (
                        <span className="block text-label text-ink-3">–</span>
                      )}
                      <span className="mt-[4px] flex justify-end">
                        {r.unbilledCount > 0 ? (
                          <StatusPill tone="warn">{r.unbilledCount} to post</StatusPill>
                        ) : (
                          <StatusPill tone="ok">All posted</StatusPill>
                        )}
                      </span>
                    </TD>
                    <TD
                      numeric
                      className={
                        r.postedTotal > 0 ? "whitespace-nowrap font-semibold" : "text-label text-ink-3"
                      }
                    >
                      {r.postedTotal > 0 ? inr(r.postedTotal) : "–"}
                    </TD>
                    <TD className="text-right">
                      <Link
                        href={`/billing/${r.encounterId}`}
                        className={buttonVariants({ variant: action.primary ? "primary" : "secondary", size: "sm" })}
                      >
                        {action.label}
                      </Link>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <tr>
                <TD colSpan={3} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                  Total across {rows.length} encounter{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className={cn("whitespace-nowrap font-semibold", pendingValue > 0 && "text-warn")}>
                  {inr(pendingValue)}
                </TD>
                <TD numeric className="whitespace-nowrap font-semibold">
                  {inr(postedValue)}
                </TD>
                <TD />
              </tr>
            </tfoot>
          </Table>
        )}
      </Panel>
    </>
  );
}
