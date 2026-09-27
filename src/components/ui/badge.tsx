import { cn } from "@/lib/utils";
import { ENCOUNTER_STATUS, STATUS_TONE, type EncounterStatus } from "@/lib/constants";

export type Tone = "neutral" | "info" | "warn" | "ok" | "done" | "critical";

/** Subtle ground + coloured text. Status reads by label first, colour second. */
const TONE_CLASS: Record<Tone, string> = {
  neutral: "border-line bg-surface-3 text-ink-2",
  info: "border-info-border bg-info-soft text-info",
  warn: "border-warn-border bg-warn-soft text-warn",
  ok: "border-ok-border bg-ok-soft text-ok",
  done: "border-done-border bg-done-soft text-done",
  critical: "border-critical-border bg-critical-soft text-critical",
};

const DOT_CLASS: Record<Tone, string> = {
  neutral: "bg-ink-3",
  info: "bg-info",
  warn: "bg-warn",
  ok: "bg-ok",
  done: "bg-done",
  critical: "bg-critical",
};

export function Badge({
  tone = "neutral",
  dot = false,
  children,
  className,
}: {
  tone?: Tone;
  /** A leading dot — worth it wherever a status is scanned down a column. */
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-[6px] border px-2 py-[3px] text-[11.5px] font-medium leading-[16px]",
        TONE_CLASS[tone],
        className
      )}
    >
      {dot && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", DOT_CLASS[tone])} />}
      {children}
    </span>
  );
}

/**
 * An encounter status with its canonical label and semantic tone. Carries the
 * dot by default: on a queue the status is the column a reader scans first, and
 * the dot gives it a shape as well as a colour.
 */
export function StatusBadge({ status }: { status: string }) {
  const key = status as EncounterStatus;
  const label = ENCOUNTER_STATUS[key] ?? status;
  const tone = STATUS_TONE[key] ?? "neutral";
  return (
    <Badge tone={tone} dot>
      {label}
    </Badge>
  );
}
