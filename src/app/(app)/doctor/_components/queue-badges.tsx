import Link from "next/link";
import {
  Activity,
  Ban,
  BedDouble,
  CircleCheck,
  ClipboardCheck,
  Clock,
  Eye,
  FileText,
  LogOut,
  Receipt,
  Stethoscope,
  UserX,
} from "lucide-react";
import { ENCOUNTER_STATUS, type EncounterStatus, type VisitClosure } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { CloseVisitControl } from "@/components/visit-closure";
import { openConsultation } from "@/app/actions/clinical";
import { acuityMeta } from "@/app/(app)/appointments/_lib/scheduling";
import { StatusPill, type DashTone } from "@/app/(app)/dashboard/_components/ui";

/**
 * OPD-queue-local badges and row actions. The shared AcuityBadge and
 * StatusBadge are also used by the nurse's queue, the casualty board and other
 * screens, so the OPD Queue builds its own versions here from the same facts
 * (acuityMeta, ENCOUNTER_STATUS) and never changes the shared pieces.
 *
 * Test hooks to keep:
 *  - the triage badge carries `data-acuity="red|amber|green"` on an element
 *    inside the row, with the words "Red: immediate" / "Amber: urgent" /
 *    "Green: standard" and "Casualty";
 *  - the status badge text is the ENCOUNTER_STATUS label as a standalone text
 *    node ("Waiting", "In Consultation", "Vitals Done", ...), matched exactly;
 *  - "Open Consultation" / "View Note" stay a submit <button> in a form
 *    posting `encounterId` to openConsultation; "View Visit" / "View Note"
 *    for a non-consulting role stay a <link> to /doctor/consult/<id>;
 *  - CloseVisitControl stays as is (its `[data-close-visit]`, optgroups and
 *    NoImplicitSubmit guard live in the shared component); only its trigger
 *    is restyled from outside through `className`.
 */

/** Badges on a queue row share one height so the Patient and Status columns line up. */
const PILL = "h-[22px] px-[8px] py-0 leading-none";

/**
 * A casualty patient's triage acuity followed by "Casualty"; nothing for a
 * booked visit. The words always say the acuity; the dot and tone only repeat it.
 */
export function QueueTriageBadge({ level, className }: { level: string | null; className?: string }) {
  if (level === null) return null;
  const meta = acuityMeta(level);
  return (
    <span data-acuity={meta.value} className={cn("mt-[4px] flex flex-wrap items-center gap-x-[6px] gap-y-[2px]", className)}>
      <StatusPill tone={meta.tone as DashTone} className={PILL}>
        {meta.label}
      </StatusPill>
      <span className="text-[11px] font-medium leading-none text-ink-3">Casualty</span>
    </span>
  );
}

/**
 * The OPD queue's tone and icon per encounter status. The label is always
 * shown; the icon gives each status a shape so it never reads by colour alone.
 */
const STATUS_LOOK: Record<EncounterStatus, { tone: DashTone; icon: React.ReactNode }> = {
  waiting: { tone: "neutral", icon: <Clock strokeWidth={2.25} /> },
  vitals_done: { tone: "ok", icon: <Activity strokeWidth={2.25} /> },
  in_consultation: { tone: "info", icon: <Stethoscope strokeWidth={2.25} /> },
  consulted: { tone: "done", icon: <CircleCheck strokeWidth={2.25} /> },
  admission_advised: { tone: "warn", icon: <ClipboardCheck strokeWidth={2.25} /> },
  admitted: { tone: "done", icon: <BedDouble strokeWidth={2.25} /> },
  discharged: { tone: "done", icon: <LogOut strokeWidth={2.25} /> },
  billed: { tone: "done", icon: <Receipt strokeWidth={2.25} /> },
  entered_in_error: { tone: "neutral", icon: <Ban strokeWidth={2.25} /> },
  left_unseen: { tone: "neutral", icon: <UserX strokeWidth={2.25} /> },
};

/** The visit's encounter status: its canonical label, a tone and an icon. */
export function QueueStatusBadge({ status, className }: { status: string; className?: string }) {
  const key = status as EncounterStatus;
  const label = ENCOUNTER_STATUS[key] ?? status;
  const look = STATUS_LOOK[key];
  return (
    <StatusPill tone={look?.tone ?? "neutral"} icon={look?.icon} className={cn(PILL, className)}>
      {label}
    </StatusPill>
  );
}

/** A visible keyboard focus ring and a pressed state that respects reduced motion. */
const ACTION_STATES =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent active:translate-y-px motion-reduce:transform-none motion-reduce:active:translate-y-0";

/**
 * The row's actions: open the consultation (the doctor) or read the visit
 * (anyone else, D-09), then Close visit when a closure is offered. One column,
 * the same width on every row, so the buttons line up down the queue.
 */
export function QueueRowActions({
  encounterId,
  done,
  consults,
  offered,
}: {
  encounterId: number;
  /** The visit has been consulted (or gone further): the note is there to view. */
  done: boolean;
  /** This role may open a consultation (canAct "openConsultation"). */
  consults: boolean;
  /** The closures this role may record on this visit (closuresOffered). */
  offered: VisitClosure[];
}) {
  return (
    <div className="flex w-full min-w-0 flex-col items-stretch gap-[4px]">
      {consults ? (
        <form action={openConsultation}>
          <input type="hidden" name="encounterId" value={encounterId} />
          <SubmitButton
            size="sm"
            variant={done ? "secondary" : "primary"}
            className={cn("w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold", ACTION_STATES)}
          >
            {done ? <FileText size={14} strokeWidth={2} aria-hidden /> : <Stethoscope size={14} strokeWidth={2} aria-hidden />}
            {done ? "View Note" : "Open Consultation"}
          </SubmitButton>
        </form>
      ) : (
        // Read only (the administrator, D-09): the visit opens
        // without starting the consultation.
        <Link
          href={`/doctor/consult/${encounterId}`}
          className={buttonVariants({
            variant: "secondary",
            size: "sm",
            className: cn("w-full shrink-0 gap-[6px] whitespace-nowrap px-[12px] font-semibold", ACTION_STATES),
          })}
        >
          {done ? <FileText size={14} strokeWidth={2} aria-hidden /> : <Eye size={14} strokeWidth={2} aria-hidden />}
          {done ? "View Note" : "View Visit"}
        </Link>
      )}
      <CloseVisitControl
        encounterId={encounterId}
        offered={offered}
        returnTo="/doctor"
        className={cn(
          "self-center",
          // The trigger as a light secondary text action: a quiet chip that
          // tints on hover, shows a focus ring, and stays one line.
          "[&>summary]:h-[24px] [&>summary]:rounded-control [&>summary]:px-[8px] [&>summary]:text-[12px]",
          "[&>summary]:transition-colors [&>summary]:motion-reduce:transition-none",
          "[&>summary]:hover:bg-critical-soft [&>summary]:hover:text-critical",
          "[&>summary]:focus-visible:outline-2 [&>summary]:focus-visible:outline-offset-2 [&>summary]:focus-visible:outline-accent",
          "open:self-stretch open:[&>summary]:bg-surface-3 open:[&>summary]:text-ink-2"
        )}
      />
    </div>
  );
}
