import Link from "next/link";
import type { VisitClosure } from "@/lib/constants";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { StatusBadge } from "@/components/ui/badge";
import { AcuityBadge } from "@/components/acuity-badge";
import { CloseVisitControl } from "@/components/visit-closure";
import { openConsultation } from "@/app/actions/clinical";

/**
 * OPD-queue-local badges and row actions. The shared AcuityBadge and
 * StatusBadge are also used by the nurse's queue, the casualty board and other
 * screens, so the OPD Queue restyles these wrappers, never the shared pieces.
 * They currently render exactly what the shared components render.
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
 *    NoImplicitSubmit guard live in the shared component).
 */

/** A casualty patient's triage acuity followed by "Casualty"; nothing for a booked visit. */
export function QueueTriageBadge({ level }: { level: string | null }) {
  return <AcuityBadge level={level} />;
}

/** The visit's encounter status. */
export function QueueStatusBadge({ status }: { status: string }) {
  return <StatusBadge status={status} />;
}

/**
 * The row's actions: open the consultation (the doctor) or read the visit
 * (anyone else, D-09), then Close visit when a closure is offered.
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
    <>
      {consults ? (
        <form action={openConsultation}>
          <input type="hidden" name="encounterId" value={encounterId} />
          <SubmitButton size="sm" variant={done ? "secondary" : "primary"} className="w-full">
            {done ? "View Note" : "Open Consultation"}
          </SubmitButton>
        </form>
      ) : (
        // Read only (the administrator, D-09): the visit opens
        // without starting the consultation.
        <Link
          href={`/doctor/consult/${encounterId}`}
          className={buttonVariants({ variant: "secondary", size: "sm", className: "w-full" })}
        >
          {done ? "View Note" : "View Visit"}
        </Link>
      )}
      <CloseVisitControl encounterId={encounterId} offered={offered} returnTo="/doctor" className="mt-[6px]" />
    </>
  );
}
