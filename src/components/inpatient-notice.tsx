import { AlertTriangle } from "lucide-react";
import { describeStay, openStays } from "@/lib/open-stay";
import { cn } from "@/lib/utils";

/**
 * The desk's warning that a patient it is about to send to the OPD or casualty
 * is an inpatient right now: the ward, bed and admission time of each open
 * stay, and what booking here would do. A warning only, never a refusal (owner
 * roadmap P0-13: OPD and casualty registration warn for inpatients). Renders
 * nothing for a patient with no open stay.
 */
export async function InpatientNotice({
  patientId,
  patientName,
  consequence,
  className = "mb-[16px]",
}: {
  patientId: number;
  patientName: string;
  /** What going ahead does, in the screen's own words. */
  consequence: string;
  className?: string;
}) {
  const stays = await openStays(patientId);
  if (stays.length === 0) return null;
  return (
    <div
      role="note"
      data-inpatient-warning
      className={cn("flex items-start gap-[10px] rounded-[12px] border border-warn-border bg-warn-soft px-[16px] py-[14px]", className)}
    >
      <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-warn" />
      <div className="min-w-0">
        <p className="text-[13.5px] font-semibold text-ink">{patientName} is currently admitted</p>
        <ul className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
          {stays.map((s) => (
            <li key={s.admissionId}>{describeStay(s)}</li>
          ))}
        </ul>
        <p className="mt-[4px] text-[13px] leading-[19px] text-ink-2">{consequence}</p>
      </div>
    </div>
  );
}
