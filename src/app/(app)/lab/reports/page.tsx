import Link from "next/link";
import { FileCheck, Printer } from "lucide-react";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { AmendedBadge } from "@/components/result-corrections";
import { FlagMark } from "../_lib/ui";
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
            Result Entry
          </Link>
        }
      />

      {released.length > 0 && (
        <StatStrip className="py-3">
          <Figure label="Released Today" value={today} />
          <Figure label="Reports on File" value={released.length} />
          <Figure label="With Abnormal Values" value={withAbnormal} />
        </StatStrip>
      )}

      <Panel title="Validated Reports" bodyClassName="p-0">
        {released.length === 0 ? (
          <EmptyState
            icon={<FileCheck size={26} strokeWidth={1.5} />}
            title="No report has been released yet"
            message="A report appears here once a pathologist releases the entered results. Until then it stays inside the laboratory and cannot be printed."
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
                <TH className="w-[252px]">Investigation</TH>
                <TH className="w-[136px]">Sample No.</TH>
                <TH className="w-[164px]">Released</TH>
                <TH className="w-[150px]">Released By</TH>
                <TH className="w-[158px]">Abnormal</TH>
                <TH className="w-[112px]" />
              </TR>
            </THead>
            <TBody>
              {released.map((r) => (
                <TR key={r.order.id}>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/lab/results/${r.order.id}`}
                      className="font-semibold tracking-[-0.005em] text-ink hover:text-accent hover:underline"
                    >
                      {r.patient.name}
                    </Link>
                    <span className="block font-mono text-[11.5px] font-normal tnum text-ink-3">{r.patient.uhid}</span>
                  </TD>
                  <TD className="text-ink">
                    {r.order.testName}
                    {r.order.amendedAt && <AmendedBadge className="ml-2" />}
                  </TD>
                  <TDCode>{r.sample?.sampleNo ?? "–"}</TDCode>
                  <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">{fmtDateTime(r.validatedAt)}</TD>
                  <TD className="text-[12px] text-ink-2">{r.validatedByName ?? "–"}</TD>
                  <TD>
                    {r.abnormalCount > 0 ? (
                      <span className="flex items-center gap-1.5 text-[12px] font-medium text-warn">
                        <FlagMark flag="high" />
                        {r.abnormalCount} of {r.resultCount}
                      </span>
                    ) : (
                      <span className="text-[12px] text-ink-3">All within range</span>
                    )}
                  </TD>
                  <TD className="text-right">
                    <Link
                      href={`/print/lab-report/${r.order.id}`}
                      className={buttonVariants({ variant: "secondary", size: "sm" })}
                    >
                      <Printer size={11} strokeWidth={2.5} className="text-ink-3" />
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

function sameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}
