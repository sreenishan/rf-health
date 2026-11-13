import Link from "next/link";
import { AlertTriangle, ClipboardCheck, FileCheck, FlaskConical } from "lucide-react";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { STACK_660, stackCell } from "@/components/ui/stacked-table";
import { DateTimeUnits, RefUnits } from "@/components/nowrap-units";
import { BackLink } from "@/components/back-link";
import { FigureCard } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { AmendedBadge } from "@/components/result-corrections";
import { CRITICAL_ROW, FlagSummary, OrderedLines, StageBadge } from "../_lib/ui";
import { labOrderFacts } from "../_lib/order-facts";
import { waitedFor } from "../_lib/analytes";
import {
  CRITICAL_WINDOW_HOURS,
  criticalOrders,
  labRows,
  type LabRow,
} from "../_lib/queries";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The analyser bench, in the two states the laboratory cares about: samples
 * on the bench with no numbers against them yet, and panels that have
 * numbers but no signature. The second list is the one that matters: an
 * unreleased result is invisible to the ward and unprintable, so anything
 * sitting there is work the hospital is waiting on.
 *
 * `?flag=critical` turns the screen into the critical results list instead:
 * every order with a critical value in the alert window, which is where the
 * "N more critical results" alert leads.
 *
 * Laid out as the released worklists are (#20-#22): the figures on the shared
 * figure card, then each list with one identity cell per row (PatientCell,
 * UI-06). The whole row opens the order: the patient's name is the row's one
 * link to /lab/results/<id> (stretched over the row), which the specs read.
 */

/**
 * The lists are tables from 660px of card (STACK_660: a 768 tablet, every laptop, and the 1024 window with the
 * labelled rail kept open, about 679px with a scrollbar) and stacked records on a phone, so the abnormal summary,
 * the stage and the action never go behind a sideways scroll. The names, the investigation and the abnormal
 * summary wrap (the investigation and the summary on 100px and 96px floors), the sample number is the
 * investigation's second line ("Investigation / Sample No.") and, awaiting release, the entry time the analyte
 * count's ("Analytes / Entered"), so each list needs at most about 655px.
 */
const S = STACK_660;
const cell = (className: string | undefined, o: { label?: boolean; full?: boolean; end?: boolean } = {}) =>
  stackCell(S, o, className);
/** Two-line cells sit on 10px of padding in the table; a stacked record sets its own rhythm. */
const ROOMY = "@min-[660px]:py-[10px]";
/** Short facts (times, counts) keep to one line in the table. */
const ONE_LINE = "@min-[660px]:whitespace-nowrap";
/**
 * The sample number, the investigation's second line, as TDCode draws an identifier: one line from 860px of
 * card, free to break after a "/" in a narrower one.
 */
const SAMPLE = "mt-[2px] block font-mono text-label tnum text-ink-2";
/** The investigation's heading, of two parts: it takes two lines where it must. */
const INVESTIGATION_HEAD = "min-w-[100px] whitespace-normal";

/**
 * The investigation over its sample number (data-sample-no), then who asked for it and when (OrderedLines,
 * 1.2a and 1.2b), one cell; full width in a stacked record.
 */
function InvestigationTD({ row, askedBy }: { row: LabRow; askedBy: string }) {
  return (
    <td role="cell" data-label="Investigation / Sample No." className={cell(ROOMY, { label: true, full: true })}>
      <span className="block font-medium text-ink wrap-anywhere">{row.order.testName}</span>
      <span data-sample-no className={SAMPLE}>
        {row.sample ? <RefUnits value={row.sample.sampleNo} whole /> : "–"}
      </span>
      <OrderedLines askedBy={askedBy} orderedAt={row.order.orderedAt} />
    </td>
  );
}

/**
 * The row's identity cell: the name, stretched over the whole row as its one
 * link to the order, the UHID and age / sex under it, and where the patient is
 * (`[data-order-location]`, as on Pending Samples). First, at full width, in a
 * stacked record.
 */
function PatientCellTD({ row, location }: { row: LabRow; location: string }) {
  return (
    <td role="cell" className={cell(ROOMY, { full: true })}>
      <PatientCell
        name={row.patient.name}
        href={`/lab/results/${row.order.id}`}
        uhid={row.patient.uhid}
        age={row.patient.age}
        sex={row.patient.sex}
        meta={<span data-order-location>{location}</span>}
        stretch
      />
    </td>
  );
}

export default async function ResultEntryPage({
  searchParams,
}: {
  searchParams: Promise<{ flag?: string }>;
}) {
  const user = await requirePageAccess();
  if ((await searchParams).flag === "critical") return <CriticalResults />;
  // Entry and release are the laboratory's: anyone else (the administrator,
  // D-09) opens each order to read it.
  const enters = canAct(user.role, "enterResults");
  const releases = canAct(user.role, "releaseLabReport");
  const rows = await labRows();
  const now = new Date();

  const toEnter = rows.filter((r) => r.stage === "collected");
  const toRelease = rows.filter((r) => r.stage === "resulted");
  const releasedToday = rows.filter(
    (r) => r.stage === "validated" && r.validatedAt && sameDay(r.validatedAt, now)
  ).length;
  const facts = await labOrderFacts([...toRelease, ...toEnter]);

  return (
    <>
      <PageHeader
        title="Result Entry"
        subtitle={`Laboratory · ${fmtDate(now)}`}
        actions={
          <Link href="/lab/reports" className={buttonVariants({ variant: "secondary" })}>
            <FileCheck size={14} strokeWidth={2} aria-hidden />
            Released Reports
          </Link>
        }
      />

      <FigureCard
        label="Result entry summary"
        figures={[
          { label: "Samples on the Bench", value: toEnter.length, icon: FlaskConical },
          { label: "Awaiting Release", value: toRelease.length, icon: ClipboardCheck },
          { label: "Released Today", value: releasedToday, icon: FileCheck },
        ]}
      />

      <div className="space-y-stack">
        {/* ── Entered but not released: the queue the laboratory releases ──── */}
        <Panel
          className={toRelease.length > 0 ? "border-warn-border" : undefined}
          title="Awaiting Release"
          note="entered on the bench, not yet released, so these cannot be printed"
          bodyClassName="p-0"
        >
          {toRelease.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<ClipboardCheck strokeWidth={1.75} />}
              title="Nothing is waiting for release"
              message="Every panel entered so far has been released and is printable from the released reports screen."
            />
          ) : (
            <div className="@container">
              <Table role="table" aria-label="Results awaiting release" className={S.table}>
                <THead role="rowgroup" className={cn(S.head, "bg-warn-soft [&_th]:border-warn-border")}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[140px]">
                      Patient
                    </TH>
                    <TH role="columnheader" className={INVESTIGATION_HEAD}>
                      Investigation <span className="whitespace-nowrap">/ Sample</span> No.
                    </TH>
                    <TH role="columnheader" numeric className="w-[1%] whitespace-normal">
                      <span className="whitespace-nowrap">Analytes /</span> Entered
                    </TH>
                    <TH role="columnheader" className="min-w-[96px]">
                      Abnormal
                    </TH>
                    <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {toRelease.map((r) => (
                    <TR
                      key={r.order.id}
                      role="row"
                      clickable
                      data-critical-row={r.flags.critical > 0 || undefined}
                      className={cn(S.row, "relative", r.flags.critical > 0 ? cn(CRITICAL_ROW, S.critical) : "hover:bg-warn-soft/50")}
                    >
                      <PatientCellTD row={r} location={facts.location(r)} />
                      <InvestigationTD row={r} askedBy={facts.askedBy(r)} />
                      {/* The analyte count, and when its values were entered under it (they had a column each). */}
                      <td
                        role="cell"
                        data-label="Analytes / Entered"
                        className={cell(cn("tnum tabular-nums text-ink-2 @min-[660px]:text-right", ROOMY), { label: true })}
                      >
                        {r.resultCount}
                        <span className="mt-[2px] block whitespace-nowrap text-label">{r.enteredAt ? fmtTime(r.enteredAt) : "–"}</span>
                      </td>
                      <td role="cell" data-label="Abnormal" className={cell(undefined, { label: true })}>
                        <FlagSummary flags={r.flags} abnormal={r.abnormalCount} total={r.resultCount} />
                      </td>
                      <td role="cell" className={cell(undefined, { end: true })}>
                        {/* The row's name link opens the order; this only shows where it leads. */}
                        <span aria-hidden className={buttonVariants({ variant: "secondary", size: "sm" })}>
                          {releases ? "Review & Release" : "View"}
                        </span>
                      </td>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </Panel>

        {/* ── Collected, no numbers yet ─────────────────────────────────────── */}
        <Panel title="Samples on the Bench" note="collected and awaiting results" bodyClassName="p-0">
          {toEnter.length === 0 ? (
            <EmptyState
              icon={<FlaskConical strokeWidth={1.75} />}
              title="No sample is waiting for results"
              message="Every collected sample has been resulted. Collect the next round of samples from the pending samples worklist."
              action={
                <Link href="/lab" className={buttonVariants({ variant: "secondary", size: "md" })}>
                  Go to Pending Samples
                </Link>
              }
            />
          ) : (
            <div className="@container">
              <Table role="table" aria-label="Samples on the bench" className={S.table}>
                <THead role="rowgroup" className={S.head}>
                  <tr role="row">
                    <TH role="columnheader" className="min-w-[140px]">
                      Patient
                    </TH>
                    <TH role="columnheader" className={INVESTIGATION_HEAD}>
                      Investigation <span className="whitespace-nowrap">/ Sample</span> No.
                    </TH>
                    <TH role="columnheader">Specimen</TH>
                    <TH role="columnheader" className="w-[1%]">
                      Collected
                    </TH>
                    <TH role="columnheader" className="w-[1%]">
                      On Bench
                    </TH>
                    <TH role="columnheader" className="w-[1%]" srLabel="Action" />
                  </tr>
                </THead>
                <TBody role="rowgroup" className={S.body}>
                  {toEnter.map((r) => (
                    <TR key={r.order.id} role="row" clickable className={cn(S.row, "relative")}>
                      <PatientCellTD row={r} location={facts.location(r)} />
                      <InvestigationTD row={r} askedBy={facts.askedBy(r)} />
                      <td role="cell" data-label="Specimen" className={cell("text-label text-ink-2", { label: true })}>
                        {r.sample?.specimen ?? "–"}
                      </td>
                      <td
                        role="cell"
                        data-label="Collected"
                        className={cell(cn("text-label tnum text-ink-2", ONE_LINE), { label: true })}
                      >
                        {r.sample ? fmtTime(r.sample.collectedAt) : "–"}
                      </td>
                      <td
                        role="cell"
                        data-label="On Bench"
                        className={cell(cn("text-label tnum text-ink-2", ONE_LINE), { label: true })}
                      >
                        {r.sample ? waitedFor(r.sample.collectedAt, now) : "–"}
                      </td>
                      <td role="cell" className={cell(undefined, { end: true })}>
                        <span aria-hidden className={buttonVariants({ variant: enters ? "primary" : "secondary", size: "sm" })}>
                          {enters ? "Enter Results" : "View"}
                        </span>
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

/**
 * Every lab order with a critical value written in the alert window (entered,
 * or corrected or amended to it), newest first, one row per order listing its
 * critical analytes as they stand, an amended order marked Amended and an
 * amended value shown with the value first released. The
 * dashboard and header alerts show the newest few of these one by one; this is
 * the whole list. Nothing here marks an alert as seen.
 *
 * No page breadcrumb: the header's breadcrumb is the one, and Back to Result
 * Entry (the wave's one way back, BackLink) leads back to the full lists.
 */
async function CriticalResults() {
  const now = new Date();
  const orders = await criticalOrders(new Date(now.getTime() - CRITICAL_WINDOW_HOURS * 3_600_000));
  const values = orders.reduce((n, o) => n + o.values.length, 0);

  return (
    <>
      <PageHeader
        title="Critical Results"
        subtitle={`Laboratory · critical values entered, corrected or amended in the last ${CRITICAL_WINDOW_HOURS} hours`}
        actions={<BackLink href="/lab/results">Back to Result Entry</BackLink>}
      />

      <Panel
        className={orders.length > 0 ? "border-critical-border" : undefined}
        title={`Orders with Critical Values (${orders.length})`}
        note={
          orders.length > 0 ? `${values} critical ${values === 1 ? "value" : "values"}, newest first` : undefined
        }
        bodyClassName="p-0"
      >
        {orders.length === 0 ? (
          <EmptyState
            icon={<FlaskConical strokeWidth={1.75} />}
            title={`No critical value in the last ${CRITICAL_WINDOW_HOURS} hours`}
            message="A result flagged critical at entry is listed here for two days. Results waiting to be entered or released are on the result entry screen."
            action={
              <Link href="/lab/results" className={buttonVariants({ variant: "secondary", size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <div className="@container">
            <Table role="table" aria-label="Orders with critical values" className={S.table}>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader" className="min-w-[140px]">
                    Patient
                  </TH>
                  <TH role="columnheader" className="min-w-[120px]">
                    Investigation
                  </TH>
                  <TH role="columnheader" className="min-w-[140px]">
                    Critical Values
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Recorded
                  </TH>
                  <TH role="columnheader" className="w-[1%]">
                    Stage
                  </TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {orders.map((o) => (
                  <TR key={o.orderId} role="row" clickable className={cn(S.row, "relative")}>
                    <td role="cell" className={cell(ROOMY, { full: true })}>
                      <PatientCell
                        name={o.patientName}
                        href={`/lab/results/${o.orderId}`}
                        uhid={o.uhid}
                        age={o.age}
                        sex={o.sex}
                        stretch
                      />
                    </td>
                    <td role="cell" data-label="Investigation" className={cell(ROOMY, { label: true, full: true })}>
                      <span className="font-medium text-ink wrap-anywhere">{o.testName}</span>
                      {o.amended && <AmendedBadge className="ml-[8px]" />}
                    </td>
                    <td role="cell" data-label="Critical Values" className={cell(undefined, { label: true, full: true })}>
                      <ul className="flex flex-col gap-[4px] @min-[660px]:py-[8px]">
                        {o.values.map((v, i) => (
                          <li
                            key={i}
                            className="flex items-start gap-[6px] text-label font-medium tnum text-critical"
                          >
                            <AlertTriangle size={13} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
                            {/* criticalValueText's (or amendedValueText's) words, the value and its unit one unit,
                                so a narrow line breaks after the analyte, never between "6.9" and "mmol/L". */}
                            <span>
                              {v.analyte}{" "}
                              <span className="whitespace-nowrap">
                                {v.value}
                                {v.unit ? ` ${v.unit}` : ""}
                              </span>
                              {v.amended ? ` (originally ${v.original ?? "not reported"})` : ""}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td
                      role="cell"
                      data-label="Recorded"
                      className={cell("text-label tnum text-ink-2", { label: true })}
                    >
                      <DateTimeUnits at={o.at} />
                    </td>
                    <td role="cell" data-label="Stage" className={cell(undefined, { label: true })}>
                      {/* Results are on file, so the order is entered or released. */}
                      <StageBadge stage={o.released ? "validated" : "resulted"} />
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

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
