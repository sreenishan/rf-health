import { StatusPill } from "@/components/ui/badge";
import { PILL } from "@/components/queue-table-classes";
import { cn } from "@/lib/utils";
import { acuityMeta } from "@/app/(app)/appointments/_lib/scheduling";

/**
 * A casualty patient's triage acuity on an OPD queue, in the one acuity label
 * (owner decision D-41 A): "Red: immediate", "Amber: urgent" or
 * "Green: standard" on the shared status pill in the acuity's tone, followed
 * by the word Casualty so the row says where the patient came in. A booked
 * OPD visit has no triage and shows nothing.
 *
 * The words always say the acuity; the pill's dot and tone only repeat it.
 * The pill keeps the queue rows' 22px badge height, so it lines up with the
 * status pill in the same row (the OPD Queue's look, #22).
 *
 * Test hooks to keep: `data-acuity="red|amber|green"` on the wrapper, inside
 * the row, holding the label and "Casualty".
 */
export function AcuityBadge({ level, className }: { level: string | null; className?: string }) {
  if (level === null) return null;
  const meta = acuityMeta(level);
  return (
    <span
      data-acuity={meta.value}
      className={cn("mt-[4px] flex flex-wrap items-center gap-x-[6px] gap-y-[2px]", className)}
    >
      <StatusPill tone={meta.tone} className={PILL}>
        {meta.label}
      </StatusPill>
      <span className="text-[11px] font-medium leading-none text-ink-3">Casualty</span>
    </span>
  );
}
