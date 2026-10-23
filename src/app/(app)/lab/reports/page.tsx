import Link from "next/link";
import { CalendarCheck, FileCheck, FileWarning, FlaskConical, Printer, Search, SearchX } from "lucide-react";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { Input } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { FigureCard } from "@/components/figure-card";
import { PatientCell } from "@/components/patient-cell";
import { AmendedBadge } from "@/components/result-corrections";
import { CRITICAL_ROW, FlagSummary } from "../_lib/ui";
import { labRows } from "../_lib/queries";
import { REPORT_QUERY_MAX, reportMatches, reportQuery } from "../_lib/report-search";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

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
 * UI-06). Test hooks: the columns keep their order (Patient, Investigation,
 * Sample No., Released, Released By, Abnormal, the print link), each row holds
 * the UHID and one link to /print/lab-report/<id>.
 *
 * UI-37: a search over the list, a plain GET filter (`?q=`, _lib/report-search):
 * it narrows the rows already read by the patient's name, UHID, investigation
 * or sample number. The figures always count the whole archive.
 */
export default async function ReleasedReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePageAccess();
  const query = reportQuery((await searchParams).q);
  const now = new Date();
  const released = (await labRows())
    .filter((r) => r.stage === "validated")
    .sort((a, b) => (b.validatedAt?.getTime() ?? 0) - (a.validatedAt?.getTime() ?? 0));

  const today = released.filter((r) => r.validatedAt && sameDay(r.validatedAt, now)).length;
  const withAbnormal = released.filter((r) => r.abnormalCount > 0).length;
  const shown = query
    ? released.filter((r) =>
        reportMatches(
          {
            patientName: r.patient.name,
            uhid: r.patient.uhid,
            testName: r.order.testName,
            sampleNo: r.sample?.sampleNo ?? null,
          },
          query
        )
      )
    : released;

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
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
            }
          />
        ) : (
          <>
            {/* UI-37: a plain GET filter over the list (no server action, so no NoImplicitSubmit: Enter searches). */}
            <form
              method="get"
              action="/lab/reports"
              role="search"
              aria-label="Search released reports"
              className="flex flex-wrap items-center gap-x-[12px] gap-y-[10px] border-b border-line bg-surface-3/60 px-gutter-sm py-[14px] sm:px-gutter"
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
                  maxLength={REPORT_QUERY_MAX}
                  autoComplete="off"
                  aria-label="Search released reports"
                  placeholder="Patient, UHID, investigation or sample no."
                  className="pl-[32px]"
                />
              </span>
              <button type="submit" className={buttonVariants({ variant: "secondary" })}>
                Search
              </button>
              {query && (
                <>
                  <TextLink href="/lab/reports" className="text-body-sm">
                    Clear Search
                  </TextLink>
                  <span className="text-label tnum text-ink-3 sm:ml-auto">
                    {shown.length} of {released.length} {released.length === 1 ? "report" : "reports"}
                  </span>
                </>
              )}
            </form>

            {shown.length === 0 ? (
              <EmptyState
                variant="compact"
                icon={<SearchX strokeWidth={1.75} />}
                title={`No released report matches “${query}”`}
                message="Search by the patient's name, UHID, investigation or sample number."
                action={
                  <TextLink href="/lab/reports" className="text-body-sm">
                    Clear Search
                  </TextLink>
                }
              />
            ) : (
              <Table aria-label="Released laboratory reports">
                <THead>
                  <tr>
                    <TH className="min-w-[200px]">Patient</TH>
                    <TH className="min-w-[180px]">Investigation</TH>
                    <TH className="w-[1%]">Sample No.</TH>
                    <TH className="w-[1%]">Released</TH>
                    <TH>Released By</TH>
                    <TH className="min-w-[150px]">Abnormal</TH>
                    <TH className="w-[1%]" srLabel="Print" />
                  </tr>
                </THead>
                <TBody>
                  {shown.map((r) => (
                    <TR
                      key={r.order.id}
                      data-critical-row={r.flags.critical > 0 || undefined}
                      className={r.flags.critical > 0 ? CRITICAL_ROW : undefined}
                    >
                      <TD className="py-[10px]">
                        {/* One identity cell (UI-06): the name opens the order; the UHID and age / sex under it. */}
                        <PatientCell
                          name={r.patient.name}
                          href={`/lab/results/${r.order.id}`}
                          uhid={r.patient.uhid}
                          age={r.patient.age}
                          sex={r.patient.sex}
                        />
                      </TD>
                      <TD className="py-[10px]">
                        <span className="font-medium text-ink">{r.order.testName}</span>
                        {r.order.amendedAt && <AmendedBadge className="ml-[8px]" />}
                      </TD>
                      <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                      <TD className="whitespace-nowrap text-label tnum text-ink-2">{fmtDateTime(r.validatedAt)}</TD>
                      <TD className="text-label text-ink-2">{r.validatedByName ?? "–"}</TD>
                      <TD>
                        <FlagSummary flags={r.flags} abnormal={r.abnormalCount} total={r.resultCount} />
                      </TD>
                      <TD className="text-right">
                        <Link
                          href={`/print/lab-report/${r.order.id}`}
                          className={buttonVariants({ variant: "secondary", size: "sm" })}
                        >
                          <Printer size={13} strokeWidth={2} aria-hidden className="text-ink-3" />
                          Report
                        </Link>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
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
