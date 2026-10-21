import Link from "next/link";
import { ClipboardCheck, FlaskConical } from "lucide-react";
import { ageSex, cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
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
 * unvalidated result is invisible to the ward and unprintable, so anything
 * sitting there is work the hospital is waiting on.
 *
 * `?flag=critical` turns the screen into the critical results list instead:
 * every order with a critical value in the alert window, which is where the
 * "N more critical results" alert leads.
 */

function Figure({ label, value }: { label: string; value: number }) {
  return (
    <Stat
      label={label}
      value={
        <span className="block text-[24px] font-semibold leading-none tracking-[-0.02em]">
          {value}
        </span>
      }
    />
  );
}

function PatientCell({ row }: { row: LabRow }) {
  return (
    <TD className="whitespace-nowrap">
      <Link
        href={`/lab/results/${row.order.id}`}
        className="font-semibold tracking-[-0.005em] text-ink after:absolute after:inset-0 hover:text-accent"
      >
        {row.patient.name}
      </Link>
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
  const toValidate = rows.filter((r) => r.stage === "resulted");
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
            Released Reports
          </Link>
        }
      />

      <StatStrip className="py-3">
        <Figure label="Samples on the Bench" value={toEnter.length} />
        <Figure label="Awaiting Validation" value={toValidate.length} />
        <Figure label="Released Today" value={releasedToday} />
      </StatStrip>

      {/* ── Entered but not released — the queue a pathologist works ──────── */}
      <Panel
        className={toValidate.length > 0 ? "border-warn-border" : undefined}
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="flex items-center gap-1.5 text-[12px] font-semibold text-ink">
              {toValidate.length > 0 && <span className="h-1.5 w-1.5 rounded-full bg-warn" />}
              Awaiting Validation
            </h2>
            <span className="text-[11px] text-ink-3">
              entered on the bench, not yet released, so these cannot be printed
            </span>
          </div>
        }
        bodyClassName="p-0"
      >
        {toValidate.length === 0 ? (
          <p className="px-3 py-4 text-[12px] leading-relaxed text-ink-3">
            Nothing is waiting on a pathologist. Every panel entered so far has been released and
            is printable from the released reports screen.
          </p>
        ) : (
          <Table>
            <THead className="bg-warn-soft [&_th]:border-warn-border">
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[268px]">Investigation</TH>
                <TH className="w-[136px]">Sample No.</TH>
                <TH numeric className="w-[74px]">
                  Analytes
                </TH>
                <TH className="w-[170px]">Abnormal</TH>
                <TH className="w-[118px]">Entered</TH>
                <TH className="w-[124px]" />
              </TR>
            </THead>
            <TBody>
              {toValidate.map((r) => (
                <TR
                  key={r.order.id}
                  clickable
                  data-critical-row={r.flags.critical > 0 || undefined}
                  className={cn("relative hover:bg-warn-soft/50", r.flags.critical > 0 && CRITICAL_ROW)}
                >
                  <PatientCell row={r} />
                  <TDCode>{r.patient.uhid}</TDCode>
                  <TD className="text-ink">{r.order.testName}</TD>
                  <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                  <TD numeric className="text-ink-2">
                    {r.resultCount}
                  </TD>
                  <TD>
                    <FlagSummary flags={r.flags} abnormal={r.abnormalCount} total={r.resultCount} />
                  </TD>
                  <TD className="tnum text-[12px] text-ink-2">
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
      <Panel
        className="mt-4"
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="text-[12px] font-semibold text-ink">Samples on the Bench</h2>
            <span className="text-[11px] text-ink-3">collected and awaiting results</span>
          </div>
        }
        bodyClassName="p-0"
      >
        {toEnter.length === 0 ? (
          <EmptyState
            icon={<FlaskConical size={26} strokeWidth={1.5} />}
            title="No sample is waiting for results"
            message="Every collected sample has been resulted. Collect the next round of samples from the pending samples worklist."
            action={
              <Link href="/lab" className={buttonVariants({ size: "md" })}>
                Go to Pending Samples
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[68px] whitespace-nowrap">Age / Sex</TH>
                <TH className="w-[248px]">Investigation</TH>
                <TH className="w-[136px]">Sample No.</TH>
                <TH className="w-[168px]">Specimen</TH>
                <TH className="w-[92px]">Collected</TH>
                <TH className="w-[92px]">On Bench</TH>
                <TH className="w-[112px]" />
              </TR>
            </THead>
            <TBody>
              {toEnter.map((r) => (
                <TR key={r.order.id} clickable className="relative">
                  <PatientCell row={r} />
                  <TDCode>{r.patient.uhid}</TDCode>
                  <TD className="tnum text-[12px] text-ink-2">
                    {ageSex(r.patient.age, r.patient.sex)}
                  </TD>
                  <TD className="text-ink">{r.order.testName}</TD>
                  <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                  <TD className="text-[12px] text-ink-2">{r.sample?.specimen ?? "–"}</TD>
                  <TD className="tnum text-[12px] text-ink-2">
                    {r.sample ? fmtTime(r.sample.collectedAt) : "–"}
                  </TD>
                  <TD className="tnum text-[12px] text-ink-2">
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
        breadcrumb={
          <Link href="/lab/results" className="hover:text-accent hover:underline">
            Result Entry
          </Link>
        }
        actions={
          <Link href="/lab/results" className={buttonVariants({ variant: "secondary" })}>
            Show All Results
          </Link>
        }
      />

      <Panel
        title={`Orders with Critical Values (${orders.length})`}
        actions={
          orders.length > 0 ? (
            <span className="text-[12px] text-ink-3">
              {values} critical {values === 1 ? "value" : "values"}, newest first
            </span>
          ) : undefined
        }
        bodyClassName="p-0"
      >
        {orders.length === 0 ? (
          <EmptyState
            icon={<FlaskConical size={26} strokeWidth={1.5} />}
            title={`No critical value in the last ${CRITICAL_WINDOW_HOURS} hours`}
            message="A result flagged critical at entry is listed here for two days. Results waiting to be entered or released are on the result entry screen."
            action={
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[220px]">Investigation</TH>
                <TH>Critical Values</TH>
                <TH className="w-[150px]">Recorded</TH>
                <TH className="w-[160px]">Stage</TH>
              </TR>
            </THead>
            <TBody>
              {orders.map((o) => (
                <TR key={o.orderId} clickable className="relative">
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/lab/results/${o.orderId}`}
                      className="font-semibold tracking-[-0.005em] text-ink after:absolute after:inset-0 hover:text-accent"
                    >
                      {o.patientName}
                    </Link>
                  </TD>
                  <TDCode>{o.uhid}</TDCode>
                  <TD className="text-ink">
                    {o.testName}
                    {o.amended && <AmendedBadge className="ml-2" />}
                  </TD>
                  <TD>
                    <ul className="flex flex-col gap-1 py-[6px]">
                      {o.values.map((v, i) => (
                        <li key={i} className="tnum text-[12.5px] font-medium text-critical">
                          {v.amended ? amendedValueText(v) : criticalValueText(v)}
                        </li>
                      ))}
                    </ul>
                  </TD>
                  <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">{fmtDateTime(o.at)}</TD>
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
