import Link from "next/link";
import { Banknote, ClipboardList, Files, IndianRupee, PiggyBank, Printer, ReceiptText, Wallet } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBilledEncounters } from "@/lib/billing";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Every bill this hospital has raised, newest first, each one re-printable.
 *
 * Laid out as the released worklists are (#20-#22): the totals on the shared
 * figure card, then one row per bill: the bill (its number, which opens the
 * bill's own screen, UI-12, and its date), one identity cell for the patient
 * (PatientCell, UI-06: the name opens the record, the visit type beside it, the
 * UHID and the payer under it), the amounts, and the settlement under the
 * balance it describes, so Print stays in view at 1024px.
 *
 * Test hooks: in each row the first link to /billing/<id> is the bill number
 * (its text exactly the number), a link to /patients/<id>, and the print link
 * named "Print bill <number>" to /print/bill/<id>.
 */
export default async function BillHistoryPage() {
  await requirePageAccess();
  await ensureSeeded();
  const rows = await getBilledEncounters();

  const gross = rows.reduce((n, r) => n + r.gross, 0);
  const patientShare = rows.reduce((n, r) => n + r.patientShare, 0);
  // A negative balance is an advance that over-covers the bill, not a debt —
  // the two are counted apart so neither ever nets the other away.
  const due = rows.reduce((n, r) => n + Math.max(0, r.balance), 0);
  const excess = rows.reduce((n, r) => n + Math.max(0, -r.balance), 0);
  const excessCount = rows.filter((r) => r.balance < 0).length;

  const figures: FigureCardItem[] = [
    { label: "Bills raised", value: rows.length, icon: ReceiptText },
    { label: "Gross billed", value: inr(gross), icon: IndianRupee },
    { label: "Patient share", value: inr(patientShare), icon: Wallet },
    {
      label: "Balance payable",
      value: inr(due),
      icon: Banknote,
      tone: due > 0 ? "warn" : "default",
      note: "collectable at the counter",
    },
    {
      label: "Advance in excess",
      value: inr(excess),
      icon: PiggyBank,
      tone: excess > 0 ? "ok" : "default",
      note: excessCount
        ? `on ${excessCount} bill${excessCount === 1 ? "" : "s"}, nothing to collect`
        : "none",
    },
  ];

  return (
    <>
      <PageHeader
        title="Bill History"
        subtitle={
          rows.length
            ? "Every final bill raised at this hospital, newest first, each one re-printable"
            : "No bills raised yet"
        }
        actions={
          <Link href="/billing" className={buttonVariants({ variant: "secondary" })}>
            <ClipboardList size={14} strokeWidth={2} aria-hidden />
            Billable Encounters
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Bill history summary" figures={figures} size="md" />}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Files strokeWidth={1.75} />}
            title="No bills raised yet"
            message="A bill lands here the moment a clerk finalises one from the billing worklist. Everything already posted stays editable-free and re-printable from this list."
            action={
              <Link href="/billing" className={buttonVariants({ variant: "primary" })}>
                Go to billable encounters
              </Link>
            }
          />
        ) : (
          <Table aria-label="Bills raised">
            <THead>
              <tr>
                <TH className="w-[1%]">Bill No.</TH>
                <TH className="min-w-[210px]">Patient</TH>
                <TH numeric className="w-[1%]">
                  Gross
                </TH>
                <TH numeric className="w-[1%]">
                  Patient Share
                </TH>
                <TH numeric className="w-[1%]">
                  Balance
                </TH>
                <TH className="w-[1%]" srLabel="Print" />
              </tr>
            </THead>
            <TBody>
              {rows.map((r) => {
                const excessOnBill = r.balance < 0;
                return (
                  <TR key={r.encounterId}>
                    <TD className="whitespace-nowrap py-[10px]">
                      {/* The bill's own screen, where it can be voided and its
                          history read (UI-12); the print is at the row's end. */}
                      <Link
                        href={`/billing/${r.encounterId}`}
                        title="Open this bill: its charges, void and history"
                        className="font-mono text-label font-medium tnum text-accent underline-offset-2 hover:underline"
                      >
                        {r.billNo}
                      </Link>
                      <span className="mt-[2px] block text-[12px] leading-[16px] tnum text-ink-3">
                        {fmtDate(r.billDate)}
                      </span>
                    </TD>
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
                    <TD numeric className="whitespace-nowrap font-medium">
                      {inr(r.gross)}
                    </TD>
                    <TD numeric className="whitespace-nowrap text-label text-ink-2">
                      {inr(r.patientShare)}
                    </TD>
                    {/* An over-paid advance is a credit, never a minus sign that
                        reads as a broken figure: it shows its own magnitude with
                        the accounting Cr marker beside it. The settlement says
                        the same in words under the amount. */}
                    <TD numeric className="whitespace-nowrap py-[10px]">
                      <span
                        className={
                          excessOnBill
                            ? "block font-semibold text-ok"
                            : r.balance > 0
                              ? "block font-semibold text-ink"
                              : "block text-label text-ink-3"
                        }
                      >
                        {inr(Math.abs(r.balance))}
                        {excessOnBill && <span className="ml-[3px] text-micro font-semibold text-ok">Cr</span>}
                      </span>
                      <span className="mt-[4px] flex justify-end">
                        {excessOnBill ? (
                          <StatusPill tone="ok">Advance in excess</StatusPill>
                        ) : r.balance > 0 ? (
                          <StatusPill tone="warn">Balance payable</StatusPill>
                        ) : (
                          <StatusPill tone="ok">Settled in full</StatusPill>
                        )}
                      </span>
                    </TD>
                    <TD className="text-right">
                      <Link
                        href={`/print/bill/${r.encounterId}`}
                        aria-label={`Print bill ${r.billNo}`}
                        className={buttonVariants({ variant: "secondary", size: "sm" })}
                      >
                        <Printer size={12} strokeWidth={2} aria-hidden className="text-ink-3" />
                        Print
                      </Link>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <tr>
                <TD colSpan={2} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                  Total across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="whitespace-nowrap font-semibold">
                  {inr(gross)}
                </TD>
                <TD numeric className="whitespace-nowrap text-label font-semibold text-ink-2">
                  {inr(patientShare)}
                </TD>
                <TD numeric className="py-[10px]">
                  <span className={cn("block whitespace-nowrap font-semibold", due > 0 && "text-warn")}>
                    {inr(due)}
                  </span>
                  <span className="mt-[2px] block text-[12px] leading-[16px] text-ink-3">
                    {excess > 0 ? `${inr(excess)} held in excess advances` : "No excess advances"}
                  </span>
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
