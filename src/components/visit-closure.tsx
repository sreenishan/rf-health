import { XCircle } from "lucide-react";
import { closeVisit } from "@/app/actions/visit";
import { ENCOUNTER_STATUS, VISIT_CLOSURE_REASONS, type VisitClosure } from "@/lib/constants";
import { CLOSURE_NOTE_MAX, isClosedVisit } from "@/lib/visit-closure";
import { cn, fmtDateTime } from "@/lib/utils";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/badge";
import { Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";

/**
 * Closing a visit without a consultation (Entered in Error, Left Without Being
 * Seen; rules in @/lib/visit-closure): the compact control on a queue row, and
 * how a closed visit reads on its record.
 */

/** A visit's closure as stored (migration 0012), with the closer's name. */
export type ClosureFacts = {
  status: string;
  closedReason: string | null;
  closedNote: string | null;
  closedAt: Date | null;
  closedByName: string | null;
};

/** "Wrong patient · closed by Priya Nair · 15 Oct 2026, 10:42", then the note. Nothing for an open visit. */
export function VisitClosureLine({ c, className }: { c: ClosureFacts; className?: string }) {
  if (!isClosedVisit(c.status)) return null;
  return (
    <span data-visit-closure className={cn("block text-[11.5px] leading-snug text-ink-3", className)}>
      <span className="font-medium text-ink-2">{c.closedReason ?? "Reason not recorded"}</span>
      {" · closed by "}
      {c.closedByName ?? "an unknown user"}
      {c.closedAt && <span className="tnum"> · {fmtDateTime(c.closedAt)}</span>}
      {c.closedNote && <span className="block whitespace-pre-line text-ink-2">Note: {c.closedNote}</span>}
    </span>
  );
}

/** In place of a closed visit's work surface (the note, the vitals form): what happened, and that it is final. */
export function VisitClosedPanel({ c, className }: { c: ClosureFacts; className?: string }) {
  if (!isClosedVisit(c.status)) return null;
  return (
    <Panel
      title="Visit Closed"
      actions={<StatusBadge status={c.status} />}
      className={className}
      bodyClassName="px-[20px] py-[14px]"
    >
      <p className="text-[13px] leading-[19px] text-ink">
        This visit was closed as {ENCOUNTER_STATUS[c.status as VisitClosure]} without a consultation. Nothing more
        can be recorded on it.
      </p>
      <VisitClosureLine c={c} className="mt-[6px] text-[12.5px]" />
    </Panel>
  );
}

/**
 * "Close visit" on a queue row: a fold-out with the reason (only the closures
 * `offered`, as closuresOffered gives them for this role and visit) and an
 * optional note. Nothing is chosen in advance. Renders nothing when no closure
 * is offered.
 */
export function CloseVisitControl({
  encounterId,
  offered,
  returnTo,
  className,
}: {
  encounterId: number;
  offered: VisitClosure[];
  /** The screen to come back to, refusals included. */
  returnTo: string;
  className?: string;
}) {
  if (offered.length === 0) return null;
  const options = (closure: VisitClosure) =>
    VISIT_CLOSURE_REASONS[closure].map((r) => (
      <option key={r} value={r}>
        {r}
      </option>
    ));
  return (
    <details className={cn("group relative z-[1] text-left", className)} data-close-visit={encounterId}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-[5px] whitespace-nowrap rounded-[6px] text-[11.5px] font-medium text-ink-3 hover:text-critical [&::-webkit-details-marker]:hidden">
        <XCircle size={12} strokeWidth={2} aria-hidden />
        Close visit
      </summary>
      <form action={closeVisit} className="mt-[6px] flex min-w-[208px] flex-col gap-[6px]">
        <NoImplicitSubmit />
        <input type="hidden" name="encounterId" value={encounterId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <Select
          name="reason"
          required
          defaultValue=""
          aria-label="Reason for closing the visit"
          className="h-[30px] text-[12.5px]"
        >
          <option value="" disabled>
            Reason…
          </option>
          {offered.map((closure) => (
            <optgroup key={closure} label={ENCOUNTER_STATUS[closure]}>
              {options(closure)}
            </optgroup>
          ))}
        </Select>
        <Input
          name="note"
          maxLength={CLOSURE_NOTE_MAX}
          autoComplete="off"
          placeholder="Note (optional)"
          aria-label="Note (optional)"
          className="h-[30px] text-[12.5px]"
        />
        <SubmitButton size="sm" variant="danger" className="w-full">
          Close Visit
        </SubmitButton>
        <span className="text-[11px] leading-snug text-ink-3">Final: the visit leaves the queues.</span>
      </form>
    </details>
  );
}
