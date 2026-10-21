import Link from "next/link";
import { Boxes, Pill } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import {
  getDispensingWorklist,
  getRecentIssues,
  loadStock,
  stockTotals,
} from "./_lib/data";
import { Figure } from "./_lib/ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The dispensing counter's worklist: every encounter carrying a prescription
 * that is not yet fully issued, oldest order first, with what is still due on
 * each and what the shelf can actually cover.
 *
 * An encounter leaves this list the moment its last line goes out — the work
 * done stays visible underneath as the issue log, which is also where the link
 * between a medicine leaving the counter and a line landing on the patient's
 * bill is shown rather than asserted.
 */
export default async function DispensingWorklistPage() {
  const user = await requirePageAccess();
  // Dispensing is the pharmacy's: anyone else (the administrator, D-09) views the sheet.
  const dispenses = canAct(user.role, "dispenseLine");
  await ensureSeeded();

  const now = new Date();
  const rows = await getDispensingWorklist(now);
  const recent = await getRecentIssues(8);
  const totals = stockTotals((await loadStock(now)));

  const linesDue = rows.reduce((n, r) => n + r.linesOutstanding, 0);
  const unitsDue = rows.reduce((n, r) => n + r.qtyOutstanding, 0);
  const valueDue = rows.reduce((n, r) => n + r.valueOutstanding, 0);
  // Real stock-outs only: a line with no stock item chosen yet is not short of
  // stock, it is waiting for the pharmacist to say which item it is.
  const blocked = rows.reduce((n, r) => n + r.blockedLines, 0);
  const unmapped = rows.reduce((n, r) => n + r.unmappedLines, 0);
  const alerts = totals.belowReorder + totals.expiredBatches;

  return (
    <>
      <PageHeader
        title="Dispensing"
        subtitle={
          rows.length
            ? "Prescriptions raised on live encounters, waiting to be issued at the counter"
            : "Nothing waiting at the counter"
        }
        actions={
          <Link href="/pharmacy/stock" className={buttonVariants({ variant: "secondary" })}>
            <Boxes size={14} strokeWidth={2} />
            Stock on Hand
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip>
          <Figure label="Encounters waiting" value={rows.length} />
          <Figure
            label="Lines to issue"
            value={linesDue}
            tone={linesDue > 0 ? "warn" : "default"}
            note={`of ${rows.reduce((n, r) => n + r.lines, 0)} prescribed`}
          />
          <Figure label="Units to issue" value={unitsDue} tone={unitsDue > 0 ? "warn" : "default"} />
          <Figure label="Value at unit rates" value={inr(valueDue)} />
          <Figure
            label="Lines the shelf cannot cover"
            value={blocked}
            tone={blocked > 0 ? "critical" : "ok"}
            note={
              blocked > 0
                ? "out of stock or expired only"
                : unmapped > 0
                  ? `${unmapped} still need a stock item chosen`
                  : "every line has stock"
            }
          />
          <Figure
            label="Stock alerts"
            value={alerts}
            tone={alerts > 0 ? "warn" : "ok"}
            note={`${totals.belowReorder} below reorder · ${totals.expiredBatches} expired batches`}
          />
        </StatStrip>
      )}

      <Panel
        className={rows.length > 0 ? "border-warn-border" : undefined}
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
              {rows.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-warn" />}
              Awaiting Issue
            </h2>
            <span className="text-[11px] text-ink-3">
              {rows.length
                ? "oldest prescription first; a bill already raised is never added to"
                : "nothing outstanding"}
            </span>
          </div>
        }
        bodyClassName="p-0"
      >
        {rows.length === 0 ? (
          <EmptyState
            icon={<Pill size={28} strokeWidth={1.5} />}
            title="Every prescription is dispensed"
            message="Nothing is waiting at the counter. New prescriptions appear here as consultants raise them; medicines already issued stay in the log below and on each patient's bill."
            action={
              <Link href="/pharmacy/stock" className={buttonVariants({ variant: "primary" })}>
                Check stock on hand
              </Link>
            }
          />
        ) : (
          <Table>
            <THead className="bg-warn-soft [&_th]:border-warn-border">
              <TR>
                <TH>Patient / UHID</TH>
                <TH className="w-[54px]">Type</TH>
                <TH className="w-[168px]">Consultant</TH>
                <TH className="w-[104px]">Prescribed</TH>
                <TH numeric className="w-[74px]">
                  Lines
                </TH>
                <TH numeric className="w-[72px]">
                  Units
                </TH>
                <TH numeric className="w-[88px]">
                  Value
                </TH>
                <TH className="w-[128px]">Shelf</TH>
                <TH className="w-[92px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.encounterId} className="hover:bg-warn-soft/40">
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
                    {fmtDate(r.waitingSince)}
                  </TD>
                  <TD numeric className="text-[13px] font-semibold text-warn">
                    {r.linesOutstanding}
                    <span className="text-[11px] font-normal text-ink-3"> / {r.lines}</span>
                  </TD>
                  <TD numeric className="text-[13px] font-semibold">
                    {r.qtyOutstanding}
                  </TD>
                  <TD numeric className="text-[12.5px] text-ink-2">
                    {inr(r.valueOutstanding)}
                  </TD>
                  <TD>
                    <span className="flex flex-col items-start gap-1">
                      {r.blockedLines > 0 && (
                        <Badge tone="critical" dot>
                          {r.blockedLines} without stock
                        </Badge>
                      )}
                      {r.unmappedLines > 0 && (
                        <Badge tone="warn" dot>
                          {r.unmappedLines} not mapped
                        </Badge>
                      )}
                      {r.blockedLines === 0 && r.unmappedLines === 0 && (
                        <Badge tone="ok" dot>
                          Stock available
                        </Badge>
                      )}
                    </span>
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/pharmacy/${r.encounterId}`}
                      className={buttonVariants({ variant: dispenses ? "primary" : "secondary", size: "sm" })}
                    >
                      {dispenses ? "Dispense" : "View"}
                    </Link>
                  </TD>
                </TR>
              ))}
            </TBody>
            <tfoot className="border-t-2 border-ink">
              <TR className="hover:bg-transparent">
                <TD
                  colSpan={4}
                  className="text-[10.5px] font-semibold uppercase tracking-[0.07em] text-ink"
                >
                  Outstanding across {rows.length} encounter{rows.length === 1 ? "" : "s"}
                </TD>
                <TD numeric className="text-[13.5px] font-semibold text-warn">
                  {linesDue}
                </TD>
                <TD numeric className="text-[13.5px] font-semibold">
                  {unitsDue}
                </TD>
                <TD numeric className="text-[13.5px] font-semibold">
                  {inr(valueDue)}
                </TD>
                <TD colSpan={2} />
              </TR>
            </tfoot>
          </Table>
        )}
      </Panel>

      {/* ── Work done ────────────────────────────────────────────────────────
          The issue log doubles as the proof that a dispensed medicine is a
          charge: every row here put a Pharmacy line on that patient's bill. */}
      <Panel
        className="mt-4"
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="text-[12px] font-semibold text-ink">Recently Issued</h2>
            <span className="text-[11px] text-ink-3">
              each issue decrements its batch and posts a Pharmacy line to the patient&apos;s bill
            </span>
          </div>
        }
        bodyClassName="p-0"
      >
        {recent.length === 0 ? (
          <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
            Nothing has been issued yet. Open an encounter above, choose a batch and issue against a
            prescription line: the issue appears here, the batch quantity falls by what went out,
            and the charge lands on that patient&apos;s bill.
          </p>
        ) : (
          <Table>
            <THead>
              <TR>
                <TH className="w-[150px]">Issued</TH>
                <TH className="w-[180px]">Patient</TH>
                <TH>Drug</TH>
                <TH className="w-[190px]">Batch</TH>
                <TH numeric className="w-[56px]">
                  Qty
                </TH>
                <TH numeric className="w-[78px]">
                  Rate
                </TH>
                <TH numeric className="w-[92px]">
                  Amount
                </TH>
              </TR>
            </THead>
            <TBody>
              {recent.map((i) => (
                <TR key={i.id}>
                  <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">
                    {fmtDateTime(i.dispensedAt)}
                  </TD>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/pharmacy/${i.encounterId}`}
                      className="text-[12.5px] font-medium hover:text-accent hover:underline"
                    >
                      {i.patientName}
                    </Link>
                    <span className="tnum block text-[11px] leading-tight text-ink-3">
                      {i.uhid}
                    </span>
                  </TD>
                  <TD className="text-[12.5px]">{i.drugName}</TD>
                  <TDCode className="whitespace-nowrap">
                    {i.batchNo ?? "–"}
                    {i.expiryAt && (
                      <span className="text-ink-3"> · exp {fmtDate(i.expiryAt)}</span>
                    )}
                  </TDCode>
                  <TD numeric className="font-medium">
                    {i.qty}
                  </TD>
                  <TD numeric className="text-[12px] text-ink-2">
                    {inr(i.rate)}
                  </TD>
                  <TD numeric className="text-[13px] font-semibold">
                    {inr(i.amount)}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        )}
      </Panel>
    </>
  );
}
