import Link from "next/link";
import { ArrowLeft, Files } from "lucide-react";
import { cn, fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip, Stat } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { getCaseRecords, recordChapters } from "../_lib/data";
import { Code, DiagnosisTypeBadge, CaseSheetMark } from "../_lib/ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The coded register. Every episode medical records has already coded,
 * filterable by ICD-10 chapter — how a records room is actually browsed.
 */
export default async function CaseRecordsPage({
  searchParams,
}: {
  searchParams: Promise<{ chapter?: string }>;
}) {
  await requirePageAccess();
  const { chapter } = await searchParams;
  const all = await getCaseRecords();
  const chapters = recordChapters(all);
  const rows = chapter ? all.filter((r) => r.codes.some((c) => c.chapter === chapter)) : all;
  const incomplete = all.filter((r) => !r.sheet.complete).length;

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/mrd" className="inline-flex items-center gap-1 hover:text-accent">
            <ArrowLeft size={12} />
            Coding Worklist
          </Link>
        }
        title="Case Records"
        subtitle={`${all.length} coded episode${all.length === 1 ? "" : "s"}`}
      />

      <StatStrip>
        <Stat label="Coded Records" value={all.length} />
        <Stat label="Incomplete Sheets" value={incomplete} tone={incomplete > 0 ? "critical" : "default"} />
        <Stat label="Chapters Represented" value={chapters.length} />
      </StatStrip>

      {chapters.length > 0 && (
        <div className="mb-3 flex flex-wrap gap-1.5">
          <Link
            href="/mrd/records"
            className={cn(
              "rounded-full border px-2.5 py-1 text-[11px] font-medium",
              !chapter
                ? "border-accent bg-accent-soft text-accent"
                : "border-line-2 text-ink-2 hover:bg-surface-3"
            )}
          >
            All chapters
          </Link>
          {chapters.map((c) => (
            <Link
              key={c.chapter}
              href={`/mrd/records?chapter=${encodeURIComponent(c.chapter)}`}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-medium",
                chapter === c.chapter
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-line-2 text-ink-2 hover:bg-surface-3"
              )}
            >
              {c.chapter} <span className="tnum text-ink-3">· {c.records}</span>
            </Link>
          ))}
        </div>
      )}

      <Panel bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<Files size={20} />}
            title="No case records"
            message="Nothing has been coded yet under this filter."
            action={
              chapter ? (
                <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
                  Show all chapters
                </Link>
              ) : (
                <Link href="/mrd" className={buttonVariants({ variant: "secondary" })}>
                  Go to Coding Worklist
                </Link>
              )
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>Type</TH>
                <TH>Department</TH>
                <TH numeric>Stay</TH>
                <TH>Primary Diagnosis</TH>
                <TH>Secondary</TH>
                <TH>Case Sheet</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.encounterId}>
                  <TD>
                    <span className="font-medium text-ink">{r.patientName}</span>
                    <span className="block font-mono text-[11.5px] font-normal tnum text-ink-3">{r.uhid}</span>
                  </TD>
                  <TD className="uppercase text-ink-3">{r.encounterType}</TD>
                  <TD className="text-ink-2">{r.department}</TD>
                  <TD numeric>{r.stayDays > 0 ? `${r.stayDays} d` : "–"}</TD>
                  <TD>
                    {r.primary ? (
                      <span className="flex items-center gap-1.5">
                        <DiagnosisTypeBadge type="primary" />
                        <Code>{r.primary.code}</Code>
                        <span className="max-w-[200px] truncate text-ink-2">{r.primary.title}</span>
                      </span>
                    ) : (
                      "–"
                    )}
                  </TD>
                  <TD className="text-ink-3">
                    {r.secondaries.length > 0 ? `+${r.secondaries.length}` : "–"}
                  </TD>
                  <TD>
                    <CaseSheetMark sheet={r.sheet} />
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
