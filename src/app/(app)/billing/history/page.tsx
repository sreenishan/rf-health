import Link from "next/link";
import { Files, Printer } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { getBilledEncounters } from "@/lib/billing";
import { inr } from "@/lib/money";
import { fmtDate } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { Figure } from "../_lib/figures";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Every bill this hospital has raised, newest first, each one re-printable. */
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
            Billable Encounters
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Bills raised" value={rows.length} />
          <Figure label="Gross billed" value={inr(gross)} size="xl" />
          <Figure label="Patient share" value={inr(patientShare)} />
          <Figure
            label="Balance payable"
            value={inr(due)}
            tone={due > 0 ? "warn" : "default"}
            note="collectable at the counter"
          />
          <Figure
            label="Advance in excess"
            value={inr(excess)}
            tone={excess > 0 ? "ok" : "default"}
            note={
              excessCount
                ? `on ${excessCount} bill${excessCount === 1 ? "" : "s"}, nothing to collect`
                : "none"
            }
          />
        </StatStrip>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Files size={28} strokeWidth={1.5} />}
            title="No bills raised yet"
            message="A bill lands here the moment a clerk finalises one from the billing worklist. Everything already posted stays editable-free and re-printable from this list."
            action={
              <Link href="/billing" className={buttonVariants({ variant: "primary" })}>
                Go to billable encounters
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[136px]">Bill No.</TH>
                <TH>Patient / UHID</TH>
                <TH className="w-[90px]">Bill Date</TH>
                <TH className="w-[158px]">Payer</TH>
                <TH numeric className="w-[100px]">
                  Gross
                </TH>
                <TH numeric className="w-[120px]">
                  Patient Share
                </TH>
                <TH numeric className="w-[116px]">
                  Balance
                </TH>
                <TH className="w-[132px]">Settlement</TH>
                <TH className="w-[86px]" srLabel="Print" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => {
                const excessOnBill = r.balance < 0;
                return (
                  <TR key={r.encounterId}>
                    <TDCode className="whitespace-nowrap font-medium text-ink">
                      {/* The bill's own screen, where it can be voided and its
                          history read (UI-12); the print is beside it. */}
                      <Link
                        href={`/billing/${r.encounterId}`}
                        title="Open this bill: its charges, void and history"
                        className="text-accent hover:underline"
                      >
                        {r.billNo}
                      </Link>
                      <span className="mt-[3px] block">
                        <Badge tone="neutral">{r.type.toUpperCase()}</Badge>
                      </span>
                    </TDCode>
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
                    <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                      {fmtDate(r.billDate)}
                    </TD>
                    <TD className="whitespace-nowrap text-[12px] text-ink-2">{r.payerName}</TD>
                    <TD numeric className="text-[13.5px] font-medium">
                      {inr(r.gross)}
                    </TD>
                    <TD numeric className="text-[12.5px] text-ink-2">
                      {inr(r.patientShare)}
                    </TD>
                    {/* An over-paid advance is a credit, never a minus sign that
                        reads as a broken figure: it shows its own magnitude with
                        the accounting Cr marker beside it. */}
                    <TD
                      numeric
                      className={
                        excessOnBill
                          ? "text-[13.5px] font-semibold text-ok"
                          : r.balance > 0
                            ? "text-[14px] font-semibold"
                            : "text-[12.5px] text-ink-3"
                      }
                    >
                      {inr(Math.abs(r.balance))}
                      {excessOnBill && (
                        <span className="ml-1 text-[10.5px] font-semibold tracking-[0.04em] text-ok/80">
                          Cr
                        </span>
                      )}
                    </TD>
                    <TD>
                      {excessOnBill ? (
                        <Badge tone="ok" dot>
                          Advance in excess
                        </Badge>
                      ) : r.balance > 0 ? (
                        <Badge tone="warn" dot>
                          Balance payable
                        </Badge>
                      ) : (
                        <Badge tone="ok" dot>
                          Settled in full
                        </Badge>
                      )}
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
              <TR className="hover:bg-transparent">
                <TD
                  colSpan={4}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                >
                  Total across {rows.length} bill{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="text-[14px] font-semibold">
                  {inr(gross)}
                </TD>
                <TD numeric className="text-[12.5px] font-semibold text-ink-2">
                  {inr(patientShare)}
                </TD>
                <TD numeric className="text-[14px] font-semibold text-warn">
                  {inr(due)}
                </TD>
                <TD colSpan={2} className="text-[11px] text-ink-3">
                  {excess > 0 ? `${inr(excess)} held in excess advances` : "No excess advances"}
                </TD>
              </TR>
            </tfoot>
          </Table>
        )}
      </Panel>
    </>
  );
}
