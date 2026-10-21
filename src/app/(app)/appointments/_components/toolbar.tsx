import Link from "next/link";
import {
  CalendarDays,
  CalendarPlus,
  CalendarRange,
  ChevronLeft,
  ChevronRight,
  List as ListIcon,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { addDays, isSameDay, isoDate, withParams } from "../_lib/scheduling";

/**
 * The page header shared by the Day, Week and List views.
 *
 * A breadcrumb row (Home, Appointments, the view), then row 1: the title, the
 * date (or the week, or the list's range) and the summary line that the view
 * passes in as `subtitle` ("Tuesday, 21 Oct 2026 · 12 consultants · 192 slots
 * in the day"), and, for the roles that book, Book Appointment as the one
 * primary action. Row 2, the toolbar: the Day / Week / List switch on the left
 * and, in the Day and Week views, date navigation on the right (Today,
 * previous and next, a date to jump to with Go). Both rows wrap: on a phone
 * each control takes the full width instead of squeezing the title (D1-a: the
 * h1 keeps its width).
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
    <AppointmentsHeader
      view={view}
      subtitle={subtitle}
      iso={iso}
      onToday={view === "day" && isSameDay(day, today)}
      canBook={canBook}
    >
      <ViewToggle view={view} iso={iso} />
      <DayNav day={day} today={today} week={view === "week"} />
    </AppointmentsHeader>
  );
}

const VIEW_NAME = { day: "Day view", week: "Week view", list: "List view" } as const;

const CRUMB = "rounded-[4px] underline-offset-2 hover:text-accent hover:underline motion-safe:transition-colors";

/**
 * The header's layout, shared by all three views: breadcrumb, title with the
 * date and facts, Book Appointment, then the toolbar row (`children`).
 */
export function AppointmentsHeader({
  view,
  subtitle,
  iso,
  onToday = false,
  canBook,
  children,
}: {
  view: "day" | "week" | "list";
  subtitle: string;
  /** The shown day, as Book Appointment carries it. */
  iso: string;
  onToday?: boolean;
  canBook: boolean;
  children: React.ReactNode;
}) {
  // The subtitle is one line of facts joined by " · ": the first is the date
  // (or the week's range), the rest the summary. Split only to lay them out;
  // every word is the view's own.
  const [when, ...facts] = subtitle.split(" · ");
  const DateIcon = view === "week" ? CalendarRange : view === "list" ? ListIcon : CalendarDays;

  return (
    <header className="mb-[20px] flex flex-col gap-[16px]">
      <div>
        {/* Named apart from the app header's own "Breadcrumb" landmark. */}
        <nav aria-label="Page breadcrumb" className="mb-[8px]">
          <ol className="flex flex-wrap items-center gap-x-[6px] text-label text-ink-3">
            <li>
              <Link href="/" className={CRUMB}>
                Home
              </Link>
            </li>
            <li aria-hidden className="inline-flex">
              <ChevronRight size={12} strokeWidth={2} />
            </li>
            <li>
              <Link href="/appointments" className={CRUMB}>
                Appointments
              </Link>
            </li>
            <li aria-hidden className="inline-flex">
              <ChevronRight size={12} strokeWidth={2} />
            </li>
            <li aria-current="page" className="font-medium text-ink-2">
              {VIEW_NAME[view]}
            </li>
          </ol>
        </nav>
        <div className="flex flex-col gap-[12px] sm:flex-row sm:flex-wrap sm:items-end sm:justify-between">
          <div className="min-w-0 sm:min-w-[260px] sm:flex-1">
            <h1 className="text-page-title font-semibold text-ink">Appointments</h1>
            <ul className="mt-[6px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-label text-ink-3">
              <li className="inline-flex min-w-0 items-center gap-[6px] font-medium text-ink-2">
                <DateIcon size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
                <span className="tnum">{when}</span>
                {onToday && (
                  <span className="inline-flex items-center rounded-chip border border-accent-border bg-accent-soft px-[6px] text-micro font-semibold text-accent">
                    Today
                  </span>
                )}
              </li>
              {facts.map((fact) => (
                <li key={fact} className="inline-flex items-center gap-[10px] whitespace-nowrap tnum">
                  {/* Between items on one line only: on a phone the facts wrap,
                      and a wrapped line never starts with a separator. */}
                  <span aria-hidden className="hidden text-line-2 sm:inline">
                    ·
                  </span>
                  {fact}
                </li>
              ))}
            </ul>
          </div>
          {canBook && (
            <Link
              href={withParams("/appointments/new", { date: iso })}
              className={cn(
                buttonVariants({ size: "md" }),
                "w-full motion-safe:transition-colors active:bg-accent-hover sm:w-auto"
              )}
            >
              <CalendarPlus size={15} strokeWidth={2} aria-hidden />
              Book Appointment
            </Link>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-[10px] sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        {children}
      </div>
    </header>
  );
}

/* ── Date navigation ─────────────────────────────────────────────────────── */

/** One step of the previous / next pair: a square, quiet control. */
const STEP =
  "inline-flex h-[34px] w-[36px] items-center justify-center text-ink-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2 motion-safe:transition-colors pointer-coarse:h-[38px] pointer-coarse:w-[40px]";

/**
 * The way back to today, previous and next, and a date to jump to. A plain
 * GET form to /appointments, so Enter in the date field goes to that date
 * (navigation, not a consequential form: no NoImplicitSubmit here). In the
 * Week view a hidden `view=week` keeps the jump in the Week view.
 */
export function DayNav({ day, today, week = false }: { day: Date; today: Date; week?: boolean }) {
  const view = week ? "week" : undefined;
  const span = week ? 7 : 1;
  const step = (n: number) =>
    withParams("/appointments", { date: isoDate(addDays(day, n * span)), view });
  const current = isSameDay(day, today);
  const prevLabel = week ? "Previous week" : "Previous day";
  const nextLabel = week ? "Next week" : "Next day";
  const todayLabel = week ? "From Today" : "Today";

  return (
    <form
      method="get"
      action="/appointments"
      className="flex min-w-0 flex-wrap items-center gap-[8px]"
    >
      {week && <input type="hidden" name="view" value="week" />}
      <Link
        href={withParams("/appointments", { view })}
        aria-current={current ? "true" : undefined}
        title={current ? (week ? "Showing the week from today" : "Showing today") : week ? "Go to the week from today" : "Go to today"}
        className={cn(
          buttonVariants({ variant: current ? "ghost" : "outline", size: "md" }),
          "gap-[6px] motion-safe:transition-colors",
          current
            ? "border border-accent-border bg-accent-soft font-semibold text-accent hover:bg-accent-soft hover:text-accent"
            : "active:bg-accent-soft/70"
        )}
      >
        {current ? (
          <span aria-hidden className="h-[6px] w-[6px] rounded-full bg-accent" />
        ) : (
          <CalendarDays size={14} strokeWidth={2} aria-hidden />
        )}
        {todayLabel}
      </Link>

      <div className="inline-flex shrink-0 items-stretch rounded-control border border-control-border bg-surface shadow-card">
        <Link href={step(-1)} aria-label={prevLabel} title={prevLabel} className={cn(STEP, "rounded-l-[7px]")}>
          <ChevronLeft size={16} strokeWidth={2} aria-hidden />
        </Link>
        <span aria-hidden className="w-px self-stretch bg-line" />
        <Link href={step(1)} aria-label={nextLabel} title={nextLabel} className={cn(STEP, "rounded-r-[7px]")}>
          <ChevronRight size={16} strokeWidth={2} aria-hidden />
        </Link>
      </div>

      <div className="flex min-w-0 flex-1 basis-[200px] items-center gap-[8px] sm:flex-none sm:basis-auto">
        <Input
          type="date"
          name="date"
          defaultValue={isoDate(day)}
          aria-label="Schedule date"
          className="tnum min-w-0 flex-1 pointer-coarse:h-[40px] sm:w-[152px] sm:flex-none"
        />
        <button
          type="submit"
          className={cn(
            buttonVariants({ variant: "secondary", size: "md" }),
            "shrink-0 motion-safe:transition-colors active:bg-surface-2"
          )}
        >
          Go
        </button>
      </div>
    </form>
  );
}

/* ── Day / week / list switch ────────────────────────────────────────────── */

const VIEWS: { v: "day" | "week" | "list"; label: string; Icon: LucideIcon }[] = [
  { v: "day", label: "Day", Icon: CalendarDays },
  { v: "week", label: "Week", Icon: CalendarRange },
  { v: "list", label: "List", Icon: ListIcon },
];

/**
 * A segmented control, built like the dashboard's SegmentedNav: a <nav>
 * named "Schedule view", one link per view, the current one with
 * aria-current="page", a raised white ground and its icon in the accent, so
 * it is never shown by colour alone. Full width on a phone, three equal parts.
 */
export function ViewToggle({ view, iso }: { view: "day" | "week" | "list"; iso: string }) {
  return (
    <nav aria-label="Schedule view" className="w-full sm:w-auto">
      <ul className="flex gap-[2px] rounded-control border border-line bg-surface-2 p-[2px]">
        {VIEWS.map(({ v, label, Icon }) => {
          const current = view === v;
          return (
            <li key={v} className="flex-1 sm:flex-none">
              <Link
                href={withParams("/appointments", { date: iso, view: v === "day" ? undefined : v })}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex h-[32px] w-full items-center justify-center gap-[6px] whitespace-nowrap rounded-[6px] px-[12px] text-[12.5px] leading-[18px] font-medium motion-safe:transition-colors pointer-coarse:h-[38px]",
                  current
                    ? "bg-surface font-semibold text-ink shadow-card ring-1 ring-line-2"
                    : "text-ink-2 hover:bg-surface hover:text-ink active:bg-surface-3"
                )}
              >
                <Icon size={14} strokeWidth={2} aria-hidden className={current ? "text-accent" : "text-ink-3"} />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
