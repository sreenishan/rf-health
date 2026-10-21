import Link from "next/link";
import { CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { PageHeader } from "@/components/ui/panel";
import { addDays, isSameDay, isoDate, withParams } from "../_lib/scheduling";

/**
 * The page header shared by the Day and Week views: the title and its
 * subtitle, the Day / Week / List switch, date navigation (previous, a date to
 * jump to, Go, next, Today) and, for the roles that book, Book Appointment.
 * The List view renders its own header and takes only the ViewToggle.
 */
export function AppointmentsToolbar({
  view,
  subtitle,
  day,
  today,
  canBook,
}: {
  view: "day" | "week";
  subtitle: string;
  /** The shown day (the Week view's first day). */
  day: Date;
  today: Date;
  canBook: boolean;
}) {
  const iso = isoDate(day);
  return (
    <PageHeader
      title="Appointments"
      subtitle={subtitle}
      actions={
        <>
          <ViewToggle view={view} iso={iso} />
          <DayNav day={day} today={today} week={view === "week"} />
          {canBook && (
            <Link
              href={withParams("/appointments/new", { date: iso })}
              className={buttonVariants({ size: "md" })}
            >
              <CalendarPlus size={14} strokeWidth={2} />
              Book Appointment
            </Link>
          )}
        </>
      }
    />
  );
}

/** Previous day, a date to jump to, next day — and the way back to today. */
export function DayNav({ day, today, week = false }: { day: Date; today: Date; week?: boolean }) {
  const view = week ? "week" : undefined;
  const span = week ? 7 : 1;
  const step = (n: number) =>
    withParams("/appointments", { date: isoDate(addDays(day, n * span)), view });
  const current = isSameDay(day, today);
  const arrow =
    "inline-flex h-[36px] w-[36px] items-center justify-center rounded-[8px] border border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3";

  return (
    <form method="get" action="/appointments" className="flex flex-wrap items-center gap-1.5">
      {week && <input type="hidden" name="view" value="week" />}
      <Link href={step(-1)} aria-label={week ? "Previous week" : "Previous day"} className={arrow}>
        <ChevronLeft size={15} strokeWidth={2} />
      </Link>
      <Input
        type="date"
        name="date"
        defaultValue={isoDate(day)}
        aria-label="Schedule date"
        className="tnum w-[148px]"
      />
      <button type="submit" className={buttonVariants({ variant: "secondary", size: "md" })}>
        Go
      </button>
      <Link href={step(1)} aria-label={week ? "Next week" : "Next day"} className={arrow}>
        <ChevronRight size={15} strokeWidth={2} />
      </Link>
      <Link
        href={withParams("/appointments", { view })}
        aria-current={current ? "true" : undefined}
        className={cn(
          buttonVariants({ variant: "secondary", size: "md" }),
          current && "border-accent bg-accent-soft font-semibold text-accent"
        )}
      >
        {week ? "From Today" : "Today"}
      </Link>
    </form>
  );
}

/* ── Day / week / list switch ──────────────────────────────────────────────────── */

export function ViewToggle({ view, iso }: { view: "day" | "week" | "list"; iso: string }) {
  const item = (v: "day" | "week" | "list", label: string) => (
    <Link
      href={withParams("/appointments", { date: iso, view: v === "day" ? undefined : v })}
      aria-current={view === v ? "page" : undefined}
      className={cn(
        "flex h-[30px] items-center rounded-[6px] px-[12px] text-[13px]",
        view === v
          ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(15_29_43/0.08)] ring-1 ring-line"
          : "text-ink-2 hover:text-ink"
      )}
    >
      {label}
    </Link>
  );
  return (
    <nav aria-label="Schedule view" className="flex rounded-[8px] border border-line bg-surface-3 p-[3px]">
      {item("day", "Day")}
      {item("week", "Week")}
      {item("list", "List")}
    </nav>
  );
}
