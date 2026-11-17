import "server-only";
import { aliasedTable, and, asc, eq, gt, inArray, isNull, lt, lte } from "drizzle-orm";
import { appUser, calendarEvent, consultant, db, first } from "@/lib/db";
import { statusByConsultant, type DoctorStatus } from "@/lib/calendar";

/**
 * The Calendar's reads (hospital feedback step 2), shared by /calendar, Book
 * OPD Visit, the OPD Queue and the doctor's dashboard. The rules are in
 * @/lib/calendar (pure); this module only reads.
 */

const creator = aliasedTable(appUser, "calendar_event_creator");
const canceller = aliasedTable(appUser, "calendar_event_canceller");

const ROW = {
  id: calendarEvent.id,
  consultantId: calendarEvent.consultantId,
  consultantName: consultant.name,
  department: consultant.department,
  title: calendarEvent.title,
  type: calendarEvent.type,
  startsAt: calendarEvent.startsAt,
  endsAt: calendarEvent.endsAt,
  allDay: calendarEvent.allDay,
  location: calendarEvent.location,
  notes: calendarEvent.notes,
  createdAt: calendarEvent.createdAt,
  createdByName: creator.name,
  cancelledAt: calendarEvent.cancelledAt,
  cancelledByName: canceller.name,
  cancelReason: calendarEvent.cancelReason,
};

function rows() {
  return db
    .select(ROW)
    .from(calendarEvent)
    .innerJoin(consultant, eq(consultant.id, calendarEvent.consultantId))
    .leftJoin(creator, eq(creator.id, calendarEvent.createdBy))
    .leftJoin(canceller, eq(canceller.id, calendarEvent.cancelledBy));
}

export type CalendarRow = NonNullable<Awaited<ReturnType<typeof eventById>>>;

/**
 * The events of these consultants that fall (in part) in [from, to), in time
 * order (every consultant's when `consultantIds` is not given). Cancelled ones too when `withCancelled` (the calendar shows them
 * struck through); never for a status.
 */
export async function eventsBetween(opts: { from: Date; to: Date; consultantIds?: number[]; withCancelled?: boolean }) {
  if (opts.consultantIds && opts.consultantIds.length === 0) return [];
  return await rows()
    .where(
      and(
        opts.consultantIds ? inArray(calendarEvent.consultantId, opts.consultantIds) : undefined,
        lt(calendarEvent.startsAt, opts.to),
        gt(calendarEvent.endsAt, opts.from),
        opts.withCancelled ? undefined : isNull(calendarEvent.cancelledAt)
      )
    )
    .orderBy(asc(calendarEvent.startsAt), asc(calendarEvent.endsAt), asc(calendarEvent.id));
}

export async function eventById(id: number) {
  return await rows().where(eq(calendarEvent.id, id)).then(first);
}

/**
 * Each consultant's status now ("In a meeting until 3:30 pm", "On leave
 * today"), for the consultants an event covers now; all consultants when
 * `consultantIds` is not given. Informational only: nothing refuses a booking
 * because of it.
 */
export async function doctorStatusesNow(now: Date, consultantIds?: number[]): Promise<Map<number, DoctorStatus>> {
  if (consultantIds && consultantIds.length === 0) return new Map();
  const covering = await db
    .select({
      consultantId: calendarEvent.consultantId,
      title: calendarEvent.title,
      type: calendarEvent.type,
      startsAt: calendarEvent.startsAt,
      endsAt: calendarEvent.endsAt,
      allDay: calendarEvent.allDay,
      cancelledAt: calendarEvent.cancelledAt,
    })
    .from(calendarEvent)
    .where(
      and(
        consultantIds ? inArray(calendarEvent.consultantId, consultantIds) : undefined,
        lte(calendarEvent.startsAt, now),
        gt(calendarEvent.endsAt, now),
        isNull(calendarEvent.cancelledAt)
      )
    );
  return statusByConsultant(covering, now);
}
