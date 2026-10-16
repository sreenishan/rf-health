import Link from "next/link";
import { FileCheck, Printer } from "lucide-react";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TDCode, TH, THead, TR } from "@/components/ui/table";
import { addendaFor, reportedRows } from "../_lib/queries";
import { ModalityTag } from "../_lib/ui";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Reported studies — every study a radiologist has signed, newest first. The
 * impression is carried in the list because it is the line a ward round wants;
 * the full report is one click away on the letterhead. A report with addenda
 * (GAP-008) says how many, beside its impression.
 */
export default async function ReportedStudiesPage() {
  await requirePageAccess();
  const now = new Date();
  const rows = await reportedRows();
  const addenda = await addendaFor(rows.map((r) => r.order.id));
  const today = rows.filter((r) => r.report && sameDay(r.report.reportedAt, now)).length;

  const byModality = new Map<string, number>();
  for (const r of rows) {
    byModality.set(r.order.modality, (byModality.get(r.order.modality) ?? 0) + 1);
  }

  return (
    <>
      <PageHeader
        title="Reported Studies"
        subtitle={`Imaging department · ${fmtDate(now)}`}
        actions={
          <Link href="/radiology" className={buttonVariants({ variant: "secondary" })}>
            Worklist
          </Link>
        }
      />

      {rows.length > 0 && (
        <StatStrip className="py-3">
          <Figure label="Reported Today" value={today} />
          <Figure label="Reports on File" value={rows.length} />
          {[...byModality.entries()].map(([m, n]) => (
            <Figure key={m} label={m} value={n} />
          ))}
        </StatStrip>
      )}

      <Panel title="Signed Reports" bodyClassName="p-0">
        {rows.length === 0 ? (
          <EmptyState
            icon={<FileCheck size={26} strokeWidth={1.5} />}
            title="No study has been reported yet"
            message="A study appears here once a radiologist signs its report. Performed studies waiting to be read are on the worklist."
            action={
              <Link href="/radiology" className={buttonVariants({ size: "md" })}>
                Go to the worklist
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH className="w-[132px]">UHID</TH>
                <TH className="w-[230px]">Study</TH>
                <TH className="w-[96px]">Modality</TH>
                <TH>Impression</TH>
                <TH className="w-[150px]">Reported</TH>
                <TH className="w-[160px]">Radiologist</TH>
                <TH className="w-[112px]" />
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.order.id}>
                  <TD className="whitespace-nowrap">
                    <Link
                      href={`/radiology/report/${r.order.id}`}
                      className="font-semibold tracking-[-0.005em] text-ink hover:text-accent hover:underline"
                    >
                      {r.patient.name}
                    </Link>
                  </TD>
                  <TDCode>{r.patient.uhid}</TDCode>
                  <TD className="text-ink">{r.order.studyName}</TD>
                  <TD>
                    <ModalityTag modality={r.order.modality} />
                  </TD>
                  <TD className="max-w-0 truncate text-[12px] text-ink-2">
                    {addenda.has(r.order.id) && (
                      <Badge tone="done" className="mr-2">
                        {addenda.get(r.order.id)!.length === 1
                          ? "Addendum"
                          : `${addenda.get(r.order.id)!.length} addenda`}
                      </Badge>
                    )}
                    {r.report?.impression ?? "–"}
                  </TD>
                  <TD className="tnum text-[12px] text-ink-2">
                    {fmtDateTime(r.report?.reportedAt)}
                  </TD>
                  <TD className="text-[12px] text-ink-2">{r.reportedBy?.name ?? "–"}</TD>
                  <TD className="text-right">
                    <Link
                      href={`/print/radiology-report/${r.order.id}`}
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
