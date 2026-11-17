import Link from "next/link";
import { CalendarDays, CalendarPlus, ChevronLeft, ChevronRight, Columns3, Rows3, UserRound } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/field";
import { SegmentedNav } from "@/components/ui/segmented-nav";
import { FilterChips } from "@/components/ui/filter-chips";
import { buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { activeConsultants, specialtiesByConsultant } from "@/lib/consultant-specialties";
import { bookableSpecialties } from "@/lib/specialties";
import { addDays, isSameDay, isoDate, parseIsoDate, withParams } from "@/lib/scheduling";
import { byStart, calendarView, canManageCalendarOf, fallsOn, viewRange, weekDays } from "@/lib/calendar";
import { doctorStatusesNow, eventsBetween } from "@/lib/calendar-data";
import { cn, fmtDate } from "@/lib/utils";
import { DoctorStatusBadge, EventRow } from "./_components/calendar-ui";

export const dynamic = "force-dynamic";

const DAY_NAME = new Intl.DateTimeFormat("en-IN", { weekday: "long" });

/**
 * The doctors' Calendar (hospital feedback step 2, owner approval 17 Nov
 * 2026), in place of Appointments: each doctor's schedule of NON-patient
 * events (meetings, surgery blocks, leave, ward rounds). Patients are not
 * booked here; they come in person and join the OPD queue.
 *
 * Day or Week, for one doctor (`?doctor=`) or a department (`?dept=`), from
 * `?date=` (today by default). A doctor opens on their own calendar; the front
 * desk and the administrator on the first department. The selection lives in
 * the address, so back, refresh and a pasted link land on the same calendar.
 *
 * Who: the doctor, the front desk and the administrator open it (their menus).
 * Add Event is offered only where the server would accept it
 * (`canManageCalendarOf`: a doctor on their own calendar, the administrator on
 * anyone's); the front desk reads every calendar and changes none.
 */
export default async function CalendarPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; date?: string; doctor?: string; dept?: string }>;
}) {
  const user = await requirePageAccess();
  const sp = await searchParams;
  const now = new Date();
  const view = calendarView(sp.view);
  const day = parseIsoDate(sp.date, now);

  const active = await activeConsultants();
  const practised = await specialtiesByConsultant(active);
  const departments = await bookableSpecialties(
    active.flatMap((c) => (practised.get(c.id) ?? [c.department]).map((d) => ({ department: d })))
  );
  const inDept = (d: string) => active.filter((c) => (practised.get(c.id) ?? [c.department]).includes(d));

  // Whose calendar: a doctor asked for, a department asked for, the doctor's own, else the first department.
  const own = user.consultantId ? active.find((c) => c.id === user.consultantId) : undefined;
  const askedDoctor = active.find((c) => String(c.id) === (sp.doctor ?? ""));
  const askedDept = departments.find((d) => d === sp.dept);
  const doctor = askedDoctor ?? (askedDept ? undefined : own);
  const dept = doctor ? undefined : (askedDept ?? departments[0]);
  const doctors = doctor ? [doctor] : dept ? inDept(dept) : [];

  const { from, to } = viewRange(view, day);
  const [events, statuses] = await Promise.all([
    eventsBetween({ from, to, consultantIds: doctors.map((c) => c.id), withCancelled: true }),
    isSameDay(day, now) || view === "week" ? doctorStatusesNow(now, doctors.map((c) => c.id)) : Promise.resolve(new Map()),
  ]);
  const showsToday = view === "day" ? isSameDay(day, now) : weekDays(day).some((d) => isSameDay(d, now));

  // The scope carried by every link on the page.
  const scope = { doctor: doctor?.id, dept };
  const here = (over: Record<string, string | number | undefined>) =>
    withParams("/calendar", { view: view === "week" ? "week" : undefined, date: isoDate(day), ...scope, ...over });
  const step = view === "week" ? 7 : 1;

  // Add Event: only where the server accepts it.
  const mayCreate = canAct(user.role, "createCalendarEvent");
  const addFor = doctor && canManageCalendarOf(user, doctor.id) ? doctor.id : user.role === "admin" ? undefined : own?.id;
  const addHref = mayCreate && (user.role === "admin" || addFor) ? withParams("/calendar/new", { consultantId: addFor, date: isoDate(day) }) : null;

  const title = doctor ? doctor.name : dept ? dept : "Calendar";
  const rangeLabel =
    view === "week" ? `${fmtDate(from)} to ${fmtDate(addDays(to, -1))}` : `${DAY_NAME.format(day)}, ${fmtDate(day)}`;

  return (
    <>
      <PageHeader
        title="Calendar"
        subtitle={
          <>
            Meetings, surgery blocks, leave and rounds. Patients are not booked here: they join the OPD queue at the
            desk.
          </>
        }
        actions={
          addHref ? (
            <Link href={addHref} className={buttonVariants({ size: "md" })}>
              <CalendarPlus size={14} strokeWidth={2} aria-hidden />
              Add Event
            </Link>
          ) : undefined
        }
      />

      {/* ── Toolbar: the day or week, then whose calendar ─────────────────── */}
      <Panel className="mb-[20px]" bodyClassName="flex flex-col gap-[12px] px-gutter-sm py-[12px] sm:px-gutter">
        <div className="flex flex-wrap items-center gap-[8px]">
          <SegmentedNav
            label="Calendar view"
            items={[
              { href: here({ view: undefined }), label: "Day", current: view === "day", icon: Rows3 },
              { href: here({ view: "week" }), label: "Week", current: view === "week", icon: Columns3 },
            ]}
          />
          <span className="flex items-center gap-[4px]">
            <Link
              href={here({ date: isoDate(addDays(day, -step)) })}
              aria-label={view === "week" ? "Previous week" : "Previous day"}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <ChevronLeft size={14} strokeWidth={2} aria-hidden />
            </Link>
            <Link href={here({ date: isoDate(now) })} className={buttonVariants({ variant: "secondary", size: "sm" })}>
              Today
            </Link>
            <Link
              href={here({ date: isoDate(addDays(day, step)) })}
              aria-label={view === "week" ? "Next week" : "Next day"}
              className={buttonVariants({ variant: "secondary", size: "sm" })}
            >
              <ChevronRight size={14} strokeWidth={2} aria-hidden />
            </Link>
          </span>
          <span data-calendar-range className="text-body font-medium text-ink tnum">
            {rangeLabel}
          </span>
        </div>

        <div className="flex flex-col gap-[10px] lg:flex-row lg:items-center lg:justify-between">
          <FilterChips
            label="Department"
            items={[
              ...(own ? [{ href: withParams("/calendar", { view: view === "week" ? "week" : undefined, date: isoDate(day), doctor: own.id }), label: "My Calendar", current: doctor?.id === own.id, icon: UserRound }] : []),
              ...departments.map((d) => ({
                href: withParams("/calendar", { view: view === "week" ? "week" : undefined, date: isoDate(day), dept: d }),
                label: d,
                current: d === dept,
              })),
            ]}
          />
          {/* One doctor: a GET form, so the choice is the address like every other filter here. */}
          <form method="get" action="/calendar" className="flex items-center gap-[8px]">
            {view === "week" && <input type="hidden" name="view" value="week" />}
            <input type="hidden" name="date" value={isoDate(day)} />
            <Select
              name="doctor"
              aria-label="Doctor"
              defaultValue={doctor ? String(doctor.id) : ""}
              className="w-full min-w-0 lg:w-[240px]"
              required
            >
              <option value="" disabled>
                Choose a doctor…
              </option>
              {active.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.department}
                </option>
              ))}
            </Select>
            <button type="submit" className={cn(buttonVariants({ variant: "secondary", size: "md" }), "shrink-0")}>
              Show Calendar
            </button>
          </form>
        </div>
      </Panel>

      {doctors.length === 0 ? (
        <Panel>
          <EmptyState
            icon={<CalendarDays strokeWidth={1.5} />}
            title="No doctor to show"
            message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
          />
        </Panel>
      ) : view === "day" ? (
        <Panel
          title={title}
          note={doctor ? doctor.department : `${doctors.length} ${doctors.length === 1 ? "doctor" : "doctors"}`}
          bodyClassName="p-0"
          actions={<span className="text-label text-ink-3 tnum">{fmtDate(day)}</span>}
        >
          <ul className="divide-y divide-line">
            {doctors.map((c) => {
              const mine = events
                .filter((e) => e.consultantId === c.id && fallsOn({ ...e, cancelledAt: null }, day))
                .sort(byStart);
              const status = showsToday ? statuses.get(c.id) : undefined;
              return (
                <li key={c.id} data-calendar-doctor={c.id}>
                  {!doctor && (
                    <p className="flex flex-wrap items-center gap-x-[10px] gap-y-[4px] border-b border-line bg-surface-3 px-gutter-sm py-[8px] sm:px-gutter">
                      <Link href={here({ doctor: c.id, dept: undefined })} className="font-semibold text-ink hover:text-accent hover:underline">
                        {c.name}
                      </Link>
                      {status && <DoctorStatusBadge status={status} />}
                    </p>
                  )}
                  {doctor && status && (
                    <p className="border-b border-line px-gutter-sm py-[8px] sm:px-gutter">
                      <span className="mr-[8px] text-label text-ink-3">Now:</span>
                      <DoctorStatusBadge status={status} />
                    </p>
                  )}
                  {mine.length === 0 ? (
                    <p className="px-gutter-sm py-[12px] text-label text-ink-3 sm:px-gutter">
                      No events on {fmtDate(day)}.{doctor ? " Seeing patients as usual." : ""}
                    </p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {mine.map((e) => (
                        <EventRow key={e.id} e={e} showDoctor={false} />
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        </Panel>
      ) : (
        <Panel
          title={title}
          note={doctor ? doctor.department : `${doctors.length} ${doctors.length === 1 ? "doctor" : "doctors"}`}
          bodyClassName="p-0"
          actions={<span className="text-label text-ink-3 tnum">{rangeLabel}</span>}
        >
          <ol className="divide-y divide-line">
            {weekDays(day).map((d) => {
              const onDay = events.filter((e) => fallsOn({ ...e, cancelledAt: null }, d)).sort(byStart);
              const today = isSameDay(d, now);
              return (
                <li key={isoDate(d)} data-calendar-day={isoDate(d)}>
                  <p className="flex flex-wrap items-center gap-[8px] border-b border-line bg-surface-3 px-gutter-sm py-[8px] text-label font-semibold text-ink-2 sm:px-gutter">
                    <Link href={withParams("/calendar", { date: isoDate(d), ...scope })} className="hover:text-accent hover:underline">
                      {DAY_NAME.format(d)}, {fmtDate(d)}
                    </Link>
                    {today && <Badge tone="info">Today</Badge>}
                  </p>
                  {onDay.length === 0 ? (
                    <p className="px-gutter-sm py-[10px] text-label text-ink-3 sm:px-gutter">No events.</p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {onDay.map((e) => (
                        <EventRow key={`${e.id}-${isoDate(d)}`} e={e} showDoctor={!doctor} />
                      ))}
                    </ul>
                  )}
                </li>
              );
            })}
          </ol>
        </Panel>
      )}
    </>
  );
}
