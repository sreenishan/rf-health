import { and, count, gte, inArray, lt } from "drizzle-orm";
import { appointment, db } from "@/lib/db";
import { AWAITING, addDays, startOfDay } from "../../appointments/_lib/scheduling";

/** The Appointments list filtered to today's appointments still to arrive (its "To arrive" chip). */
export const TO_ARRIVE_HREF = "/appointments?view=list&status=awaiting";

/**
 * UI-28: how many of today's appointments are still to arrive. Appointment
 * patients join the OPD queue only when marked Arrived, so without this the
 * desk's first screen of the day says nobody is booked while the diary is full.
 *
 * Counted exactly as the Appointments list counts its "To arrive" chip for
 * today (appointments/_lib/list-view.tsx: a slot from local midnight to the
 * next, status Booked or Confirmed, AWAITING), so the line on the OPD Queue
 * and the list it links to always agree. Read only.
 */
export async function appointmentsToArriveToday(now: Date): Promise<number> {
  const from = startOfDay(now);
  const [row] = await db
    .select({ n: count() })
    .from(appointment)
    .where(
      and(gte(appointment.slotAt, from), lt(appointment.slotAt, addDays(from, 1)), inArray(appointment.status, [...AWAITING]))
    );
  return Number(row?.n ?? 0);
}
