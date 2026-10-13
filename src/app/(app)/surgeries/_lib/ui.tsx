import Link from "next/link";
import { Scissors } from "lucide-react";
import { SURGERY_TONE, durationLabel, surgeryStatusLabel, type SurgeryStatus } from "@/lib/surgery";
import { ageSex, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { SurgeryRow } from "./queries";

/** A surgery's status with its label and tone, the same shape as every other badge. */
export function SurgeryBadge({ status }: { status: string }) {
  return (
    <Badge tone={SURGERY_TONE[status as SurgeryStatus] ?? "neutral"} dot>
      {surgeryStatusLabel(status)}
    </Badge>
  );
}

/** When a list row happens: its start, or when it was planned while it has none. */
function When({ row, dateFirst }: { row: SurgeryRow; dateFirst: boolean }) {
  if (!row.scheduledAt) {
    return (
      <>
        <span className="block font-medium text-ink-2">Not scheduled</span>
        <span className="block text-[12px] text-ink-3">Planned {fmtDate(row.createdAt)}</span>
      </>
    );
  }
  return (
    <>
      <span className="block font-medium tnum">{dateFirst ? fmtDate(row.scheduledAt) : fmtTime(row.scheduledAt)}</span>
      <span className="block text-[12px] text-ink-3 tnum">
        {dateFirst ? fmtTime(row.scheduledAt) : null}
        {dateFirst && row.durationMinutes ? " · " : null}
        {durationLabel(row.durationMinutes)}
      </span>
    </>
  );
}

/**
 * The surgery list used by the OT list and the patient record. Columns: time,
 * theatre, patient, procedure, surgeon, status. `showPatient` is off on the
 * patient's own record; `dateFirst` prints the date (any list beyond today).
 */
export function SurgeriesTable({
  rows,
  showPatient = true,
  dateFirst = true,
  canOpen,
  showReason = false,
}: {
  rows: SurgeryRow[];
  showPatient?: boolean;
  dateFirst?: boolean;
  /** Only roles that can open the surgery record get the link. */
  canOpen: boolean;
  /** Cancelled lists say why. */
  showReason?: boolean;
}) {
  return (
    <Table className="min-w-[880px]">
      <THead>
        <tr>
          <TH className="w-[140px]">{dateFirst ? "Date & Time" : "Time"}</TH>
          <TH className="w-[100px]">Theatre</TH>
          {showPatient && <TH>Patient</TH>}
          <TH>Procedure</TH>
          <TH>Surgeon</TH>
          <TH className="w-[130px]">Status</TH>
          {canOpen && <TH className="w-[72px]" srLabel="Open" />}
        </tr>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.id}>
            <TD className="whitespace-nowrap">
              <When row={r} dateFirst={dateFirst} />
            </TD>
            <TD className="whitespace-nowrap text-ink-2">{r.theatre ?? "–"}</TD>
            {showPatient && (
              <TD>
                <Link href={`/patients/${r.patientId}`} className="block whitespace-nowrap font-semibold text-ink hover:text-accent">
                  {r.patientName}
                </Link>
                <span className="block font-mono text-[11.5px] text-ink-3 tnum">
                  {r.uhid} · {ageSex(r.age, r.sex)}
                </span>
              </TD>
            )}
            <TD className="max-w-[300px]">
              <span className="block font-medium text-ink">{r.procedureName}</span>
              {showReason && r.statusReason && (
                <span className="block truncate text-[12px] text-ink-3" title={r.statusReason}>
                  Cancelled{r.statusAt ? ` ${fmtDateTime(r.statusAt)}` : ""}: {r.statusReason}
                </span>
              )}
            </TD>
            <TD className="whitespace-nowrap text-ink-2">
              {r.surgeonName}
              <span className="block text-[12px] text-ink-3">{r.department}</span>
            </TD>
            <TD>
              <SurgeryBadge status={r.status} />
            </TD>
            {canOpen && (
              <TD className="text-right">
                <Link
                  href={`/surgeries/${r.id}`}
                  className="text-[13px] font-medium text-accent hover:underline"
                  aria-label={`Open surgery: ${r.procedureName}`}
                >
                  Open
                </Link>
              </TD>
            )}
          </TR>
        ))}
      </TBody>
    </Table>
  );
}

/** The Surgeries tab of a patient record: every surgery, newest first. */
export function PatientSurgeries({
  patientName,
  rows,
  canOpen,
  planAction,
  otListAction,
}: {
  patientName: string;
  rows: SurgeryRow[];
  canOpen: boolean;
  /** "Plan Surgery", for the roles that can plan one. */
  planAction: React.ReactNode;
  /** The OT list, for roles that can open it but not plan. */
  otListAction: React.ReactNode;
}) {
  return (
    <Panel
      title="Surgeries"
      bodyClassName="p-0"
      actions={rows.length > 0 ? planAction ?? <span className="text-[12.5px] text-ink-3">Newest first</span> : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Scissors strokeWidth={1.5} />}
          title="No surgeries on record"
          message={`Surgeries planned for ${patientName} appear here with their theatre, time and status.`}
          action={planAction ?? otListAction}
        />
      ) : (
        <SurgeriesTable rows={rows} showPatient={false} canOpen={canOpen} showReason />
      )}
    </Panel>
  );
}
