import { Badge } from "@/components/ui/badge";
import { acuityMeta } from "@/app/(app)/appointments/_lib/scheduling";

/**
 * A casualty patient's triage acuity on an OPD queue: "Red: immediate",
 * "Amber: urgent" or "Green: standard", in the acuity's status tone, followed by
 * the word Casualty so the row says where the patient came in. A booked OPD
 * visit has no triage and shows nothing.
 */
export function AcuityBadge({ level }: { level: string | null }) {
  if (level === null) return null;
  const meta = acuityMeta(level);
  return (
    <span data-acuity={meta.value} className="mt-[4px] flex items-center gap-[6px]">
      <Badge tone={meta.tone} dot>
        {meta.label}
      </Badge>
      <span className="text-[11px] text-ink-3">Casualty</span>
    </span>
  );
}
