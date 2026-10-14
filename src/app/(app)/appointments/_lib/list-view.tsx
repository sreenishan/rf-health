import Link from "next/link";
import { CalendarDays, CalendarPlus } from "lucide-react";
import { and, asc, count, desc, eq, gte, inArray, lt, type SQL } from "drizzle-orm";
import { appointment, consultant, db, patient } from "@/lib/db";
import { ageSex, cn, fmtDate, fmtTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { QuickViewButton } from "@/components/patient-quick-view";
import { ARRIVED, AWAITING, CANCELLED, NO_SHOW, SEEN, addDays, isoDate, parseIsoDate, withParams } from "./scheduling";
import { AppointmentBadge } from "./scheduling-ui";

/** Which days the list covers. "next7" and "past7" both include today. */
export const RANGES = {
  today: "Today",
  next7: "Next 7 days",
  past7: "Past 7 days",
} as const;
type RangeKey = keyof typeof RANGES;

const STATUS_FILTERS = {
  all: { label: "All", statuses: null },
  awaiting: { label: "To arrive", statuses: AWAITING },
  arrived: { label: "Arrived", statuses: [ARRIVED] },
  seen: { label: "Seen", statuses: [SEEN] },
  no_show: { label: "No-show", statuses: [NO_SHOW] },
  cancelled: { label: "Cancelled", statuses: [CANCELLED] },
} as const;
type StatusKey = keyof typeof STATUS_FILTERS;

const LIMIT = 300;

/**
 * Appointments as one list: every booking in the chosen range, in slot order
 * (newest first for the past week), with a status filter. Complements the day
 * grid and week overview, which show capacity rather than people. Each row
 * opens the patient quick view or the appointment record.
 */
export async function ListView({
  date,
  range: rawRange,
  status: rawStatus,
  canBook,
  toggle,
}: {
  date?: string;
  range?: string;
  status?: string;
  /** Only roles that can book see the Book Appointment button. */
  canBook: boolean;
  toggle: React.ReactNode;
}) {
  const range: RangeKey = rawRange && rawRange in RANGES ? (rawRange as RangeKey) : "today";
  const status: StatusKey = rawStatus && rawStatus in STATUS_FILTERS ? (rawStatus as StatusKey) : "all";
  const today = new Date();
  const anchor = parseIsoDate(date, today);
  const day0 = parseIsoDate(isoDate(anchor), today);
  const [from, to] =
    range === "next7" ? [day0, addDays(day0, 7)] : range === "past7" ? [addDays(day0, -6), addDays(day0, 1)] : [day0, addDays(day0, 1)];

  const inRange = and(gte(appointment.slotAt, from), lt(appointment.slotAt, to));
  const statuses = STATUS_FILTERS[status].statuses;
  const where: SQL | undefined = statuses ? and(inRange, inArray(appointment.status, [...statuses])) : inRange;

  const counts = new Map(
    (await db.select({ status: appointment.status, n: count() }).from(appointment).where(inRange).groupBy(appointment.status)).map(
      (r) => [r.status, Number(r.n)] as const
    )
  );
  const countFor = (k: StatusKey) => {
    const s = STATUS_FILTERS[k].statuses;
    return s ? s.reduce((n, x) => n + (counts.get(x) ?? 0), 0) : [...counts.values()].reduce((a, b) => a + b, 0);
  };

  const rows = await db
    .select({
      id: appointment.id,
      slotAt: appointment.slotAt,
      status: appointment.status,
      department: appointment.department,
      reason: appointment.reason,
      patientId: patient.id,
      patientName: patient.name,
      uhid: patient.uhid,
      age: patient.age,
      sex: patient.sex,
      consultantName: consultant.name,
    })
    .from(appointment)
    .innerJoin(patient, eq(patient.id, appointment.patientId))
    .innerJoin(consultant, eq(consultant.id, appointment.consultantId))
    .where(where)
    .orderBy(range === "past7" ? desc(appointment.slotAt) : asc(appointment.slotAt), asc(appointment.id))
    .limit(LIMIT);

  const iso = isoDate(anchor);
  const href = (over: { range?: RangeKey; status?: StatusKey }) =>
    withParams("/appointments", {
      view: "list",
      date: iso === isoDate(today) ? undefined : iso,
      range: (over.range ?? range) === "today" ? undefined : (over.range ?? range),
      status: (over.status ?? status) === "all" ? undefined : (over.status ?? status),
    });
  const span = range === "today" ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(addDays(to, -1))}`;

  // Group by calendar day so a 7-day list reads like a diary.
  const groups: { key: string; day: Date; items: typeof rows }[] = [];
  for (const r of rows) {
    const k = isoDate(r.slotAt);
    const g = groups.at(-1);
    if (g?.key === k) g.items.push(r);
    else groups.push({ key: k, day: r.slotAt, items: [r] });
  }

  return (
    <>
      <PageHeader
        title="Appointments"
        subtitle={`${span} · ${countFor("all")} ${countFor("all") === 1 ? "booking" : "bookings"}`}
        actions={
          <>
            {toggle}
            {canBook && (
              <Link href={withParams("/appointments/new", { date: iso })} className={buttonVariants({ size: "md" })}>
                <CalendarPlus size={14} strokeWidth={2} />
                Book Appointment
              </Link>
            )}
          </>
        }
      />

      <Panel bodyClassName="p-0">
        <div className="flex flex-wrap items-center gap-x-[16px] gap-y-[10px] border-b border-line px-[20px] py-[12px]">
          <nav aria-label="Range" className="flex rounded-[8px] border border-line bg-surface-3 p-[3px]">
            {(Object.keys(RANGES) as RangeKey[]).map((k) => (
              <Link
                key={k}
                href={href({ range: k })}
                aria-current={range === k ? "page" : undefined}
                className={cn(
                  "flex h-[30px] items-center whitespace-nowrap rounded-[6px] px-[12px] text-[13px]",
                  range === k ? "bg-white font-semibold text-ink shadow-[0_1px_2px_rgb(15_29_43/0.08)] ring-1 ring-line" : "text-ink-2 hover:text-ink"
                )}
              >
                {RANGES[k]}
              </Link>
            ))}
          </nav>
          <nav aria-label="Status" className="flex flex-wrap gap-[6px]">
            {(Object.keys(STATUS_FILTERS) as StatusKey[]).map((k) => (
              <Link
                key={k}
                href={href({ status: k })}
                aria-current={status === k ? "page" : undefined}
                className={cn(
                  "inline-flex h-[30px] items-center gap-[6px] rounded-full border px-[12px] text-[12.5px]",
                  status === k ? "border-accent-border bg-accent-soft font-semibold text-accent" : "border-line text-ink-2 hover:border-line-2 hover:text-ink"
                )}
              >
                {STATUS_FILTERS[k].label}
                <span className="tnum text-[11.5px] opacity-75">{countFor(k)}</span>
              </Link>
            ))}
          </nav>
        </div>

        {rows.length === 0 ? (
          <EmptyState
            icon={<CalendarDays strokeWidth={1.5} />}
            title="No appointments"
            message={
              status === "all"
                ? `Nothing is booked for ${range === "today" ? "this day" : "these days"}.`
                : `No ${STATUS_FILTERS[status].label.toLowerCase()} appointments in this range. Try All.`
            }
            action={
              status !== "all" ? (
                <Link href={href({ status: "all" })} className={buttonVariants({ variant: "secondary" })}>
                  Show all
                </Link>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH className="w-[96px]">Time</TH>
                <TH>Patient</TH>
                <TH>Consultant</TH>
                <TH>Reason</TH>
                <TH className="w-[130px]">Status</TH>
                <TH className="w-[80px]" />
              </tr>
            </THead>
            {groups.map((g) => (
              <TBody key={g.key}>
                {range !== "today" && (
                  <tr className="bg-surface-3">
                    <td colSpan={6} className="px-[20px] py-[6px] text-[11.5px] font-semibold uppercase tracking-[0.06em] text-ink-2">
                      {g.day.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}
                      <span className="ml-[8px] font-normal normal-case tracking-normal text-ink-3">{g.items.length} booked</span>
                    </td>
                  </tr>
                )}
                {g.items.map((r) => (
                  <TR key={r.id}>
                    <TD className="whitespace-nowrap font-medium tnum">{fmtTime(r.slotAt)}</TD>
                    <TD>
                      <span className="flex items-center gap-[6px]">
                        <span className="min-w-0">
                          <Link href={`/patients/${r.patientId}`} className="block whitespace-nowrap font-semibold text-ink hover:text-accent">
                            {r.patientName}
                          </Link>
                          <span className="block font-mono text-[11.5px] text-ink-3 tnum">
                            {r.uhid} · {ageSex(r.age, r.sex)}
                          </span>
                        </span>
                        <QuickViewButton patientId={r.patientId} name={r.patientName} />
                      </span>
                    </TD>
                    <TD className="whitespace-nowrap text-ink-2">
                      {r.consultantName}
                      <span className="block text-[12px] text-ink-3">{r.department}</span>
                    </TD>
                    <TD className="max-w-[260px] truncate text-[13px] text-ink-2" title={r.reason ?? undefined}>
                      {r.reason ?? "–"}
                    </TD>
                    <TD>
                      <AppointmentBadge status={r.status} />
                    </TD>
                    <TD className="text-right">
                      <Link href={`/appointments/${r.id}`} className="text-[13px] font-medium text-accent hover:underline">
                        Open
                      </Link>
                    </TD>
                  </TR>
                ))}
              </TBody>
            ))}
          </Table>
        )}
        {rows.length === LIMIT && (
          <p className="border-t border-line px-[20px] py-[10px] text-[12.5px] text-ink-3">
            Showing the first {LIMIT}. Narrow the range or status to see the rest.
          </p>
        )}
      </Panel>
    </>
  );
}
