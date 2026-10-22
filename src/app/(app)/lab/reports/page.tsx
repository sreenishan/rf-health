import Link from "next/link";
import { FileCheck, FileWarning, FlaskConical, Printer, CalendarCheck } from "lucide-react";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { PatientCell } from "@/components/patient-cell";
import { AmendedBadge } from "@/components/result-corrections";
import { CRITICAL_ROW, FlagSummary } from "../_lib/ui";
import { LabSummary } from "../_lib/summary";
import { labRows } from "../_lib/queries";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Released reports — the only laboratory work that exists outside the
 * laboratory. Everything listed here has a pathologist's release stamped on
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
 */
export default async function ReleasedReportsPage() {
  await requirePageAccess();
  const now = new Date();
  const released = (await labRows())
    .filter((r) => r.stage === "validated")
    .sort((a, b) => (b.validatedAt?.getTime() ?? 0) - (a.validatedAt?.getTime() ?? 0));

  const today = released.filter((r) => r.validatedAt && sameDay(r.validatedAt, now)).length;
  const withAbnormal = released.filter((r) => r.abnormalCount > 0).length;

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
        <LabSummary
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
            message="A report appears here once a pathologist releases the entered results. Until then it stays inside the laboratory and cannot be printed."
            action={
              <Link href="/lab/results" className={buttonVariants({ size: "md" })}>
                Go to Result Entry
              </Link>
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
              {released.map((r) => (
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
