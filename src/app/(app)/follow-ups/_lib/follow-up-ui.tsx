import Link from "next/link";
import { XCircle } from "lucide-react";
import { cancelFollowUp } from "@/app/actions/follow-up";
import { APPOINTMENT_STATUS } from "@/lib/constants";
import {
  ATTENDED,
  FOLLOW_UP_STATUS,
  FOLLOW_UP_TONE,
  followUpFlags,
  type FollowUpRow,
  type FollowUpStatus,
} from "@/lib/follow-up";
import { ENTERED_IN_ERROR } from "@/lib/visit-closure";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { Input } from "@/components/ui/field";
import { HeldName } from "@/components/nowrap-units";
import { STACK_860 } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";

/**
 * The follow-up module's shared pieces: the status badge with its derived
 * flags, the outcome line, the cancel form and the history table. Used by the
 * worklist, the follow-up record, the consultation screen and the patient record.
 */

type Row = Pick<
  FollowUpRow,
  | "status"
  | "dueOn"
  | "appointmentId"
  | "appointmentStatus"
  | "appointmentVisitStatus"
  | "appointmentSlotAt"
  | "statusAt"
  | "cancelReason"
>;

/**
 * Why a lapsed follow-up's appointment came to nothing: `badge`, the warning
 * beside its status; `happened`, what became of an attended one's arrival,
 * said in place of "Attended" (the review never happened).
 */
function lapsedLabel(f: Row): { badge: string; happened: string } {
  if (f.appointmentStatus === "no_show") return { badge: "Missed, book again", happened: "Missed" };
  // Entered in Error also cancels the appointment its arrival opened.
  if (f.appointmentVisitStatus === ENTERED_IN_ERROR) {
    return { badge: "Appointment cancelled", happened: "Arrival entered in error" };
  }
  if (f.appointmentStatus === "cancelled") return { badge: "Appointment cancelled", happened: "Appointment cancelled" };
  // Arrived, but the visit was closed without a consultation (Left Without Being Seen).
  return { badge: "Not seen, book again", happened: "Arrived, not seen" };
}

/** The stored status, then whatever is derived from it: overdue, booked late, appointment lapsed. */
export function FollowUpBadges({ f, now = new Date() }: { f: Row; now?: Date }) {
  const flags = followUpFlags(f, now);
  const status = f.status as FollowUpStatus;
  return (
    <span className="inline-flex flex-wrap items-center gap-[6px]">
      {flags.lapsed && status === ATTENDED ? (
        <Badge tone="neutral" dot>
          {lapsedLabel(f).happened}
        </Badge>
      ) : (
        <Badge tone={FOLLOW_UP_TONE[status] ?? "neutral"} dot>
          {FOLLOW_UP_STATUS[status] ?? f.status}
        </Badge>
      )}
      {flags.overdue && <Badge tone="warn">Overdue</Badge>}
      {flags.lapsed && <Badge tone="warn">{lapsedLabel(f).badge}</Badge>}
      {flags.late && <Badge tone="warn">After due date</Badge>}
    </span>
  );
}

/** What became of it, in one line: the appointment, the visit, or the reason it was withdrawn. */
export function FollowUpOutcome({ f, canOpenAppointments }: { f: Row; canOpenAppointments: boolean }) {
  const appt =
    f.appointmentId && f.appointmentSlotAt ? (
      canOpenAppointments ? (
        <Link href={`/appointments/${f.appointmentId}`} className="font-medium text-accent hover:underline">
          {fmtDateTime(f.appointmentSlotAt)}
        </Link>
      ) : (
        <span className="font-medium text-ink">{fmtDateTime(f.appointmentSlotAt)}</span>
      )
    ) : null;
  const apptStatus = f.appointmentStatus
    ? APPOINTMENT_STATUS[f.appointmentStatus as keyof typeof APPOINTMENT_STATUS] ?? f.appointmentStatus
    : null;

  switch (f.status) {
    case "recommended":
      return <span className="text-ink-3">Not booked yet</span>;
    case "booked":
      return (
        <span className="text-ink-2">
          Appointment {appt}
          {apptStatus && <span className="text-ink-3"> · {apptStatus}</span>}
        </span>
      );
    case "attended":
      // Arrived, but the visit was closed without a consultation: say what happened.
      if (followUpFlags(f).lapsed) {
        return (
          <span className="text-ink-2">
            {lapsedLabel(f).happened}
            {appt && <> · appointment {appt}</>}
          </span>
        );
      }
      return (
        <span className="text-ink-2">
          Attended{f.statusAt ? ` ${fmtDate(f.statusAt)}` : ""}
          {appt && <> · appointment {appt}</>}
        </span>
      );
    case "cancelled":
      return (
        <span className="text-ink-2">
          Cancelled{f.statusAt ? ` ${fmtDate(f.statusAt)}` : ""}: {f.cancelReason ?? "no reason recorded"}
          {appt && <span className="text-ink-3"> · appointment {appt}</span>}
        </span>
      );
    default:
      return <span className="text-ink-3">–</span>;
  }
}

const CANCEL_SUGGESTIONS = [
  "Patient declined the review",
  "Review no longer needed",
  "Patient reviewed at another visit",
  "Recorded in error",
];

/**
 * Withdraw an open follow-up. The reason is free text (suggestions offered) and
 * required. `returnTo` brings the user back to the screen they cancelled from.
 */
export function CancelFollowUpForm({
  followUpId,
  returnTo,
  booked,
}: {
  followUpId: number;
  returnTo: string;
  /** Booked: say that the appointment itself stays. */
  booked: boolean;
}) {
  const listId = `follow-up-cancel-reasons-${followUpId}`;
  const inputId = `follow-up-cancel-reason-${followUpId}`;
  return (
    <form action={cancelFollowUp} id="cancel-follow-up">
      <NoImplicitSubmit />
      <input type="hidden" name="followUpId" value={followUpId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <div className="flex flex-col gap-[8px] sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="mb-[6px] block text-[12.5px] font-medium leading-[16px] text-ink-2">
            Reason for cancelling
            <span className="ml-0.5 text-critical" aria-hidden>
              *
            </span>
          </label>
          <Input id={inputId} name="cancelReason" required list={listId} autoComplete="off" maxLength={200} />
          <datalist id={listId}>
            {CANCEL_SUGGESTIONS.map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </div>
        {/* An outline danger button, as Cancel Appointment (UI-14): final, but not the loudest control on the screen. */}
        <SubmitButton variant="danger-outline">
          <XCircle size={15} strokeWidth={2} />
          Cancel Follow-up
        </SubmitButton>
      </div>
      {booked && (
        <p className="mt-[8px] text-[12px] leading-[16px] text-ink-3">
          The appointment it is booked for stays in the diary. Cancel it on the appointment if the slot should be freed.
        </p>
      )}
    </form>
  );
}

/** A patient's follow-ups, newest first: when and by whom, due, what for, and how it ended. */
export function FollowUpHistoryTable({
  rows,
  now = new Date(),
  canOpenAppointments,
  canOpenFollowUps,
}: {
  rows: FollowUpRow[];
  now?: Date;
  canOpenAppointments: boolean;
  canOpenFollowUps: boolean;
}) {
  // The patient record's tab is full width: a table from 860px of card (a 1024 window gives it about 900px),
  // stacked records below (STACK_860), so the status and the outcome's links never go behind a sideways
  // scroll. The long cells wrap: the instructions and the outcome in place, the recommendation between its
  // date and the consultant's name.
  const S = STACK_860;
  const top = "@min-[860px]:py-[12px] @min-[860px]:align-top";
  return (
    <div className="@container">
      <Table role="table" className={S.table}>
        <THead role="rowgroup" className={S.head}>
          <tr role="row">
            <TH role="columnheader">Due</TH>
            <TH role="columnheader">Consultant</TH>
            <TH role="columnheader">Instructions</TH>
            <TH role="columnheader">Status</TH>
            <TH role="columnheader">Outcome</TH>
            <TH role="columnheader">Recommended</TH>
          </tr>
        </THead>
        <TBody role="rowgroup" className={S.body}>
          {rows.map((f) => (
            <TR key={f.id} role="row" className={S.row}>
              <td role="cell" data-label="Due" className={cn(S.cell, S.labelled, top, "whitespace-nowrap font-medium tnum")}>
                {canOpenFollowUps ? (
                  <Link href={`/follow-ups/${f.id}`} className="text-ink hover:text-accent hover:underline">
                    {fmtDate(f.dueOn)}
                  </Link>
                ) : (
                  fmtDate(f.dueOn)
                )}
              </td>
              <td role="cell" data-label="Consultant" className={cn(S.cell, S.labelled, top, "text-ink-2 @min-[860px]:whitespace-nowrap")}>
                <HeldName name={f.consultantName} />
              </td>
              <td role="cell" data-label="Instructions" className={cn(S.cell, S.labelled, S.full, top, "text-[13px] text-ink")}>
                {/* The width caps sit on the text, not the cell: max-width on a table cell is not reliable. The whole
                    instruction is the clamp's tooltip. */}
                <span className="line-clamp-3 whitespace-pre-line @min-[860px]:max-w-[320px]" title={f.instructions}>
                  {f.instructions}
                </span>
              </td>
              <td role="cell" data-label="Status" className={cn(S.cell, S.labelled, top)}>
                <FollowUpBadges f={f} now={now} />
              </td>
              <td role="cell" data-label="Outcome" className={cn(S.cell, S.labelled, top, "text-[13px]")}>
                <span className="block max-w-[300px]">
                  <FollowUpOutcome f={f} canOpenAppointments={canOpenAppointments} />
                </span>
              </td>
              <td role="cell" data-label="Recommended" className={cn(S.cell, S.labelled, top, "text-[13px] text-ink-3")}>
                <span className="whitespace-nowrap">
                  {fmtDate(f.createdAt)}
                  {f.createdByName ? " ·" : ""}
                </span>
                {f.createdByName ? (
                  <>
                    {" "}
                    <span className="whitespace-nowrap">{f.createdByName}</span>
                  </>
                ) : null}
              </td>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
