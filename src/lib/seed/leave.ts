import { and, eq, isNotNull } from "drizzle-orm";
import * as s from "@/lib/db/schema";
import { addDays, isoDate } from "@/lib/scheduling";
import { parseDay } from "@/lib/calendar";
import { fmtBalance, fmtDays, fmtLeaveDates, leaveDays } from "@/lib/leave";
import type { Change } from "@/lib/audit";
import type { Db } from "./index";

/**
 * Demo leave (hospital feedback step 5d, migration 0027). Runs after the
 * administration foundation and the assets (departments, staff, logins,
 * module grants). Every name and reason is fictional.
 *
 *  - Doctors' staff records: the 5a seed gave doctors none, so a Medical
 *    department and a staff record for every doctor login (linked to it,
 *    with no reporting manager: the administrator decides their leave). The
 *    ophthalmologists' records are in the Ophthalmology department when the
 *    5a seed has added it (owner decision, 30 Nov 2026), the rest in Medical.
 *  - Four leave types: Casual (12 days a year), Sick (12), Earned (15) and
 *    Leave without pay (no balance).
 *  - A balance of each of the three for every active staff member for the
 *    current year, at the entitlement (Earned leave carries 3 days forward
 *    for two long-serving staff, an audited adjustment), with the days of
 *    the approved leave below used.
 *  - Leave in each state, dated from the day of the reset: pending with a
 *    reporting manager (a front office executive's, waiting for the front
 *    office supervisor; a staff nurse's, waiting for the ward sister),
 *    pending for the administrator (a doctor's; a ward boy's whose manager
 *    has no login, applied on his behalf by the front office supervisor,
 *    who holds Leave; the departments seed, 30 Nov 2026, then gives his
 *    manager, the housekeeping supervisor, a login, so it waits for her),
 *    approved (a pharmacist's past sick leave; another,
 *    retrospective; an accounts executive's coming leave; and a doctor's
 *    leave from tomorrow, also a Leave event on her Calendar), rejected
 *    (with the manager's comment), and cancelled (once while pending, once
 *    after approval, before it began, its days restored).
 *
 * Written as the actions write them, audit rows included. A login or staff
 * record missing from this database leaves its rows out, never invented.
 */

const DAY = 24 * 60 * 60 * 1000;

const TYPES = [
  { name: "Casual leave", tracksBalance: true, annualEntitlement: 12 },
  { name: "Sick leave", tracksBalance: true, annualEntitlement: 12 },
  { name: "Earned leave", tracksBalance: true, annualEntitlement: 15 },
  { name: "Leave without pay", tracksBalance: false, annualEntitlement: null },
] as const;
type TypeName = (typeof TYPES)[number]["name"];

type SeedLeave = {
  /** The staff member, by name. */
  staff: string;
  type: TypeName;
  /** Days from the reset's day: the first and last day (the last defaults to the first). */
  from: number;
  to?: number;
  halfDay?: boolean;
  reason: string;
  /** Days before the reset it was applied. */
  appliedDaysAgo: number;
  /** The login that applied, when not the staff member's own (on their behalf). */
  appliedBy?: string;
  decision?: { by: string; approve: boolean; comment?: string; daysAfterApplying?: number };
  cancel?: { by: string; reason: string; daysAfterApplying: number };
};

const LEAVE: SeedLeave[] = [
  // Pending, with a reporting manager who has a login.
  { staff: "Anjali Deshpande", type: "Casual leave", from: 5, to: 6, reason: "Cousin's wedding in Hubballi.", appliedDaysAgo: 1 },
  { staff: "Shalini Gaikwad", type: "Earned leave", from: 12, to: 16, reason: "Visiting my parents in Kottayam.", appliedDaysAgo: 2 },
  // Pending for the administrator: a doctor (no manager), and a ward boy whose manager has no login.
  { staff: "Dr. Kiran Kumar", type: "Casual leave", from: 9, reason: "Personal work at the bank and the RTO.", appliedDaysAgo: 1 },
  {
    staff: "Raju Kumar",
    type: "Sick leave",
    from: 0,
    to: 1,
    reason: "Fever since last night; told the housekeeping supervisor by phone.",
    appliedDaysAgo: 0,
    appliedBy: "Sujatha Kumari",
  },
  // Approved: past, retrospective, coming, and a doctor's from tomorrow (on her Calendar).
  {
    staff: "Pooja Bhosale",
    type: "Sick leave",
    from: -20,
    to: -19,
    reason: "Viral fever.",
    appliedDaysAgo: 21,
    decision: { by: "Deepak Hegde", approve: true, comment: "Get well soon." },
  },
  {
    staff: "Imran Qureshi",
    type: "Sick leave",
    from: -8,
    halfDay: true,
    reason: "Dental extraction in the afternoon.",
    appliedDaysAgo: 6,
    decision: { by: "Deepak Hegde", approve: true },
  },
  {
    staff: "Farhan Shaikh",
    type: "Earned leave",
    from: 24,
    to: 27,
    reason: "Family trip to Goa.",
    appliedDaysAgo: 4,
    decision: { by: "Hospital Administrator", approve: true, comment: "Approved. Hand over the cash counter to Ravi." },
  },
  {
    staff: "Dr. Lakshmi Devi",
    type: "Casual leave",
    from: 1,
    to: 2,
    reason: "Attending my daughter's graduation in Chennai.",
    appliedDaysAgo: 5,
    decision: { by: "Hospital Administrator", approve: true, comment: "Approved. Dr. Venkat Prasad covers the paediatric OPD." },
  },
  // Rejected, with the manager's comment.
  {
    staff: "Harish Kamath",
    type: "Casual leave",
    from: 3,
    to: 4,
    reason: "Going to my native place.",
    appliedDaysAgo: 2,
    decision: { by: "Sujatha Kumari", approve: false, comment: "Anjali is away those two days. Please choose the following week." },
  },
  // Cancelled: once while pending, once after approval (before it began; its days restored).
  {
    staff: "Ravi Teja",
    type: "Casual leave",
    from: 7,
    reason: "House shifting.",
    appliedDaysAgo: 3,
    cancel: { by: "Ravi Teja", reason: "The move is postponed to next month.", daysAfterApplying: 1 },
  },
  {
    staff: "Sr. Grace D'Souza",
    type: "Earned leave",
    from: 20,
    to: 24,
    reason: "Pilgrimage to Velankanni.",
    appliedDaysAgo: 9,
    decision: { by: "Sr. Mary Thomas", approve: true, daysAfterApplying: 1 },
    cancel: { by: "Sr. Grace D'Souza", reason: "The trip is cancelled; the ICU is short of staff that week.", daysAfterApplying: 4 },
  },
];

/** Earned leave carried forward (3 days) for two long-serving staff, as an audited adjustment. */
const CARRIED = ["Sr. Mary Thomas", "Deepak Hegde"];

export async function seedLeave(db: Db, now: Date): Promise<void> {
  const audit = (row: Omit<typeof s.auditLog.$inferInsert, "patientId">) => db.insert(s.auditLog).values({ ...row, patientId: null });
  const logins = await db.select({ id: s.appUser.id, name: s.appUser.name, role: s.appUser.role, consultantId: s.appUser.consultantId }).from(s.appUser);
  const loginNamed = new Map(logins.map((l) => [l.name, l]));
  const admin = loginNamed.get("Hospital Administrator");
  if (!admin) return;

  // ── Doctors' staff records, in a Medical department, with no manager ─────
  await db.insert(s.department).values({ name: "Medical" }).onConflictDoNothing();
  const medical = (await db.select().from(s.department).where(eq(s.department.name, "Medical")))[0];
  const ophthalmology = (await db.select().from(s.department).where(eq(s.department.name, "Ophthalmology")))[0];
  const doctors = await db
    .select({ id: s.appUser.id, name: s.appUser.name, designation: s.consultant.designation, specialty: s.consultant.department })
    .from(s.appUser)
    .innerJoin(s.consultant, eq(s.consultant.id, s.appUser.consultantId))
    .where(and(eq(s.appUser.role, "doctor"), isNotNull(s.appUser.consultantId)))
    .orderBy(s.appUser.id);
  const linked = new Set(
    (await db.select({ userId: s.staff.userId }).from(s.staff).where(isNotNull(s.staff.userId))).map((r) => r.userId)
  );
  for (const [i, d] of doctors.entries()) {
    if (!medical || linked.has(d.id)) continue;
    await db
      .insert(s.staff)
      .values({
        name: d.name,
        employeeNo: `RFH-${String(101 + i).padStart(4, "0")}`,
        departmentId: d.specialty === "Ophthalmology" && ophthalmology ? ophthalmology.id : medical.id,
        designation: `${d.designation ?? "Consultant"}, ${d.specialty}`,
        joiningDate: `${2012 + (i % 10)}-${String(1 + ((i * 5) % 12)).padStart(2, "0")}-01`,
        reportsTo: null,
        userId: d.id,
        createdBy: admin.id,
      })
      .onConflictDoNothing();
  }

  // ── Leave types ──────────────────────────────────────────────────────────
  await db
    .insert(s.leaveType)
    .values(TYPES.map((t) => ({ name: t.name, tracksBalance: t.tracksBalance, annualEntitlement: t.annualEntitlement })))
    .onConflictDoNothing();
  const types = await db.select().from(s.leaveType);
  const typeNamed = new Map(types.map((t) => [t.name, t]));
  const created = new Date(now.getTime() - 60 * DAY);
  for (const t of types) {
    await audit({
      at: created,
      userId: admin.id,
      entity: "leave_type",
      entityId: t.id,
      action: "created",
      summary: `Added leave type ${t.name}`,
      changes: [
        { field: "Name", from: null, to: t.name },
        { field: "Balance", from: null, to: t.tracksBalance ? "Tracks a balance" : "No balance (leave without pay)" },
        ...(t.annualEntitlement !== null ? [{ field: "Annual entitlement", from: null, to: fmtDays(t.annualEntitlement) }] : []),
      ],
      reason: null,
    });
  }

  // ── Balances: every active staff member, every type with a balance, this year ──
  const people = await db
    .select({ id: s.staff.id, name: s.staff.name, userId: s.staff.userId, reportsTo: s.staff.reportsTo })
    .from(s.staff)
    .where(eq(s.staff.status, "active"));
  const staffNamed = new Map(people.map((p) => [p.name, p]));
  const year = Number(isoDate(now).slice(0, 4));
  const balanceKey = (staffId: number, typeId: number, y: number) => `${staffId}:${typeId}:${y}`;
  const balances = new Map<string, { allotted: number; used: number }>();
  for (const p of people) {
    for (const t of types) {
      if (!t.tracksBalance) continue;
      balances.set(balanceKey(p.id, t.id, year), { allotted: t.annualEntitlement ?? 0, used: 0 });
    }
  }
  const earned = typeNamed.get("Earned leave");
  const carried: { staffId: number; name: string }[] = [];
  for (const name of CARRIED) {
    const p = staffNamed.get(name);
    const b = p && earned ? balances.get(balanceKey(p.id, earned.id, year)) : undefined;
    if (p && b) {
      b.allotted += 3;
      carried.push({ staffId: p.id, name });
    }
  }

  // ── Requests ─────────────────────────────────────────────────────────────
  const dayOf = (offset: number) => isoDate(addDays(now, offset));
  const at = (daysAgo: number, hour: number) => {
    const d = new Date(now.getTime() - daysAgo * DAY);
    d.setHours(hour, 0, 0, 0);
    return d.getTime() > now.getTime() ? new Date(now.getTime() - 60_000) : d;
  };
  type Written = { requestId: number; days: number; staffId: number; typeId: number; year: number };
  const used: Written[] = [];

  for (const l of LEAVE) {
    const person = staffNamed.get(l.staff);
    const type = typeNamed.get(l.type);
    if (!person || !type) continue;
    const own = person.userId !== null ? logins.find((u) => u.id === person.userId) : undefined;
    const applier = l.appliedBy ? loginNamed.get(l.appliedBy) : own;
    if (!applier) continue;
    const from = dayOf(l.from);
    let to = dayOf(l.to ?? l.from);
    // A request stays in one calendar year (near the year's end, the leave is cut at 31 Dec).
    if (to.slice(0, 4) !== from.slice(0, 4)) to = `${from.slice(0, 4)}-12-31`;
    if (l.halfDay) to = from;
    const days = leaveDays(from, to, !!l.halfDay);
    const appliedAt = at(l.appliedDaysAgo, 10);
    const decidedAt = l.decision ? at(Math.max(l.appliedDaysAgo - (l.decision.daysAfterApplying ?? 1), 0), 15) : null;
    const decider = l.decision ? loginNamed.get(l.decision.by) : undefined;
    if (l.decision && !decider) continue;
    const cancelledAt = l.cancel ? at(Math.max(l.appliedDaysAgo - l.cancel.daysAfterApplying, 0), 17) : null;
    const canceller = l.cancel ? loginNamed.get(l.cancel.by) : undefined;
    if (l.cancel && !canceller) continue;
    const approved = !!l.decision?.approve;
    const status: (typeof s.LEAVE_REQUEST_STATUSES)[number] = l.cancel ? "cancelled" : !l.decision ? "pending" : approved ? "approved" : "rejected";
    const retrospective = from < isoDate(appliedAt);
    const requestYear = Number(from.slice(0, 4));

    const [row] = await db
      .insert(s.leaveRequest)
      .values({
        staffId: person.id,
        leaveTypeId: type.id,
        fromDate: from,
        toDate: to,
        halfDay: !!l.halfDay,
        days,
        reason: l.reason,
        retrospective,
        status,
        appliedBy: applier.id,
        appliedAt,
        decidedBy: decider?.id ?? null,
        decidedAt,
        decisionComment: l.decision?.comment ?? null,
        cancelledBy: canceller?.id ?? null,
        cancelledAt,
        cancelReason: l.cancel?.reason ?? null,
      })
      .returning({ id: s.leaveRequest.id });
    if (!row) continue;
    const dates = fmtLeaveDates(from, to, !!l.halfDay);
    await audit({
      at: appliedAt,
      userId: applier.id,
      entity: "leave_request",
      entityId: row.id,
      action: "applied",
      summary: `${type.name} applied for ${person.name}: ${dates} (${fmtDays(days)})${retrospective ? ", retrospective" : ""}`,
      changes: [
        { field: "Type", from: null, to: type.name },
        { field: "Dates", from: null, to: dates },
        { field: "Days", from: null, to: fmtDays(days) },
        ...(l.appliedBy ? [{ field: "Applied on behalf of", from: null, to: person.name }] : []),
      ],
      reason: l.reason,
    });
    if (l.decision && decider && decidedAt) {
      const changes: Change[] = [{ field: "Status", from: "Awaiting approval", to: approved ? "Approved" : "Rejected" }];
      if (approved && type.tracksBalance) {
        const key = balanceKey(person.id, type.id, requestYear);
        const b = balances.get(key) ?? { allotted: type.annualEntitlement ?? 0, used: 0 };
        balances.set(key, b);
        changes.push({ field: `${type.name} left in ${requestYear}`, from: fmtBalance(b.allotted - b.used), to: fmtBalance(b.allotted - b.used - days) });
        b.used += days;
        used.push({ requestId: row.id, days, staffId: person.id, typeId: type.id, year: requestYear });
      }
      // A doctor's approved leave is a Leave event on their Calendar.
      const doctor = approved && own?.role === "doctor" && own.consultantId !== null ? own : undefined;
      if (doctor && doctor.consultantId !== null) {
        const start = parseDay(from);
        const last = parseDay(to);
        if (start && last) {
          const title = l.halfDay ? `${type.name} (half day)` : type.name;
          const [ev] = await db
            .insert(s.calendarEvent)
            .values({
              consultantId: doctor.consultantId,
              title,
              type: "leave",
              startsAt: start,
              endsAt: addDays(last, 1),
              allDay: true,
              notes: `From leave request ${row.id}, approved by ${decider.name}. Cancel the leave on My Leave or Staff Leave, not here.`,
              createdBy: decider.id,
              createdAt: decidedAt,
            })
            .returning({ id: s.calendarEvent.id });
          if (ev) {
            await audit({
              at: decidedAt,
              userId: decider.id,
              entity: "calendar_event",
              entityId: ev.id,
              action: "created",
              summary: `Leave added to ${person.name}'s calendar from leave request ${row.id}: ${title} (${fmtLeaveDates(from, to)})`,
              changes: [],
              reason: null,
            });
            changes.push({ field: "Calendar", from: null, to: "Leave event added to the doctor's calendar" });
            await db.update(s.leaveRequest).set({ calendarEventId: ev.id }).where(eq(s.leaveRequest.id, row.id));
          }
        }
      }
      await audit({
        at: decidedAt,
        userId: decider.id,
        entity: "leave_request",
        entityId: row.id,
        action: approved ? "approved" : "rejected",
        summary: `${type.name} for ${person.name} ${approved ? "approved" : "rejected"}: ${dates} (${fmtDays(days)})`,
        changes,
        reason: l.decision.comment ?? null,
      });
    }
    if (l.cancel && canceller && cancelledAt) {
      const changes: Change[] = [{ field: "Status", from: approved ? "Approved" : "Awaiting approval", to: "Cancelled" }];
      const was = used.find((u) => u.requestId === row.id);
      if (was) {
        const b = balances.get(balanceKey(was.staffId, was.typeId, was.year))!;
        changes.push({ field: `${type.name} left in ${was.year}`, from: fmtBalance(b.allotted - b.used), to: fmtBalance(b.allotted - b.used + was.days) });
        b.used -= was.days;
      }
      await audit({
        at: cancelledAt,
        userId: canceller.id,
        entity: "leave_request",
        entityId: row.id,
        action: "cancelled",
        summary: `${type.name} for ${person.name} cancelled: ${dates} (${fmtDays(days)})`,
        changes,
        reason: l.cancel.reason,
      });
    }
  }

  // ── Write the balances, then the carried-forward adjustments' audit rows ──
  const balanceIds = new Map<string, number>();
  for (const [key, b] of balances) {
    const [staffId, leaveTypeId, y] = key.split(":").map(Number);
    const [row] = await db
      .insert(s.leaveBalance)
      .values({ staffId, leaveTypeId, year: y, allotted: b.allotted, used: b.used, updatedBy: admin.id, updatedAt: created })
      .onConflictDoNothing()
      .returning({ id: s.leaveBalance.id });
    if (row) balanceIds.set(key, row.id);
  }
  if (earned) {
    for (const c of carried) {
      const id = balanceIds.get(balanceKey(c.staffId, earned.id, year));
      const b = balances.get(balanceKey(c.staffId, earned.id, year));
      if (!id || !b) continue;
      await audit({
        at: created,
        userId: admin.id,
        entity: "leave_balance",
        entityId: id,
        action: "adjusted",
        summary: `Earned leave ${year} for ${c.name}: 3 added, now ${fmtBalance(b.allotted)} allotted`,
        changes: [
          { field: "Days allotted", from: fmtBalance(b.allotted - 3), to: fmtBalance(b.allotted) },
          { field: "Days left", from: fmtBalance(b.allotted - 3 - b.used), to: fmtBalance(b.allotted - b.used) },
        ],
        reason: "Carried forward from last year (3 days, as the leave policy allows).",
      });
    }
  }
}
