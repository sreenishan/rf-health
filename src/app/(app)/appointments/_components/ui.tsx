import { BadgeCheck, CalendarClock, CircleCheck, Clock, CircleSlash, CircleX, UserCheck, type LucideIcon } from "lucide-react";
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
 * stays untouched. Tokens: see src/app/globals.css.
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

/* ── Status: tone, icon and word ──────────────────────────────────────────── */

/**
 * Every appointment status as a tone, an icon and its word, so a status is
 * never shown by colour alone. Tones come from APPOINTMENT_TONE (the one
 * source); the words from APPOINTMENT_STATUS. Booked and Confirmed share
 * dark tones, so their glyphs differ in shape (an open clock, a filled-out
 * check badge), readable at the grid tile size of 11px.
 */
export const APPT_STATUS_ICON: Record<AppointmentStatus, LucideIcon> = {
  booked: Clock,
  confirmed: BadgeCheck,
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
