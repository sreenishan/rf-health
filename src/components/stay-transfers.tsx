import { ArrowRightLeft, BedDouble, Stethoscope, UserRoundCog } from "lucide-react";
import { changeConsultant, transferBed } from "@/app/actions/transfers";
import { BED_TRANSFER_REASONS, CONSULTANT_CHANGE_REASONS } from "@/lib/constants";
import { TRANSFER_NOTE_MAX, bedPlace } from "@/lib/transfers";
import type { FreeWard, OfferedConsultant, StayMovement } from "@/lib/stay-movements";
import { inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";

/**
 * Transfers during an inpatient stay (GAP-005): the Move Patient form (nurses
 * on the ward chart, the front desk on the bed's page), the Change Consultant
 * form (doctors on the inpatient chart), and the stay's moves as a history.
 * Nothing is chosen in advance: the bed, the consultant and the reason are
 * picked every time. The server re-checks everything (src/app/actions/transfers.ts).
 */

/**
 * Move an admitted patient to a vacant bed in any ward. `fromBed` is the bed
 * the patient is in as the page was read; the server refuses the move if they
 * have been moved since, so a second click never moves them twice.
 */
export function TransferBedForm({
  admissionId,
  fromBed,
  freeWards,
  returnTo,
}: {
  admissionId: number;
  fromBed: { id: number; bedNumber: string; wardName: string };
  freeWards: FreeWard[];
  /** The screen to come back to, refusals included. */
  returnTo: string;
}) {
  if (freeWards.length === 0) {
    return (
      <p data-transfer-none className="text-[12.5px] leading-[18px] text-ink-3">
        No bed is vacant in any ward right now, so the patient cannot be moved. A bed being cleaned
        or under maintenance becomes free once it is marked ready on the Bed Board.
      </p>
    );
  }
  return (
    <form action={transferBed} data-transfer-form>
      <NoImplicitSubmit />
      <input type="hidden" name="admissionId" value={admissionId} />
      <input type="hidden" name="fromBedId" value={fromBed.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <FieldGrid>
        <Field label="Move to" required span={6}>
          <Select name="toBedId" required defaultValue="">
            <option value="" disabled>
              Choose a vacant bed…
            </option>
            {freeWards.map((w) => (
              <optgroup key={w.id} label={`${w.name} · ${inr(w.dailyRate)}/day`}>
                {w.beds.map((b) => (
                  <option key={b.id} value={b.id}>
                    {w.name} · {b.bedNumber}
                  </option>
                ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Reason" required span={6}>
          <Select name="reason" required defaultValue="">
            <option value="" disabled>
              Reason…
            </option>
            {BED_TRANSFER_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note (optional)" span={12}>
          <Input name="note" maxLength={TRANSFER_NOTE_MAX} autoComplete="off" />
        </Field>
      </FieldGrid>
      <div className="mt-[14px] flex flex-wrap items-center justify-between gap-[12px]">
        <p className="flex items-center gap-[6px] text-[12px] leading-[16px] text-ink-3">
          <BedDouble size={13} strokeWidth={2} className="shrink-0" aria-hidden />
          {bedPlace(fromBed)} goes to housekeeping for cleaning. Room rent counts no extra day.
        </p>
        <SubmitButton variant="secondary">
          <ArrowRightLeft size={15} strokeWidth={2} />
          Move Patient
        </SubmitButton>
      </div>
    </form>
  );
}

/**
 * Hand the stay to another treating consultant. `current` is the consultant as
 * the page was read; the server refuses if it has changed since.
 */
export function ChangeConsultantForm({
  admissionId,
  current,
  offered,
  returnTo,
}: {
  admissionId: number;
  current: { id: number; name: string };
  offered: OfferedConsultant[];
  returnTo: string;
}) {
  const others = offered.filter((c) => c.id !== current.id);
  if (others.length === 0) {
    return (
      <p data-consultant-none className="text-[12.5px] leading-[18px] text-ink-3">
        No other consultant is on the roster of an active specialty, so the stay cannot be handed
        over. An administrator adds consultants in Masters.
      </p>
    );
  }
  const departments = [...new Set(others.map((c) => c.department))];
  return (
    <form action={changeConsultant} data-consultant-form>
      <NoImplicitSubmit />
      <input type="hidden" name="admissionId" value={admissionId} />
      <input type="hidden" name="fromConsultantId" value={current.id} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <FieldGrid>
        <Field label="Hand over to" required span={12}>
          <Select name="toConsultantId" required defaultValue="">
            <option value="" disabled>
              Choose a consultant…
            </option>
            {departments.map((d) => (
              <optgroup key={d} label={d}>
                {others
                  .filter((c) => c.department === d)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.department}
                    </option>
                  ))}
              </optgroup>
            ))}
          </Select>
        </Field>
        <Field label="Reason" required span={12}>
          <Select name="reason" required defaultValue="">
            <option value="" disabled>
              Reason…
            </option>
            {CONSULTANT_CHANGE_REASONS.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Note (optional)" span={12}>
          <Input name="note" maxLength={TRANSFER_NOTE_MAX} autoComplete="off" />
        </Field>
      </FieldGrid>
      <div className="mt-[14px] flex justify-end">
        <SubmitButton variant="secondary">
          <UserRoundCog size={15} strokeWidth={2} />
          Change Consultant
        </SubmitButton>
      </div>
    </form>
  );
}

/** One move, as a sentence: what moved, from what to what. */
function movementText(m: StayMovement): string {
  return m.kind === "bed"
    ? `Moved from ${bedPlace(m.from)} to ${bedPlace(m.to)}`
    : `Consultant changed from ${m.from.name} (${m.from.department}) to ${m.to.name} (${m.to.department})`;
}

/**
 * The stay's moves, newest first: each bed move and change of treating
 * consultant with its reason, note, who and when. Empty: says so.
 */
export function StayMovementsList({
  movements,
  empty = "No bed moves or consultant changes during this stay.",
  className,
}: {
  movements: StayMovement[];
  empty?: string;
  className?: string;
}) {
  if (movements.length === 0) {
    return <p className={cn("px-[20px] py-[14px] text-[12.5px] text-ink-3", className)}>{empty}</p>;
  }
  return (
    <ol className={cn("divide-y divide-line", className)} data-stay-movements>
      {[...movements].reverse().map((m) => {
        const Icon = m.kind === "bed" ? BedDouble : Stethoscope;
        return (
          <li key={`${m.kind}-${m.id}`} className="flex gap-[10px] px-[20px] py-[12px]" data-movement={m.kind}>
            <Icon size={15} strokeWidth={1.75} className="mt-[2px] shrink-0 text-ink-3" aria-hidden />
            <div className="min-w-0">
              <p className="text-[13px] font-medium leading-[19px] text-ink">{movementText(m)}</p>
              <p className="mt-[2px] text-[12px] leading-[17px] text-ink-2">
                {m.reason}
                {m.note && <span className="text-ink-3"> · {m.note}</span>}
              </p>
              <p className="mt-[2px] text-[11.5px] text-ink-3">
                <span className="tnum">{fmtDateTime(m.at)}</span> · by {m.by ?? "an unknown user"}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
