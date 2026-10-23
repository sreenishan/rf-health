import Link from "next/link";
import { AlertTriangle, ClipboardCheck, FileCheck, FlaskConical } from "lucide-react";
import { cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { CardTitle } from "@/components/ui/card";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { FigureCard } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { AmendedBadge } from "@/components/result-corrections";
import { CRITICAL_ROW, FlagSummary, StageBadge } from "../_lib/ui";
import { waitedFor } from "../_lib/analytes";
import {
  CRITICAL_WINDOW_HOURS,
  amendedValueText,
  criticalOrders,
  criticalValueText,
  labRows,
  type LabRow,
} from "../_lib/queries";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The analyser bench, in the two states a technician and a pathologist care
 * about: samples on the bench with no numbers against them yet, and panels that
 * have numbers but no signature. The second list is the one that matters — an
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
 * The row's identity cell: the name, stretched over the whole row as its one
 * link to the order, the UHID and age / sex under it.
 */
function PatientCellTD({ row }: { row: LabRow }) {
  return (
    <TD className="py-[10px]">
      <PatientCell
        name={row.patient.name}
        href={`/lab/results/${row.order.id}`}
        uhid={row.patient.uhid}
        age={row.patient.age}
        sex={row.patient.sex}
        stretch
      />
    </TD>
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
        {/* ── Entered but not released: the queue a pathologist works ──────── */}
        <Panel
          className={toRelease.length > 0 ? "border-warn-border" : undefined}
          title={
            <div className="flex min-w-0 flex-1 items-start gap-[8px]">
              {toRelease.length > 0 && (
                <span aria-hidden className="mt-[7px] h-[6px] w-[6px] shrink-0 rounded-full bg-warn" />
              )}
              <CardTitle
                title="Awaiting Release"
                note="entered on the bench, not yet released, so these cannot be printed"
              />
            </div>
          }
          bodyClassName="p-0"
        >
          {toRelease.length === 0 ? (
            <EmptyState
              variant="compact"
              icon={<ClipboardCheck strokeWidth={1.75} />}
              title="Nothing is waiting on a pathologist"
              message="Every panel entered so far has been released and is printable from the released reports screen."
            />
          ) : (
            <Table aria-label="Results awaiting release">
              <THead className="bg-warn-soft [&_th]:border-warn-border">
                <tr>
                  <TH className="min-w-[200px]">Patient</TH>
                  <TH className="min-w-[180px]">Investigation</TH>
                  <TH className="w-[1%]">Sample No.</TH>
                  <TH numeric className="w-[1%]">
                    Analytes
                  </TH>
                  <TH className="min-w-[150px]">Abnormal</TH>
                  <TH className="w-[1%]">Entered</TH>
                  <TH className="w-[1%]" srLabel="Action" />
                </tr>
              </THead>
              <TBody>
                {toRelease.map((r) => (
                  <TR
                    key={r.order.id}
                    clickable
                    data-critical-row={r.flags.critical > 0 || undefined}
                    className={cn("relative hover:bg-warn-soft/50", r.flags.critical > 0 && CRITICAL_ROW)}
                  >
                    <PatientCellTD row={r} />
                    <TD className="font-medium text-ink">{r.order.testName}</TD>
                    <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                    <TD numeric className="text-ink-2">
                      {r.resultCount}
                    </TD>
                    <TD>
                      <FlagSummary flags={r.flags} abnormal={r.abnormalCount} total={r.resultCount} />
                    </TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">
                      {r.enteredAt ? fmtTime(r.enteredAt) : "–"}
                    </TD>
                    <TD className="text-right">
                      <span className={buttonVariants({ variant: "secondary", size: "sm" })}>
                        {releases ? "Review & Release" : "View"}
                      </span>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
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
                <Link href="/lab" className={buttonVariants({ size: "md" })}>
                  Go to Pending Samples
                </Link>
              }
            />
          ) : (
            <Table aria-label="Samples on the bench">
              <THead>
                <tr>
                  <TH className="min-w-[200px]">Patient</TH>
                  <TH className="min-w-[180px]">Investigation</TH>
                  <TH className="w-[1%]">Sample No.</TH>
                  <TH>Specimen</TH>
                  <TH className="w-[1%]">Collected</TH>
                  <TH className="w-[1%]">On Bench</TH>
                  <TH className="w-[1%]" srLabel="Action" />
                </tr>
              </THead>
              <TBody>
                {toEnter.map((r) => (
                  <TR key={r.order.id} clickable className="relative">
                    <PatientCellTD row={r} />
                    <TD className="font-medium text-ink">{r.order.testName}</TD>
                    <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                    <TD className="text-label text-ink-2">{r.sample?.specimen ?? "–"}</TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">
                      {r.sample ? fmtTime(r.sample.collectedAt) : "–"}
                    </TD>
                    <TD className="whitespace-nowrap text-label tnum text-ink-2">
                      {r.sample ? waitedFor(r.sample.collectedAt, now) : "–"}
                    </TD>
                    <TD className="text-right">
                      <span className={buttonVariants({ size: "sm" })}>{enters ? "Enter Results" : "View"}</span>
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

/**
 * Every lab order with a critical value written in the alert window (entered,
 * or corrected or amended to it), newest first, one row per order listing its
 * critical analytes as they stand, an amended order marked Amended and an
 * amended value shown with the value first released. The
 * dashboard and header alerts show the newest few of these one by one; this is
 * the whole list. Nothing here marks an alert as seen.
 *
 * No page breadcrumb: the header's breadcrumb is the one, and Show All Results
 * is the way back to Result Entry.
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
        actions={
          <Link href="/lab/results" className={buttonVariants({ variant: "secondary" })}>
            <FlaskConical size={14} strokeWidth={2} aria-hidden />
            Show All Results
          </Link>
        }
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
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <Table aria-label="Orders with critical values">
            <THead>
              <tr>
                <TH className="min-w-[200px]">Patient</TH>
                <TH className="min-w-[180px]">Investigation</TH>
                <TH className="min-w-[220px]">Critical Values</TH>
                <TH className="w-[1%]">Recorded</TH>
                <TH className="w-[1%]">Stage</TH>
              </tr>
            </THead>
            <TBody>
              {orders.map((o) => (
                <TR key={o.orderId} clickable className="relative">
                  <TD className="py-[10px]">
                    <PatientCell name={o.patientName} href={`/lab/results/${o.orderId}`} uhid={o.uhid} stretch />
                  </TD>
                  <TD className="py-[10px]">
                    <span className="font-medium text-ink">{o.testName}</span>
                    {o.amended && <AmendedBadge className="ml-[8px]" />}
                  </TD>
                  <TD>
                    <ul className="flex flex-col gap-[4px] py-[8px]">
                      {o.values.map((v, i) => (
                        <li
                          key={i}
                          className="flex items-start gap-[6px] text-label font-medium tnum text-critical"
                        >
                          <AlertTriangle size={13} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
                          <span>{v.amended ? amendedValueText(v) : criticalValueText(v)}</span>
                        </li>
                      ))}
                    </ul>
                  </TD>
                  <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDateTime(o.at)}</TD>
                  <TD>
                    {/* Results are on file, so the order is entered or released. */}
                    <StageBadge stage={o.released ? "validated" : "resulted"} />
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

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
