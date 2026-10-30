import Link from "next/link";
import { AlertTriangle, Boxes, IndianRupee, ListChecks, PackageX, Pill, Users } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { inr } from "@/lib/money";
import { cn, fmtDate } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { PILLS_WRAP_NARROW, STACK_660, STACK_660_FOOT, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits, RefUnits } from "@/components/nowrap-units";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { ListSearch, ListSearchEmpty } from "@/components/list-search";
import { PatientCell } from "@/components/patient-cell";
import {
  getDispensingWorklist,
  getRecentIssues,
  loadStock,
  stockTotals,
} from "./_lib/data";
import { listMatches, listQuery } from "@/lib/list-search";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * Both lists are tables on a tablet and every laptop (from 660px of card, STACK_660) and stacked records on a
 * phone, so the shelf state, Dispense and the totals never go behind a sideways scroll. The names, the
 * consultant and the drug wrap, the day the oldest line was prescribed is the consultant's last line
 * ("Consultant / Prescribed"), a shelf pill may take two lines, and the issue time holds together as units. The
 * batch and its expiry stay whole from 860px of card (the expiry under the batch where the column is narrow); in
 * a narrower card the batch number may break after a "-" and the expiry before its date. So each list needs at
 * most about 650px, under the 1024 window's card with the labelled rail kept open (about 679px with a
 * scrollbar).
 */
const S = STACK_660;
const FOOT = STACK_660_FOOT;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";
/** A figure: right-aligned in the table column, under its caption in a stacked record. */
const NUM = "tnum tabular-nums @min-[660px]:text-right";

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
 * UI-37: a search over the worklist, a plain GET filter (`?q=`; the shared
 * ListSearch bar and src/lib/list-search.ts): it narrows the encounters
 * already read by the patient's name or UHID, for the walk-up patient at the
 * counter. The figures
 * always count the whole worklist; the table's footer totals the rows shown.
 */
export default async function DispensingWorklistPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const user = await requirePageAccess();
  const query = listQuery((await searchParams).q);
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
    ? rows.filter((r) => listMatches([r.patientName, r.uhid], query))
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

      <div className="space-y-stack">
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
                <Link href="/pharmacy/stock" className={buttonVariants({ variant: "secondary" })}>
                  Check Stock on Hand
                </Link>
              }
            />
          ) : (
            <>
              {/* UI-37: a plain GET filter over the worklist (no server action, so no NoImplicitSubmit: Enter searches). */}
              <ListSearch
                action="/pharmacy"
                label="Search the dispensing worklist"
                placeholder="Patient name or UHID"
                query={query}
                shown={shown.length}
                total={rows.length}
                noun={["encounter", "encounters"]}
                tone="warn"
              />

              {shown.length === 0 ? (
                <ListSearchEmpty
                  action="/pharmacy"
                  title={`No encounter matches “${query}”`}
                  message="Search by the patient's name or UHID."
                />
              ) : (
                <div className="@container">
                  <Table role="table" aria-label="Encounters awaiting issue" className={S.table}>
                    <THead role="rowgroup" className={cn(S.head, "bg-warn-soft [&_th]:border-warn-border")}>
                      <tr role="row">
                        <TH role="columnheader" className="min-w-[140px]">
                          Patient
                        </TH>
                        <TH role="columnheader" className="min-w-[96px] whitespace-normal">
                          <span className="whitespace-nowrap">Consultant /</span> Prescribed
                        </TH>
                        <TH role="columnheader" numeric className="w-[1%]">
                          Lines
                        </TH>
                        <TH role="columnheader" numeric className="w-[1%]">
                          Units
                        </TH>
                        <TH role="columnheader" numeric className="w-[1%]">
                          Value
                        </TH>
                        <TH role="columnheader" className="w-[1%]">
                          Shelf
                        </TH>
                        <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                      </tr>
                    </THead>
                    <TBody role="rowgroup" className={S.body}>
                      {shown.map((r) => (
                        <TR key={r.encounterId} role="row" className={cn(S.row, "hover:bg-warn-soft/40")}>
                          <td role="cell" className={cell(ROOMY, { full: true })}>
                            {/* One identity cell (UI-06): the name opens the record; the UHID and the visit type under it. */}
                            <PatientCell
                              name={r.patientName}
                              href={`/patients/${r.patientId}`}
                              uhid={r.uhid}
                              meta={r.type.toUpperCase()}
                            />
                          </td>
                          {/* The consultant and the department, then the day the oldest line was prescribed (it had a
                              column of its own). */}
                          <td
                            role="cell"
                            data-label="Consultant / Prescribed"
                            className={cell(cn(ROOMY, "text-label text-ink-2"), { label: true })}
                          >
                            {r.consultantName}
                            <span className="block text-caption text-ink-3">{r.department}</span>
                            <span className="mt-[2px] block whitespace-nowrap tnum">{fmtDate(r.waitingSince)}</span>
                          </td>
                          <td role="cell" data-label="Lines" className={cell(cn(NUM, "whitespace-nowrap font-semibold text-warn"), { label: true })}>
                            {r.linesOutstanding}
                            <span className="text-caption font-normal text-ink-3"> / {r.lines}</span>
                          </td>
                          <td role="cell" data-label="Units" className={cell(cn(NUM, "font-semibold"), { label: true })}>
                            {r.qtyOutstanding}
                          </td>
                          <td role="cell" data-label="Value" className={cell(cn(NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                            {inr(r.valueOutstanding)}
                          </td>
                          <td role="cell" data-label="Shelf" className={cell(cn(ROOMY, PILLS_WRAP_NARROW), { label: true })}>
                            <span className="flex flex-col items-start gap-[4px]">
                              {r.blockedLines > 0 && <StatusPill tone="critical">{r.blockedLines} without stock</StatusPill>}
                              {r.unmappedLines > 0 && <StatusPill tone="warn">{r.unmappedLines} not mapped</StatusPill>}
                              {r.blockedLines === 0 && r.unmappedLines === 0 && (
                                <StatusPill tone="ok">Stock available</StatusPill>
                              )}
                            </span>
                          </td>
                          <td role="cell" className={cell(undefined, { end: true })}>
                            {/* Named for its row (the visible word first), as the coding worklist's Code is. */}
                            <Link
                              href={`/pharmacy/${r.encounterId}`}
                              aria-label={`${dispenses ? "Dispense" : "View"} ${r.patientName}, ${r.uhid}`}
                              className={buttonVariants({ variant: dispenses ? "primary" : "secondary", size: "sm" })}
                            >
                              {dispenses ? "Dispense" : "View"}
                            </Link>
                          </td>
                        </TR>
                      ))}
                    </TBody>
                    {/* The totals: a table row from 660px of card, one line of captioned figures in a stacked list. */}
                    <tfoot className={FOOT.foot}>
                      <tr className={FOOT.row}>
                        <td colSpan={2} className={cn(FOOT.cell, FOOT.title)}>
                          Outstanding across {shown.length} encounter{shown.length === 1 ? "" : "s"}
                        </td>
                        <td data-label="Lines" className={cn(FOOT.cell, FOOT.figure, "font-semibold text-warn")}>
                          {shownLines}
                        </td>
                        <td data-label="Units" className={cn(FOOT.cell, FOOT.figure, "font-semibold")}>
                          {shownUnits.toLocaleString("en-IN")}
                        </td>
                        <td data-label="Value" className={cn(FOOT.cell, FOOT.figure, "whitespace-nowrap font-semibold")}>
                          {inr(shownValue)}
                        </td>
                        <td colSpan={2} className={cn(FOOT.cell, "hidden @min-[660px]:table-cell")} />
                      </tr>
                    </tfoot>
                  </Table>
                </div>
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
            <div className="@container">
              <Table role="table" aria-label="Recently issued medicines" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader" className="w-[1%]">
                      Issued
                    </TH>
                    <TH role="columnheader" className="min-w-[140px]">
                      Patient
                    </TH>
                    <TH role="columnheader" className="min-w-[120px]">
                      Drug
                    </TH>
                    <TH role="columnheader" className="w-[1%]">
                      Batch
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Qty
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Rate
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%]">
                      Amount
                    </TH>
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {recent.map((i) => (
                    <TR key={i.id} role="row" className={S.row}>
                      <td
                        role="cell"
                        data-label="Issued"
                        className={cell("text-label tnum text-ink-2", { label: true })}
                      >
                        <DateTimeUnits at={i.dispensedAt} />
                      </td>
                      {/* First in a stacked record (order applies to the grid only; a table row keeps its columns). */}
                      <td role="cell" className={cell(cn(ROOMY, "order-first @min-[660px]:order-none"), { full: true })}>
                        {/* The name opens the encounter's dispensing sheet; the UHID under it. */}
                        <PatientCell name={i.patientName} href={`/pharmacy/${i.encounterId}`} uhid={i.uhid} />
                      </td>
                      <td role="cell" data-label="Drug" className={cell("text-body-sm", { label: true })}>
                        {i.drugName}
                      </td>
                      <td
                        role="cell"
                        data-label="Batch"
                        className={cell("font-mono text-label tnum text-ink-2", { label: true })}
                      >
                        {/* The batch, then its expiry: from 860px of card each one unit, the expiry under the batch
                            where the column is narrow. The dot ends the batch's line (a wrapped line never starts
                            with it); in a narrower card the batch may break after a "-" and the expiry before its
                            date. */}
                        {i.batchNo ? <RefUnits value={i.batchNo} sep="-" whole /> : "–"}
                        {i.expiryAt && (
                          <>
                            <span className="whitespace-nowrap text-ink-3">{"\u00a0"}·</span>{" "}
                            <span className="text-ink-3 @min-[860px]:whitespace-nowrap">
                              <span className="whitespace-nowrap">exp</span>{" "}
                              <span className="whitespace-nowrap">{fmtDate(i.expiryAt)}</span>
                            </span>
                          </>
                        )}
                      </td>
                      <td role="cell" data-label="Qty" className={cell(cn(NUM, "font-medium"), { label: true })}>
                        {i.qty}
                      </td>
                      <td role="cell" data-label="Rate" className={cell(cn(NUM, "whitespace-nowrap text-label text-ink-2"), { label: true })}>
                        {inr(i.rate)}
                      </td>
                      <td role="cell" data-label="Amount" className={cell(cn(NUM, "whitespace-nowrap font-semibold"), { label: true })}>
                        {inr(i.amount)}
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
