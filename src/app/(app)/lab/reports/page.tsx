import Link from "next/link";
import { CalendarCheck, FileCheck, FileWarning, FlaskConical, Printer } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits, RefUnits } from "@/components/nowrap-units";
import { FigureCard } from "@/components/figure-card";
import { ListSearch, ListSearchEmpty } from "@/components/list-search";
import { PatientCell } from "@/components/patient-cell";
import { AmendedBadge } from "@/components/result-corrections";
import { CRITICAL_ROW, FlagSummary, OrderedLines } from "../_lib/ui";
import { labOrderFacts } from "../_lib/order-facts";
import { labRows } from "../_lib/queries";
import { listMatches, listQuery } from "@/lib/list-search";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * A table from 660px of card (STACK_660: a 768 tablet, every laptop, and the 1024 window with the labelled rail
 * kept open, about 679px with a scrollbar), stacked records on a phone. The names, the investigation, who
 * released it (and its heading) and the abnormal summary wrap (the investigation and the summary on 100px and
 * 96px floors), the release time keeps its date and its time as units, and the sample number is the
 * investigation's second line ("Investigation / Sample No."). From 860px of card the sample number and a
 * critical mark keep to one line; in a narrower card the number may break after a "/" and the mark take two
 * lines, so the list needs at most about 660px there.
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";

/**
 * Released reports — the only laboratory work that exists outside the
 * laboratory. Everything listed here has the laboratory's release stamped on
 * every analyte row, which is precisely what makes it printable.
 *
 * Newest first: a released report is looked up, not worked through. A report
 * amended after release (GAP-008) is marked Amended.
 *
 * Laid out as the released worklists are (#20-#22): the figures on the shared
 * figure card, then the list with one identity cell per row (PatientCell,
 * UI-06). Test hooks: the columns keep their order (Patient, Investigation /
 * Sample No., Released, Released By, Abnormal, the print link), the sample
 * number is the row's [data-sample-no] and who released it its
 * [data-label="Released By"] cell, each row holds the UHID and one link to
 * /print/lab-report/<id>.
 *
 * UI-37: a search over the list, a plain GET filter (`?q=`; the shared
 * ListSearch bar and src/lib/list-search.ts): it narrows the rows already read
 * by the patient's name, UHID, investigation or sample number. The figures
 * always count the whole archive.
 */
export default async function ReleasedReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePageAccess();
  const query = listQuery((await searchParams).q);
  const now = new Date();
  const released = (await labRows())
    .filter((r) => r.stage === "validated")
    .sort((a, b) => (b.validatedAt?.getTime() ?? 0) - (a.validatedAt?.getTime() ?? 0) || b.order.id - a.order.id);

  const today = released.filter((r) => r.validatedAt && sameDay(r.validatedAt, now)).length;
  const withAbnormal = released.filter((r) => r.abnormalCount > 0).length;
  const shown = query
    ? released.filter((r) =>
        listMatches([r.patient.name, r.patient.uhid, r.order.testName, r.sample?.sampleNo], query)
      )
    : released;
  // Who asked and where the patient is (1.2a, 1.2b), for the rows shown.
  const facts = await labOrderFacts(shown);

  return (
    <>
      <PageHeader
        title="Released Reports"
        subtitle={`Laboratory · ${fmtDate(now)}`}
        actions={
          <Link href="/lab/results" className={buttonVariants({ variant: "secondary" })}>
            <FlaskConical size={14} strokeWidth={2} aria-hidden />
            Result Entry
          </Link>
        }
      />

      {released.length > 0 && (
        <FigureCard
          label="Released reports summary"
          figures={[
            { label: "Released Today", value: today, icon: CalendarCheck },
            { label: "Reports on File", value: released.length, icon: FileCheck },
            { label: "With Abnormal Values", value: withAbnormal, icon: FileWarning },
          ]}
        />
      )}

      <Panel title="Released Reports" note={released.length > 0 ? "newest first" : undefined} bodyClassName="p-0">
        {released.length === 0 ? (
          <EmptyState
            icon={<FileCheck strokeWidth={1.75} />}
            title="No report has been released yet"
            message="A report appears here once the laboratory releases the entered results. Until then it stays inside the laboratory and cannot be printed."
            action={
              <Link href="/lab/results" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <>
            {/* UI-37: a plain GET filter over the list (no server action, so no NoImplicitSubmit: Enter searches). */}
            <ListSearch
              action="/lab/reports"
              label="Search released reports"
              placeholder="Patient, UHID, investigation or sample no."
              query={query}
              shown={shown.length}
              total={released.length}
              noun={["report", "reports"]}
            />

            {shown.length === 0 ? (
              <ListSearchEmpty
                action="/lab/reports"
                title={`No released report matches “${query}”`}
                message="Search by the patient's name, UHID, investigation or sample number."
              />
            ) : (
              // A table from a 768 tablet up, stacked records on a phone (STACK_660): the abnormal summary
              // and the Report link never go behind a sideways scroll.
              <div className="@container">
                <Table role="table" aria-label="Released laboratory reports" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <tr role="row">
                      <TH role="columnheader" className="min-w-[140px]">
                        Patient
                      </TH>
                      <TH role="columnheader" className="min-w-[100px] whitespace-normal">
                        Investigation <span className="whitespace-nowrap">/ Sample</span> No.
                      </TH>
                      <TH role="columnheader" className="w-[1%]">
                        Released
                      </TH>
                      <TH role="columnheader" className="whitespace-normal">
                        Released By
                      </TH>
                      <TH role="columnheader" className="min-w-[96px]">
                        Abnormal
                      </TH>
                      <TH role="columnheader" className="w-[1%]" srLabel="Print" />
                    </tr>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {shown.map((r) => (
                      <TR
                        key={r.order.id}
                        role="row"
                        data-critical-row={r.flags.critical > 0 || undefined}
                        className={cn(S.row, r.flags.critical > 0 && cn(CRITICAL_ROW, S.critical))}
                      >
                        <td role="cell" className={cell(ROOMY, { full: true })}>
                          {/* One identity cell (UI-06): the name opens the order; the UHID and age / sex under it. */}
                          <PatientCell
                            name={r.patient.name}
                            href={`/lab/results/${r.order.id}`}
                            uhid={r.patient.uhid}
                            age={r.patient.age}
                            sex={r.patient.sex}
                            meta={<span data-order-location>{facts.location(r)}</span>}
                          />
                        </td>
                        {/* The investigation over its sample number, one cell. */}
                        <td
                          role="cell"
                          data-label="Investigation / Sample No."
                          className={cell(ROOMY, { label: true, full: true })}
                        >
                          <span className="font-medium text-ink wrap-anywhere">{r.order.testName}</span>
                          {r.order.amendedAt && <AmendedBadge className="ml-[8px]" />}
                          <span
                            data-sample-no
                            className="mt-[2px] block font-mono text-label tnum text-ink-2"
                          >
                            {r.sample ? <RefUnits value={r.sample.sampleNo} whole /> : "–"}
                          </span>
                          <OrderedLines askedBy={facts.askedBy(r)} orderedAt={r.order.orderedAt} />
                        </td>
                        <td
                          role="cell"
                          data-label="Released"
                          className={cell("text-label tnum text-ink-2", { label: true })}
                        >
                          <DateTimeUnits at={r.validatedAt} />
                        </td>
                        <td role="cell" data-label="Released By" className={cell("text-label text-ink-2", { label: true })}>
                          {r.validatedByName ?? "–"}
                        </td>
                        <td role="cell" data-label="Abnormal" className={cell(undefined, { label: true })}>
                          <FlagSummary flags={r.flags} abnormal={r.abnormalCount} total={r.resultCount} />
                        </td>
                        <td role="cell" className={cell(undefined, { end: true })}>
                          <Link
                            href={`/print/lab-report/${r.order.id}`}
                            aria-label={`Report ${r.order.testName}, ${r.patient.name}, ${r.patient.uhid}`}
                            className={buttonVariants({ variant: "secondary", size: "sm" })}
                          >
                            <Printer size={13} strokeWidth={2} aria-hidden className="text-ink-3" />
                            Report
                          </Link>
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </>
        )}
      </Panel>
    </>
  );
}

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
