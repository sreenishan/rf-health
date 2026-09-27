import Link from "next/link";
import { FileSearch } from "lucide-react";
import { fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip, Stat } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD, TDCode } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { getCodingWorklist, getCaseRecords, mrdPosition } from "./_lib/data";
import { CaseSheetMark } from "./_lib/ui";

export const dynamic = "force-dynamic";

/**
 * The coding backlog — finished episodes with no ICD-10 code against them yet,
 * oldest discharge first. This is the desk's entire job: work the list to zero.
 */
export default async function MrdWorklistPage() {
  const now = new Date();
  const worklist = await getCodingWorklist(now);
  const records = await getCaseRecords(undefined, now);
  const pos = await mrdPosition(worklist, records);

  if (pos.masterSize === 0) {
    return (
      <>
        <PageHeader title="Coding Worklist" subtitle="Medical Records" />
        <Panel>
          <EmptyState
            icon={<FileSearch size={20} />}
            title="No ICD-10 master loaded"
            message="Coding needs a code list to search against. Load the ICD-10 master from Masters before this worklist can be worked."
            action={
              <Link href="/masters/icd">
                <Button variant="secondary">Go to ICD-10 Master</Button>
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Coding Worklist"
        subtitle={`${worklist.length} episode${worklist.length === 1 ? "" : "s"} awaiting a code`}
        actions={
          <Link href="/mrd/records">
            <Button variant="secondary">Case Records</Button>
          </Link>
        }
      />

      <StatStrip>
        <Stat label="To Code" value={pos.toCode} />
        <Stat
          label="Incomplete Sheets"
          value={pos.incompleteSheets}
          tone={pos.incompleteSheets > 0 ? "critical" : "default"}
        />
        <Stat label="Coded Records" value={pos.codedRecords} />
        <Stat label="ICD-10 Master" value={`${pos.masterSize} codes`} />
      </StatStrip>

      <Panel bodyClassName="p-0">
        {worklist.length === 0 ? (
          <EmptyState
            icon={<FileSearch size={20} />}
            title="Nothing waiting to be coded"
            message="Every discharged and billed episode already carries a diagnosis code."
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>Type</TH>
                <TH>Department</TH>
                <TH>Consultant</TH>
                <TH>Closed</TH>
                <TH numeric>Stay</TH>
                <TH>Diagnosis</TH>
                <TH>Case Sheet</TH>
                <TH></TH>
              </TR>
            </THead>
            <TBody>
              {worklist.map((r) => (
                <TR key={r.encounterId}>
                  <TD>
                    <span className="font-medium text-ink">{r.patientName}</span>
                    <span className="ml-1.5 text-ink-3">{r.age}/{r.sex}</span>
                  </TD>
                  <TDCode>{r.uhid}</TDCode>
                  <TD className="uppercase text-ink-3">{r.encounterType}</TD>
                  <TD>{r.department}</TD>
                  <TD>{r.consultantName}</TD>
                  <TD>{fmtDate(r.closedAt)}</TD>
                  <TD numeric>{r.stayDays > 0 ? `${r.stayDays} d` : "–"}</TD>
                  <TD className="max-w-[220px] truncate text-ink-2">{r.diagnosis ?? "–"}</TD>
                  <TD>
                    <CaseSheetMark sheet={r.sheet} />
                  </TD>
                  <TD>
                    <Link href={`/mrd/${r.encounterId}`}>
                      <Button size="sm" variant="secondary">
                        Code
                      </Button>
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
