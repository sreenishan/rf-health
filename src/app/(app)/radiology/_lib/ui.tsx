import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { RADIOLOGY_STATUS } from "@/lib/constants";
import { RADIOLOGY_STAGE_TONE, type RadiologyStage } from "./studies";

/** Radiology-local furniture: the worklist stage badge and the rail spec rows. */

export function StageBadge({ stage }: { stage: string }) {
  const key = stage as RadiologyStage;
  return (
    <Badge tone={RADIOLOGY_STAGE_TONE[key] ?? "neutral"} dot>
      {RADIOLOGY_STATUS[key] ?? stage}
    </Badge>
  );
}

/** The modality, set as a fixed-width code so a worklist scans down the column. */
export function ModalityTag({ modality }: { modality: string }) {
  return (
    <span className="inline-flex items-center rounded-[3px] border border-line-2 bg-surface-3 px-1.5 py-[2px] text-[11px] font-semibold tracking-[0.02em] text-ink-2">
      {modality}
    </span>
  );
}

export function RailRow({
  label,
  value,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  tone?: "default" | "warn" | "muted";
}) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[6px] text-[12px] leading-snug">
      <dt className="shrink-0 text-ink-3">{label}</dt>
      <dd
        className={cn(
          "tnum min-w-0 text-right font-medium",
          tone === "warn" ? "text-warn" : tone === "muted" ? "text-ink-3" : "text-ink"
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export function RailList({ children }: { children: React.ReactNode }) {
  return <dl className="divide-y divide-line">{children}</dl>;
}
