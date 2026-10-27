import { ClipboardList } from "lucide-react";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { RADIOLOGY_STATUS } from "@/lib/constants";
import { RADIOLOGY_STAGE_TONE, type RadiologyStage } from "./studies";

/**
 * Radiology-local furniture: the stage badge, the modality tag, the study cell
 * of the worklists and the clinical question (UI-16). The rail's label/value
 * rows are the shared RailList (src/components/ui/rail-list.tsx).
 */

export function StageBadge({ stage }: { stage: string }) {
  const key = stage as RadiologyStage;
  return (
    <Badge tone={RADIOLOGY_STAGE_TONE[key] ?? "neutral"} dot>
      {RADIOLOGY_STATUS[key] ?? stage}
    </Badge>
  );
}

/**
 * The modality, set as a fixed-width code so a worklist scans down the column.
 * On the chip radius and the micro type of the status pills it sits beside
 * (here and on the doctor's order pad).
 */
export function ModalityTag({ modality }: { modality: string }) {
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-chip border border-line-2 bg-surface-3 px-[7px] py-[2px] text-micro font-semibold tracking-[0.02em] text-ink-2">
      {modality}
    </span>
  );
}

/**
 * A study in a worklist row: its name, then the modality tag and whatever the
 * list adds on the same line (the referring consultant, an addendum badge),
 * so the list needs no separate Modality or Consultant column (UI-06). A word of the name longer than the column
 * (a narrow card's "Echocardiography") breaks inside it rather than widening the table.
 */
export function StudyCell({
  name,
  modality,
  children,
}: {
  name: string;
  modality: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <div className="font-medium text-ink wrap-anywhere">{name}</div>
      <div className="mt-[4px] flex min-w-0 flex-wrap items-center gap-x-[8px] gap-y-[4px] text-caption text-ink-3">
        <ModalityTag modality={modality} />
        {children}
      </div>
    </div>
  );
}

/**
 * The clinical question (or the impression) in a worklist cell (UI-16): up to
 * two lines, then an ellipsis, with the whole text in the tooltip, so a line
 * such as "28 weeks pregnant" is never cut to a dozen characters. An empty
 * value is the en dash the lists have always shown.
 */
export function ClampedText({ text, className }: { text: string | null | undefined; className?: string }) {
  if (!text) return <span className="text-ink-3">–</span>;
  return (
    <span title={text} data-clamped-text className={cn("line-clamp-2 break-words", className)}>
      {text}
    </span>
  );
}

/**
 * The clinical question on a study's screen (UI-16): a compact strip in the
 * main column, directly above Technique while the report is being written, so
 * the radiologist reads why the study was asked for before signing it, at
 * every width (the rail stacks under the form below 1280px).
 */
export function ClinicalHistoryStrip({ text, className }: { text: string | null; className?: string }) {
  return (
    <div
      data-clinical-history
      className={cn(
        "flex items-start gap-[10px] rounded-control border border-line bg-surface-3 px-[14px] py-[10px]",
        className
      )}
    >
      <ClipboardList size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0 text-ink-3" />
      <div className="min-w-0">
        <p className="microlabel">Clinical History</p>
        <p
          className={cn(
            "mt-[2px] whitespace-pre-wrap break-words text-body",
            text ? "text-ink" : "text-ink-3"
          )}
        >
          {text ?? "None recorded with the request."}
        </p>
      </div>
    </div>
  );
}
