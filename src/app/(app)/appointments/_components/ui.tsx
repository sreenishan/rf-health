import { CalendarCheck, CalendarClock, CircleCheck, CircleSlash, CircleX, UserCheck, type LucideIcon } from "lucide-react";
import { APPOINTMENT_STATUS } from "@/lib/constants";
import { cn } from "@/lib/utils";
import { StatusPill, TONE_FILL, TONE_SOFT, TONE_TEXT, type DashTone } from "../../dashboard/_components/ui";
import { APPOINTMENT_TONE, type AppointmentStatus } from "../_lib/scheduling";

/**
 * The Appointments screen's shared presentation pieces. Presentation only:
 * nothing here reads data, decides a rule or builds a link target; the page
 * and its views pass in what they already computed.
 *
 * The dashboard's primitives (#20) are re-exported from here so every
 * Appointments file imports its look from one place and the dashboard file
 * stays untouched. Tokens: see src/app/globals.css and
 * .harness/appointments/DESIGN.md.
 */

export {
  CardGrid,
  CardHeader,
  CountBadge,
  DashCard,
  DashEmpty,
  Progress,
  SectionHeader,
  SectionTitle,
  SegmentedNav,
  StatValue,
  StatusPill,
  TONE_FILL,
  TONE_SOFT,
  TONE_TEXT,
  type DashTone,
  type ProgressSegment,
} from "../../dashboard/_components/ui";

/* ── Day grid tile chrome (moved unchanged from page.tsx) ─────────────────── */

export const SLOT_TILE =
  "relative flex h-[34px] flex-col justify-center overflow-hidden rounded-[4px] border py-[3px] pl-[8px] pr-[4px]";

export const STATUS_TILE: Record<AppointmentStatus, { shell: string; rail: string; reason: string }> = {
  booked: {
    shell: "border-line bg-white shadow-[var(--shadow-card)] hover:border-ink-3/40",
    rail: "bg-ink-3",
    reason: "text-ink-3",
  },
  arrived: {
    shell: "border-info-border bg-info-soft shadow-[var(--shadow-card)] hover:border-info",
    rail: "bg-info",
    reason: "text-info",
  },
  seen: {
    shell: "border-ok-border bg-ok-soft shadow-[var(--shadow-card)] hover:border-ok",
    rail: "bg-ok",
    reason: "text-ok",
  },
  confirmed: {
    shell: "border-done-border bg-white shadow-[var(--shadow-card)] hover:border-done",
    rail: "bg-done",
    reason: "text-done",
  },
  no_show: {
    shell: "border-warn-border bg-warn-soft/70 hover:border-warn",
    rail: "bg-warn",
    reason: "text-warn",
  },
  // Never drawn in the grid (the cell is free again); kept so every status has a style.
  cancelled: {
    shell: "border-critical-border bg-critical-soft",
    rail: "bg-critical",
    reason: "text-critical",
  },
};

/* ── Status: tone, icon and word ──────────────────────────────────────────── */

/**
 * Every appointment status as a tone, an icon and its word, so a status is
 * never shown by colour alone. Tones come from APPOINTMENT_TONE (the one
 * source); the words from APPOINTMENT_STATUS.
 */
export const APPT_STATUS_ICON: Record<AppointmentStatus, LucideIcon> = {
  booked: CalendarClock,
  confirmed: CalendarCheck,
  arrived: UserCheck,
  seen: CircleCheck,
  no_show: CircleSlash,
  cancelled: CircleX,
};

export function apptStatusMeta(status: string): { tone: DashTone; label: string; Icon: LucideIcon } {
  const key = status as AppointmentStatus;
  return {
    tone: APPOINTMENT_TONE[key] ?? "neutral",
    label: APPOINTMENT_STATUS[key] ?? status,
    Icon: APPT_STATUS_ICON[key] ?? CalendarClock,
  };
}

/**
 * A status as icon and word. `variant="pill"`: the dashboard's StatusPill
 * (soft ground). `variant="inline"`: icon and word in the tone's text colour,
 * no ground, for dense places such as a grid tile. `iconOnly`: the icon with
 * the word kept for screen readers and as the title, for a tile too narrow for
 * the word (only where the word is also given elsewhere, e.g. the tile title).
 */
export function ApptStatus({
  status,
  variant = "pill",
  iconOnly = false,
  className,
}: {
  status: string;
  variant?: "pill" | "inline";
  iconOnly?: boolean;
  className?: string;
}) {
  const { tone, label, Icon } = apptStatusMeta(status);
  if (variant === "pill" && !iconOnly) {
    return (
      <StatusPill tone={tone} icon={<Icon />} className={className}>
        {label}
      </StatusPill>
    );
  }
  return (
    <span
      title={iconOnly ? label : undefined}
      className={cn(
        "inline-flex shrink-0 items-center gap-[3px] whitespace-nowrap text-micro font-semibold leading-none",
        TONE_TEXT[tone],
        className
      )}
    >
      <Icon aria-hidden size={11} strokeWidth={2.25} />
      {iconOnly ? <span className="sr-only">{label}</span> : label}
    </span>
  );
}

/** A small solid dot in a status's tone, for legends beside a word. */
export function ApptStatusDot({ status, className }: { status: string; className?: string }) {
  return <span aria-hidden className={cn("inline-block h-[6px] w-[6px] shrink-0 rounded-full", TONE_FILL[apptStatusMeta(status).tone], className)} />;
}

/** Soft ground classes per status (border, background, text), for chips and cards. */
export function apptStatusSoft(status: string): string {
  return TONE_SOFT[apptStatusMeta(status).tone];
}
