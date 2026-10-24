import Link from "next/link";
import { Scissors } from "lucide-react";
import {
  CANCELLED,
  COMPLETED,
  DEFERRED,
  FIT,
  INVESTIGATIONS,
  NOT_FIT,
  SCHEDULED,
  SURGERY_TONE,
  durationLabel,
  surgeryStatusLabel,
  type SurgeryStatus,
} from "@/lib/surgery";
import { ageSex, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import type { PatientOrder, SurgeryRow } from "./queries";

/** A case's status with its label and tone, the same shape as every other badge. */
export function SurgeryBadge({ status }: { status: string }) {
  return (
    <Badge tone={SURGERY_TONE[status as SurgeryStatus] ?? "neutral"} dot>
      {surgeryStatusLabel(status)}
    </Badge>
  );
}

/** Two lines: what matters about when, for the row's status, and the date behind it. */
function When({ row, now }: { row: SurgeryRow; now: Date }) {
  const line = (main: React.ReactNode, sub?: React.ReactNode, tone?: "warn") => (
    <>
      <span className={tone === "warn" ? "block font-medium text-warn tnum" : "block font-medium tnum"}>{main}</span>
      {sub && <span className="block text-[12px] text-ink-3 tnum">{sub}</span>}
    </>
  );
  switch (row.status) {
    case SCHEDULED:
    case COMPLETED: {
      const at = row.scheduledAt;
      if (!at) return line("Not scheduled");
      const notClosed = row.status === SCHEDULED && at.getTime() < now.getTime();
      return line(
        fmtDate(at),
        <>
          {fmtTime(at)}
          {row.durationMinutes ? ` · ${durationLabel(row.durationMinutes)}` : null}
          {notClosed ? <span className="text-warn"> · started, not closed</span> : null}
        </>
      );
    }
    case DEFERRED:
      return line(row.reviewOn ? `Review on ${fmtDate(row.reviewOn)}` : "Deferred", row.decisionAt ? `Deferred ${fmtDate(row.decisionAt)}` : undefined);
    case INVESTIGATIONS:
      return line("Investigations", row.decisionAt ? `Asked for ${fmtDate(row.decisionAt)}` : undefined);
    case FIT:
      return line(
        row.tentativeDate ? `Tentative ${fmtDate(row.tentativeDate)}` : "No date yet",
        row.decisionAt ? `Fit since ${fmtDate(row.decisionAt)}` : undefined
      );
    case NOT_FIT:
      return line("Not fit", row.decisionAt ? fmtDate(row.decisionAt) : undefined);
    case CANCELLED:
      return line("Cancelled", row.statusAt ? fmtDate(row.statusAt) : undefined);
    default:
      return line(
        row.tentativeDate ? `Tentative ${fmtDate(row.tentativeDate)}` : "No date yet",
        `Planned ${fmtDate(row.createdAt)}`
      );
  }
}

/**
 * The case list used by the surgery list and the patient record. Columns:
 * when, theatre, patient, procedure, surgeon, status. `showPatient` is off on
 * the patient's own record. A theatre that is only preferred, not reserved,
 * says so.
 */
export function SurgeriesTable({
  rows,
  showPatient = true,
  canOpen,
  showReason = false,
  now = new Date(),
}: {
  rows: SurgeryRow[];
  showPatient?: boolean;
  /** Only roles that can open the case record get the link. */
  canOpen: boolean;
  /** Closed lists say why a case was cancelled. */
  showReason?: boolean;
  now?: Date;
}) {
  return (
    // Without the patient column (the patient record's Surgeries tab) the table needs less: 760px fits a 1024
    // window (about 900px) without scrolling.
    <Table className={showPatient ? "min-w-[900px]" : "min-w-[760px]"}>
      <THead>
        <tr>
          <TH className="w-[170px]">When</TH>
          <TH className="w-[120px]">Theatre</TH>
          {showPatient && <TH>Patient</TH>}
          <TH>Procedure</TH>
          <TH>Surgeon</TH>
          <TH className="w-[160px]">Status</TH>
          {canOpen && <TH className="w-[72px]" srLabel="Open" />}
        </tr>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.id}>
            <TD className="whitespace-nowrap">
              <When row={r} now={now} />
            </TD>
            <TD className="whitespace-nowrap text-ink-2">
              {r.theatre ?? (r.preferredTheatre ? (
                <>
                  {r.preferredTheatre}
                  <span className="block text-[12px] text-ink-3">Preferred</span>
                </>
              ) : (
                "–"
              ))}
            </TD>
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
              {showReason && r.status === CANCELLED && r.statusReason && (
                <span className="block truncate text-[12px] text-ink-3" title={r.statusReason}>
                  Cancelled{r.statusAt ? ` ${fmtDateTime(r.statusAt)}` : ""}: {r.statusReason}
                </span>
              )}
            </TD>
            <TD className="whitespace-nowrap text-ink-2">
              {r.surgeonName}
              <span className="block text-[12px] text-ink-3">{r.specialty}</span>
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

/** The Surgeries tab of a patient record: every case, newest first. */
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
  /** "Plan Surgery", for the roles that can plan one (and only while a specialty performs surgery). */
  planAction: React.ReactNode;
  /** The surgery list, for roles that can open it but not plan. */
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
          message={`Surgery cases planned for ${patientName} appear here with their review, theatre, time and status.`}
          action={planAction ?? otListAction}
        />
      ) : (
        <SurgeriesTable rows={rows} showPatient={false} canOpen={canOpen} showReason />
      )}
    </Panel>
  );
}

/** Existing orders linked to an investigations decision, each with where it stands now. */
export function LinkedOrders({ orders, canOpenReports }: { orders: PatientOrder[]; canOpenReports: boolean }) {
  return (
    <ul className="divide-y divide-line rounded-[8px] border border-line">
      {orders.map((o) => (
        <li key={`${o.kind}-${o.orderId}`} className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] px-[12px] py-[8px]">
          <span className="min-w-0 flex-1">
            <span className="block text-[13px] font-medium text-ink">{o.name}</span>
            <span className="block text-[12px] text-ink-3">
              {o.kind === "lab" ? "Laboratory" : "Radiology"} · ordered {fmtDate(o.orderedAt)}
            </span>
          </span>
          <Badge tone={o.tone} dot>
            {o.stage}
          </Badge>
          {o.correction && <Badge tone={o.kind === "lab" ? "warn" : "done"}>{o.correction}</Badge>}
          {o.reportHref && canOpenReports && (
            <Link href={o.reportHref} className="text-[12.5px] font-medium text-accent hover:underline">
              View report
            </Link>
          )}
        </li>
      ))}
    </ul>
  );
}
