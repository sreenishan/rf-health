import Link from "next/link";
import { FileSearch } from "lucide-react";
import { fmtDate } from "@/lib/utils";
import { PageHeader, Panel, EmptyState, StatStrip, Stat } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { buttonVariants } from "@/components/ui/button";
import { getCodingWorklist, getCaseRecords, mrdPosition } from "./_lib/data";
import { CaseSheetMark } from "./_lib/ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

/**
 * The coding backlog — finished episodes with no ICD-10 code against them yet,
 * oldest discharge first. This is the desk's entire job: work the list to zero.
 */
export default async function MrdWorklistPage() {
  const user = await requirePageAccess();
  // Coding is medical records': anyone else (the administrator, D-09) views the case.
  const codes = canAct(user.role, "codeEncounter");
  const now = new Date();
  const worklist = await getCodingWorklist(now);
  const records = await getCaseRecords(undefined, now);
  const pos = await mrdPosition(worklist, records);

  if (pos.masterSize === 0) {
    // Masters is the administrator's: the medical records desk is told whom to ask, not given a link it cannot open.
    const canOpenMaster = canAccess(user.role, "/masters/icd");
    return (
      <>
        <PageHeader title="Coding Worklist" subtitle="Medical Records" />
        <Panel>
          <EmptyState
            icon={<FileSearch size={20} />}
            title="No ICD-10 master loaded"
            message={
              canOpenMaster
                ? "Coding needs a code list to search against. Load the ICD-10 master from Masters before this worklist can be worked."
                : "Coding needs a code list to search against. Ask the administrator to load the ICD-10 master in Masters; this worklist can be worked once it is there."
            }
            action={
              canOpenMaster ? (
                <Link href="/masters/icd" className={buttonVariants({ variant: "secondary" })}>
                  Go to ICD-10 Master
                </Link>
              ) : undefined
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
          <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
            Case Records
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
            action={
              <Link href="/mrd/records" className={buttonVariants({ variant: "secondary" })}>
                View Case Records
              </Link>
            }
          />
        ) : (
          <Table>
            <THead>
              <TR>
                <TH>Patient</TH>
                <TH>Type</TH>
                <TH>Consultant</TH>
                <TH>Closed</TH>
                <TH numeric>Stay</TH>
                <TH>Diagnosis</TH>
                <TH>Case Sheet</TH>
                <TH>
                  <span className="sr-only">Actions</span>
                </TH>
              </TR>
            </THead>
            <TBody>
              {worklist.map((r) => (
                <TR key={r.encounterId}>
                  <TD>
                    <span className="font-medium text-ink">{r.patientName}</span>
                    <span className="ml-1.5 text-ink-3">{r.age}/{r.sex}</span>
                    <span className="block font-mono text-[11.5px] font-normal tnum text-ink-3">{r.uhid}</span>
                  </TD>
                  <TD className="uppercase text-ink-3">{r.encounterType}</TD>
                  <TD className="whitespace-nowrap">
                    {r.consultantName}
                    <span className="block text-[12px] text-ink-3">{r.department}</span>
                  </TD>
                  <TD className="whitespace-nowrap tnum">{fmtDate(r.closedAt)}</TD>
                  <TD numeric>{r.stayDays > 0 ? `${r.stayDays} d` : "–"}</TD>
                  <TD className="max-w-[220px] truncate text-ink-2">{r.diagnosis ?? "–"}</TD>
                  <TD>
                    <CaseSheetMark sheet={r.sheet} />
                  </TD>
                  <TD>
                    <Link
                      href={`/mrd/${r.encounterId}`}
                      aria-label={`${codes ? "Code" : "View"} ${r.patientName}, ${r.uhid}`}
                      className={buttonVariants({ size: "sm", variant: "secondary" })}
                    >
                      {codes ? "Code" : "View"}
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
