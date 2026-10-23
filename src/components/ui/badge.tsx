import * as React from "react";
import {
  Activity,
  Ban,
  BedDouble,
  CircleCheck,
  ClipboardCheck,
  Clock,
  LogOut,
  Receipt,
  Stethoscope,
  UserX,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ENCOUNTER_STATUS, STATUS_TONE, type EncounterStatus } from "@/lib/constants";
import { TONE_FILL, TONE_SOFT, type StatusTone } from "./tone";

export type Tone = "neutral" | "info" | "warn" | "ok" | "done" | "critical"; // unchanged: 12 files import it
/** Badge accepts every Tone plus the bed board's housekeeping tone. */
export type BadgeTone = StatusTone;

/**
 * A status as a word on a soft ground: the one pill of the app (the released look of #20-#22). A leading dot or
 * icon gives it a shape as well as a colour; both are decorative, the words carry the meaning.
 */
export function Badge({
  tone = "neutral",
  dot = false,
  icon,
  children,
  className,
}: {
  tone?: BadgeTone;
  /** A leading dot: worth it wherever a status is scanned down a column. */
  dot?: boolean;
  /** A leading icon; replaces the dot. */
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-[5px] whitespace-nowrap rounded-chip border px-[7px] py-[2px] text-micro font-semibold",
        TONE_SOFT[tone],
        className
      )}
    >
      {icon ? (
        <span aria-hidden className="flex shrink-0 [&_svg]:h-[12px] [&_svg]:w-[12px]">
          {icon}
        </span>
      ) : (
        dot && <span aria-hidden className={cn("h-[6px] w-[6px] shrink-0 rounded-full", TONE_FILL[tone])} />
      )}
      {children}
    </span>
  );
}

/** The pill with the dashboard's default: a dot unless an icon is given ("Overdue", "Full", "Red: immediate"). */
export function StatusPill({
  tone = "neutral",
  icon,
  dot = !icon,
  children,
  className,
}: {
  tone?: BadgeTone;
  icon?: React.ReactNode;
  dot?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Badge tone={tone} icon={icon} dot={dot} className={className}>
      {children}
    </Badge>
  );
}

/**
 * A count at the end of a queue row: tabular, at least 28px wide so a column of them aligns. `label` is what a
 * screen reader hears instead of the bare number ("3 overdue"), from visually hidden text.
 */
export function CountBadge({
  count,
  tone = "neutral",
  label,
  className,
}: {
  count: number;
  tone?: BadgeTone;
  label?: string;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-[24px] min-w-[28px] items-center justify-center rounded-chip border px-[7px] text-label font-semibold tnum",
        count === 0 ? "border-line bg-surface-3 text-ink-3" : TONE_SOFT[tone],
        className
      )}
    >
      {label && <span className="sr-only">{label}</span>}
      <span aria-hidden={label ? true : undefined}>{count.toLocaleString("en-IN")}</span>
    </span>
  );
}

/** Each encounter status's shape (the OPD Queue's icons, #22), so a status never reads by colour alone. */
export const ENCOUNTER_STATUS_ICON: Record<EncounterStatus, LucideIcon> = {
  waiting: Clock,
  vitals_done: Activity,
  in_consultation: Stethoscope,
  consulted: CircleCheck,
  admission_advised: ClipboardCheck,
  admitted: BedDouble,
  discharged: LogOut,
  billed: Receipt,
  entered_in_error: Ban,
  left_unseen: UserX,
};

/**
 * An encounter status: its canonical word, its tone (STATUS_TONE, the one map) and its icon. An unknown status
 * shows its raw value on a neutral pill with a dot.
 */
export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const key = status as EncounterStatus;
  const Icon = ENCOUNTER_STATUS_ICON[key];
  return (
    <Badge
      tone={STATUS_TONE[key] ?? "neutral"}
      icon={Icon ? <Icon strokeWidth={2.25} /> : undefined}
      dot
      className={className}
    >
      {ENCOUNTER_STATUS[key] ?? status}
    </Badge>
  );
}
