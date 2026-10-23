import Link from "next/link";
import { AlertTriangle, Boxes, IndianRupee, ListChecks, PackageX, Pill, Search, SearchX, Users } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import {
  getDispensingWorklist,
  getRecentIssues,
  loadStock,
  stockTotals,
} from "./_lib/data";
import { WORKLIST_QUERY_MAX, worklistMatches, worklistQuery } from "./_lib/worklist-search";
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
 *
 * Laid out as the released worklists are (#20-#22): the counter's figures on
 * the shared figure card, then the worklist with one identity cell per row
 * (PatientCell, UI-06: the name opens the record, the UHID and the visit type
 * under it), so the shelf state and Dispense stay in reach. Test hooks: each
 * row's links to /patients/<id> and /pharmacy/<encounterId> (Dispense, or
 * View for a role that only reads the sheet).
 *
 * UI-37: a search over the worklist, a plain GET filter (`?q=`,
 * _lib/worklist-search): it narrows the encounters already read by the
 * patient's name or UHID, for the walk-up patient at the counter. The figures
 * always count the whole worklist; the table's footer totals the rows shown.
 */
export default async function DispensingWorklistPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  const query = worklistQuery((await searchParams).q);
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

  // UI-37: the rows the search keeps, and what the footer totals for them.
  const shown = query
    ? rows.filter((r) => worklistMatches({ patientName: r.patientName, uhid: r.uhid }, query))
    : rows;
  const shownLines = shown.reduce((n, r) => n + r.linesOutstanding, 0);
  const shownUnits = shown.reduce((n, r) => n + r.qtyOutstanding, 0);
  const shownValue = shown.reduce((n, r) => n + r.valueOutstanding, 0);

  const figures: FigureCardItem[] = [
    { label: "Encounters waiting", value: rows.length, icon: Users },
    {
      label: "Lines to issue",
      value: linesDue,
      icon: ListChecks,
      tone: linesDue > 0 ? "warn" : "default",
      note: `of ${rows.reduce((n, r) => n + r.lines, 0)} prescribed`,
    },
    { label: "Units to issue", value: unitsDue, icon: Pill, tone: unitsDue > 0 ? "warn" : "default" },
    { label: "Value at unit rates", value: inr(valueDue), icon: IndianRupee },
    {
      label: "Lines the shelf cannot cover",
      value: blocked,
      icon: PackageX,
      tone: blocked > 0 ? "critical" : "ok",
      note:
        blocked > 0
          ? "out of stock or expired only"
          : unmapped > 0
            ? `${unmapped} still need a stock item chosen`
            : "every line has stock",
    },
    {
      label: "Stock alerts",
      value: alerts,
      icon: AlertTriangle,
      tone: alerts > 0 ? "warn" : "ok",
      note: `${totals.belowReorder} below reorder · ${totals.expiredBatches} expired batches`,
    },
  ];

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
            <Boxes size={14} strokeWidth={2} aria-hidden />
            Stock on Hand
          </Link>
        }
      />

      {rows.length > 0 && <FigureCard label="Dispensing summary" figures={figures} size="md" />}

      <div className="space-y-[20px]">
        <Panel
          className={rows.length > 0 ? "border-warn-border" : undefined}
          title="Awaiting Issue"
          note={
            rows.length
              ? "oldest prescription first; a bill already raised is never added to"
              : "nothing outstanding"
          }
          bodyClassName="p-0"
        >
          {rows.length === 0 ? (
            <EmptyState
              icon={<Pill strokeWidth={1.75} />}
              title="Every prescription is dispensed"
              message="Nothing is waiting at the counter. New prescriptions appear here as consultants raise them; medicines already issued stay in the log below and on each patient's bill."
              action={
                <Link href="/pharmacy/stock" className={buttonVariants({ variant: "primary" })}>
                  Check stock on hand
                </Link>
              }
            />
          ) : (
            <>
              {/* UI-37: a plain GET filter over the worklist (no server action, so no NoImplicitSubmit: Enter searches). */}
              <form
                method="get"
                action="/pharmacy"
                role="search"
                aria-label="Search the dispensing worklist"
                className="flex flex-wrap items-center gap-x-[12px] gap-y-[10px] border-b border-warn-border bg-surface-3/60 px-gutter-sm py-[14px] sm:px-gutter"
              >
                <span className="relative block min-w-0 flex-1 basis-[240px] sm:max-w-[420px]">
                  <Search
                    size={14}
                    strokeWidth={2}
                    aria-hidden
                    className="pointer-events-none absolute left-[11px] top-1/2 -translate-y-1/2 text-ink-3"
                  />
                  <Input
                    type="search"
                    name="q"
                    defaultValue={query}
                    maxLength={WORKLIST_QUERY_MAX}
                    autoComplete="off"
                    aria-label="Search the dispensing worklist"
                    placeholder="Patient name or UHID"
                    className="pl-[32px]"
                  />
                </span>
                <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                  Search
                </button>
                {query && (
                  <>
                    <TextLink href="/pharmacy" className="text-body-sm">
                      Clear Search
                    </TextLink>
                    <span className="text-label tnum text-ink-3 sm:ml-auto">
                      {shown.length} of {rows.length} {rows.length === 1 ? "encounter" : "encounters"}
                    </span>
                  </>
                )}
              </form>

              {shown.length === 0 ? (
                <EmptyState
                  variant="compact"
                  icon={<SearchX strokeWidth={1.75} />}
                  title={`No encounter matches “${query}”`}
                  message="Search by the patient's name or UHID."
                  action={
                    <TextLink href="/pharmacy" className="text-body-sm">
                      Clear Search
                    </TextLink>
                  }
                />
              ) : (
                <Table aria-label="Encounters awaiting issue">
                  <THead className="bg-warn-soft [&_th]:border-warn-border">
                    <tr>
                      <TH className="min-w-[200px]">Patient</TH>
                      <TH className="min-w-[160px]">Consultant</TH>
                      <TH className="w-[1%]">Prescribed</TH>
                      <TH numeric className="w-[1%]">
                        Lines
                      </TH>
                      <TH numeric className="w-[1%]">
                        Units
                      </TH>
                      <TH numeric className="w-[1%]">
                        Value
                      </TH>
                      <TH className="w-[1%]">Shelf</TH>
                      <TH className="w-[1%]" srLabel="Action" />
                    </tr>
                  </THead>
                  <TBody>
                    {shown.map((r) => (
                      <TR key={r.encounterId} className="hover:bg-warn-soft/40">
                        <TD className="py-[10px]">
                          {/* One identity cell (UI-06): the name opens the record; the UHID and the visit type under it. */}
                          <PatientCell
                            name={r.patientName}
                            href={`/patients/${r.patientId}`}
                            uhid={r.uhid}
                            meta={r.type.toUpperCase()}
                          />
                        </TD>
                        <TD className="py-[10px] text-label text-ink-2">
                          {r.consultantName}
                          <span className="block text-[12px] leading-[16px] text-ink-3">{r.department}</span>
                        </TD>
                        <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDate(r.waitingSince)}</TD>
                        <TD numeric className="whitespace-nowrap font-semibold text-warn">
                          {r.linesOutstanding}
                          <span className="text-[12px] font-normal text-ink-3"> / {r.lines}</span>
                        </TD>
                        <TD numeric className="font-semibold">
                          {r.qtyOutstanding}
                        </TD>
                        <TD numeric className="whitespace-nowrap text-label text-ink-2">
                          {inr(r.valueOutstanding)}
                        </TD>
                        <TD className="py-[10px]">
                          <span className="flex flex-col items-start gap-[4px]">
                            {r.blockedLines > 0 && <StatusPill tone="critical">{r.blockedLines} without stock</StatusPill>}
                            {r.unmappedLines > 0 && <StatusPill tone="warn">{r.unmappedLines} not mapped</StatusPill>}
                            {r.blockedLines === 0 && r.unmappedLines === 0 && (
                              <StatusPill tone="ok">Stock available</StatusPill>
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
                    <tr>
                      <TD colSpan={3} className="text-micro font-semibold uppercase tracking-[0.06em] text-ink">
                        Outstanding across {shown.length} encounter{shown.length === 1 ? "" : "s"}
                      </TD>
                      <TD numeric className="font-semibold text-warn">
                        {shownLines}
                      </TD>
                      <TD numeric className="font-semibold">
                        {shownUnits}
                      </TD>
                      <TD numeric className="whitespace-nowrap font-semibold">
                        {inr(shownValue)}
                      </TD>
                      <TD colSpan={2} />
                    </tr>
                  </tfoot>
                </Table>
              )}
            </>
          )}
        </Panel>

        {/* ── Work done ────────────────────────────────────────────────────────
            The issue log doubles as the proof that a dispensed medicine is a
            charge: every row here put a Pharmacy line on that patient's bill. */}
        <Panel
          title="Recently Issued"
          note="each issue decrements its batch and posts a Pharmacy line to the patient's bill"
          bodyClassName="p-0"
        >
          {recent.length === 0 ? (
            <EmptyState
              variant="line"
              title="Nothing has been issued yet. Open an encounter above, choose a batch and issue against a prescription line: the issue appears here, the batch quantity falls by what went out, and the charge lands on that patient's bill."
            />
          ) : (
            <Table aria-label="Recently issued medicines">
              <THead>
                <tr>
                  <TH className="w-[1%]">Issued</TH>
                  <TH className="min-w-[180px]">Patient</TH>
                  <TH className="min-w-[160px]">Drug</TH>
                  <TH className="w-[1%]">Batch</TH>
                  <TH numeric className="w-[1%]">
                    Qty
                  </TH>
                  <TH numeric className="w-[1%]">
                    Rate
                  </TH>
                  <TH numeric className="w-[1%]">
                    Amount
                  </TH>
                </tr>
              </THead>
              <TBody>
                {recent.map((i) => (
                  <TR key={i.id}>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDateTime(i.dispensedAt)}</TD>
                    <TD className="py-[10px]">
                      {/* The name opens the encounter's dispensing sheet; the UHID under it. */}
                      <PatientCell name={i.patientName} href={`/pharmacy/${i.encounterId}`} uhid={i.uhid} />
                    </TD>
                    <TD className="text-body-sm">{i.drugName}</TD>
                    <TDCode>
                      {i.batchNo ?? "–"}
                      {i.expiryAt && <span className="text-ink-3"> · exp {fmtDate(i.expiryAt)}</span>}
                    </TDCode>
                    <TD numeric className="font-medium">
                      {i.qty}
                    </TD>
                    <TD numeric className="whitespace-nowrap text-label text-ink-2">
                      {inr(i.rate)}
                    </TD>
                    <TD numeric className="whitespace-nowrap font-semibold">
                      {inr(i.amount)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </Panel>
      </div>
    </>
  );
}
