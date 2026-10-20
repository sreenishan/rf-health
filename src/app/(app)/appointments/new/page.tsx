import Link from "next/link";
import { redirect } from "next/navigation";
import { canAct } from "@/lib/action-roles";
import { AlertTriangle, CalendarCheck, CalendarPlus, ChevronLeft, ChevronRight } from "lucide-react";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { appointment, consultant, db, patient, first } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { bookAppointment } from "@/app/actions/scheduling";
import { SLOT_TIMES } from "@/lib/constants";
import { bookableSpecialties, getSpecialty } from "@/lib/specialties";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import {
  HOLDS_SLOT,
  SESSIONS,
  addDays,
  dayBounds,
  isSameDay,
  isSlot,
  isoDate,
  parseIsoDate,
  slotAt,
  slotKey,
  slotLabel,
  startOfDay,
  withParams,
} from "../_lib/scheduling";
import { PatientPicker, StepTitle } from "../_lib/scheduling-ui";
import { chooseConsultant, chooseSlot } from "../_lib/booking-choice";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { readBookingReason } from "@/lib/booking-draft";
import { FOLLOW_UP_REASON, FOLLOW_UP_STATUS, followUpById, followUpFlags, type FollowUpStatus } from "@/lib/follow-up";
import { FollowUpOutcome } from "../../follow-ups/_lib/follow-up-ui";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Booking a slot (§5.2). Four steps, read top to bottom: who, which
 * consultant, which quarter hour, and what for.
 *
 * Every choice except the slot itself is a link that rewrites the query string
 * — so the consultant's own free/taken pattern is re-read on the server each
 * time, the back button works, and a link pasted to a colleague opens the same
 * half-filled form. Arriving from a free cell on the day grid, the consultant,
 * the day and the time are already made; only the patient is left to name.
 */

const CHIP =
  "flex h-[34px] w-full flex-col items-center justify-center rounded-[4px] border px-1 leading-none";

export default async function BookAppointmentPage({
  searchParams,
}: {
  searchParams: Promise<{
    date?: string;
    consultantId?: string;
    department?: string;
    slot?: string;
    patientId?: string;
    q?: string;
    refused?: string;
    taken?: string;
    passed?: string;
    followUpId?: string;
  }>;
}) {
  const user = await requirePageAccess();
  // Doctors reach /appointments from their menu, but only the front desk books.
  if (!canAct(user.role, "bookAppointment")) redirect("/no-access");
  await ensureSeeded();
  const sp = await searchParams;
  // The picker's "Register Patient" (after a search that finds nobody), only where it opens (CD-1).
  const canRegister = canAccess(user.role, "/patients/new");

  const today = new Date();
  const day = parseIsoDate(sp.date, today);
  const iso = isoDate(day);
  const { start, end } = dayBounds(day);
  const q = (sp.q ?? "").trim();
  // Back from a refused booking: the typed reason comes from a short-lived
  // cookie (never the URL). Read only when coming back from a refusal, and only for the same patient.
  const typedReason = (sp.refused ? await readBookingReason(Number(sp.patientId) || 0) : "").trim();

  const doctors = await db.select().from(consultant).orderBy(asc(consultant.name));
  // Active specialties that have someone to book with.
  const departments = await bookableSpecialties(doctors);
  if (departments.length === 0) return <NoConsultants />;

  const selectedPatient = await db
      .select()
      .from(patient)
      .where(eq(patient.id, parseId(sp.patientId) ?? 0)).then(first);

  // Booking a follow-up (the Book link on /follow-ups): the form is the same,
  // with the follow-up named above it and its id posted with the booking, which
  // links the two in one transaction. Only while the chosen patient is the
  // follow-up's own; changing the patient makes this a plain booking.
  const followUpId = parseId(sp.followUpId);
  const fu =
    followUpId && selectedPatient
      ? await followUpById(followUpId)
      : undefined;
  const forFollowUp = fu && selectedPatient && fu.patientId === selectedPatient.id ? fu : undefined;
  const fuFlags = forFollowUp ? followUpFlags(forFollowUp) : undefined;
  // Already booked, attended or cancelled: say so and offer nothing to submit.
  const fuClosed = !!fuFlags && !fuFlags.needsBooking;
  const reason = typedReason || (forFollowUp ? FOLLOW_UP_REASON : "");

  // Which consultant the form is on (see chooseConsultant). A follow-up whose
  // consultant cannot be booked any more gets nobody in their place: the
  // warning below names them, and the clerk chooses a consultant and a slot.
  const { dept, chosen, followUpUnbookable } = chooseConsultant({
    doctors,
    departments,
    consultantId: sp.consultantId,
    department: sp.department,
    followUpConsultantId: forFollowUp && !fuClosed ? forFollowUp.consultantId : undefined,
  });
  const inDept = doctors.filter((c) => c.department === dept);
  const unbookableWhy =
    forFollowUp && followUpUnbookable ? await notBookableReason(forFollowUp.department) : undefined;

  // That consultant's day, so the picker never offers a slot the grid has
  // already filled. The server action re-reads it anyway — this is the
  // courtesy, not the guarantee. Only appointments that hold their slot count:
  // a cancelled one has given it up and the slot is free to book again.
  const dayRows = chosen
    ? await db
        .select({
          slotAt: appointment.slotAt,
          patientName: patient.name,
          status: appointment.status,
        })
        .from(appointment)
        .innerJoin(patient, eq(appointment.patientId, patient.id))
        .where(
          and(
            eq(appointment.consultantId, chosen.id),
            gte(appointment.slotAt, start),
            lt(appointment.slotAt, end),
            inArray(appointment.status, HOLDS_SLOT)
          )
        )
    : [];

  const taken = new Map<string, string>();
  for (const r of dayRows) taken.set(slotKey(r.slotAt), r.patientName);

  // A slot whose time has passed (earlier today, or all of an earlier day) is
  // shown but cannot be chosen; bookAppointment refuses it too.
  const passed = (s: string) => slotAt(day, s).getTime() <= today.getTime();
  const free = SLOT_TIMES.filter((s) => !taken.has(s) && !passed(s));
  const bookedCount = SLOT_TIMES.filter((s) => taken.has(s)).length;

  // Back from a refused booking: the slot that went to someone else, or whose
  // time passed while the form was open.
  const refused = sp.taken && isSlot(sp.taken) ? sp.taken : undefined;
  const refusedPassed = sp.passed && isSlot(sp.passed) ? sp.passed : undefined;
  // A slot asked for by name (a cell on the day grid) is chosen only while it
  // is free. When it is not, the page says so and chooses no other slot in its
  // place; nor after a refusal, nor for a follow-up whose own consultant cannot
  // be booked (the clerk chooses). Otherwise the first free slot is offered.
  const requested = sp.slot && isSlot(sp.slot) ? sp.slot : undefined;
  const { wanted, unavailable, preselected } = chooseSlot({
    consultantChosen: !!chosen,
    free,
    requested,
    refused: !!(refused || refusedPassed),
    followUpUnbookable,
  });

  /** Everything chosen so far, carried through every link on this page. */
  const carry = {
    date: iso,
    consultantId: chosen?.id,
    // With nobody chosen yet (a follow-up whose consultant cannot be booked),
    // the department being looked at.
    department: chosen ? undefined : dept,
    // The slot as asked for, so a "not available" notice survives picking the patient.
    slot: requested,
    patientId: selectedPatient?.id,
    followUpId: forFollowUp?.id,
  };
  /** The patient picker drops the follow-up: another patient is a plain booking. */
  const pickerCarry = { ...carry, followUpId: undefined };

  return (
    <>
      <PageHeader
        title="Book Appointment"
        subtitle={[dept, chosen?.name, fmtDate(day)].filter(Boolean).join(" · ")}
        breadcrumb={
          <>
            <Link href="/appointments" className="hover:text-accent hover:underline">
              Appointments
            </Link>
            <span className="mx-1.5">/</span>
            <span>Book Appointment</span>
          </>
        }
        actions={
          <Link
            href={withParams("/appointments", { date: iso })}
            className={buttonVariants({ variant: "secondary", size: "md" })}
          >
            Back to day grid
          </Link>
        }
      />

      {/* The one race this screen can lose: two clerks on the same free cell.
          The action refuses the second booking and sends it back here saying
          exactly which slot went, and to whom. */}
      {refused && chosen && (
        <div className="mb-4 flex items-start gap-2 rounded border border-critical-border bg-critical-soft px-3 py-2 text-[12px] text-critical">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <span>
            <span className="font-semibold">{slotLabel(refused)} was taken</span> while this form
            was open. {chosen.name} now has {taken.get(refused) ?? "another patient"} in that
            slot. Nothing has been booked. Pick another time below.
          </span>
        </div>
      )}
      {refusedPassed && (
        <div className="mb-4 flex items-start gap-2 rounded border border-critical-border bg-critical-soft px-3 py-2 text-[12px] text-critical">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <span>
            <span className="font-semibold">
              {slotLabel(refusedPassed)} on {fmtDate(day)} has passed.
            </span>{" "}
            Nothing has been booked. Pick a later time below.
          </span>
        </div>
      )}
      {/* Asked for a slot (a cell on the day grid) that is not free any more:
          say so rather than quietly choosing another one. */}
      {unavailable && chosen && (
        <div className="mb-4 flex items-start gap-2 rounded border border-warn-border bg-warn-soft px-3 py-2 text-[12px] text-warn">
          <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
          <span>
            <span className="font-semibold">{slotLabel(unavailable)} is not available.</span>{" "}
            {taken.has(unavailable)
              ? `${chosen.name} already has ${taken.get(unavailable)} in that slot.`
              : `That time on ${fmtDate(day)} has passed.`}{" "}
            Pick another time below.
          </span>
        </div>
      )}

      {forFollowUp && fuFlags && (
        <Panel
          className="mb-4"
          bodyClassName="px-[20px] py-[14px]"
          title={
            <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
              <CalendarCheck size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
              Booking a follow-up
            </span>
          }
          actions={
            canAccess(user.role, `/follow-ups/${forFollowUp.id}`) ? (
              <Link href={`/follow-ups/${forFollowUp.id}`} className="text-[12.5px] font-medium text-accent hover:underline">
                Open follow-up
              </Link>
            ) : undefined
          }
        >
          <p className="text-[12.5px] text-ink-3">
            Recommended by {forFollowUp.consultantName} on {fmtDate(forFollowUp.createdAt)}, due{" "}
            <span className="font-semibold text-ink">{fmtDate(forFollowUp.dueOn)}</span>.
          </p>
          <p className="mt-[6px] whitespace-pre-line text-[13.5px] leading-[20px] text-ink">{forFollowUp.instructions}</p>
          {fuClosed && (
            <div className="mt-[12px] flex items-start gap-2 rounded border border-critical-border bg-critical-soft px-3 py-2 text-[12px] text-critical">
              <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
              <span>
                <span className="font-semibold">
                  This follow-up is already {FOLLOW_UP_STATUS[forFollowUp.status as FollowUpStatus]?.toLowerCase() ?? forFollowUp.status}.
                </span>{" "}
                <FollowUpOutcome f={forFollowUp} canOpenAppointments={canAccess(user.role, "/appointments/0")} />. Nothing
                can be booked against it again.
              </span>
            </div>
          )}
          {fuFlags.lapsed && (
            <p className="mt-[10px] text-[12px] text-warn">
              Its last appointment did not take place. Booking now puts the follow-up on the new appointment.
            </p>
          )}
          {/* Its consultant cannot be booked any more: say who and why, and
              choose nobody in their place (see chooseConsultant). */}
          {followUpUnbookable && (
            <div className="mt-[12px] flex items-start gap-2 rounded border border-warn-border bg-warn-soft px-3 py-2 text-[12px] text-warn">
              <AlertTriangle size={14} strokeWidth={2.5} className="mt-px shrink-0" />
              <span>
                <span className="font-semibold">{forFollowUp.consultantName} cannot be booked.</span> {unbookableWhy}{" "}
                {chosen
                  ? `This follow-up will be booked with ${chosen.name} instead. Choose a slot below.`
                  : "No other consultant has been chosen in their place. Choose the consultant for this follow-up below, then a slot."}
              </span>
            </div>
          )}
        </Panel>
      )}

      {!selectedPatient ? (
        <PatientPicker
          step={1}
          path="/appointments/new"
          carry={pickerCarry}
          q={q}
          note={`· for ${chosen ? `${chosen.name}, ` : ""}${fmtDate(day)}${wanted ? ` at ${slotLabel(wanted)}` : ""}`}
          canRegister={canRegister}
        />
      ) : (
        <form action={bookAppointment}>
          <input type="hidden" name="date" value={iso} />
          {chosen && <input type="hidden" name="consultantId" value={chosen.id} />}
          {forFollowUp && <input type="hidden" name="followUpId" value={forFollowUp.id} />}

          <PatientPicker
            step={1}
            path="/appointments/new"
            carry={pickerCarry}
            q={q}
            selected={selectedPatient}
            canRegister={canRegister}
          />

          {/* ── 2 · Consultant ─────────────────────────────────────────── */}
          <Panel
            className="mb-4"
            bodyClassName="p-[16px]"
            title={<StepTitle n={2} label="Consultant" />}
            actions={
              <span className="text-[11px] text-ink-3">
                {chosen
                  ? `${bookedCount} of ${SLOT_TIMES.length} slots booked with ${chosen.name} on ${fmtDate(day)}`
                  : "No consultant chosen"}
              </span>
            }
          >
            <div className="mb-2 flex flex-wrap gap-1.5">
              {departments.map((d) => (
                <Link
                  key={d}
                  href={withParams("/appointments/new", {
                    ...carry,
                    consultantId: undefined,
                    department: d,
                    q,
                  })}
                  aria-current={d === dept ? "true" : undefined}
                  className={cn(
                    "inline-flex h-8 items-center rounded-[5px] border px-2.5 text-[12px] leading-none",
                    d === dept
                      ? "border-accent bg-accent-soft font-semibold text-accent"
                      : "border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                  )}
                >
                  {d}
                </Link>
              ))}
            </div>
            {!dept && (
              <p className="text-[12px] text-ink-3">Choose a specialty to see its consultants.</p>
            )}
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {inDept.map((c) => {
                const active = c.id === chosen?.id;
                return (
                  <Link
                    key={c.id}
                    href={withParams("/appointments/new", {
                      ...carry,
                      consultantId: c.id,
                      slot: undefined,
                      q,
                    })}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex min-w-0 flex-col justify-center rounded-[5px] border px-2.5 py-1.5",
                      active
                        ? "border-accent bg-accent-soft"
                        : "border-line-2 bg-white shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                    )}
                  >
                    <span
                      className={cn(
                        "truncate text-[12.5px] font-semibold leading-tight tracking-[-0.01em]",
                        active ? "text-accent" : "text-ink"
                      )}
                    >
                      {c.name}
                    </span>
                    <span className="truncate text-[10.5px] leading-tight text-ink-3">
                      {c.qualification}
                    </span>
                  </Link>
                );
              })}
            </div>
          </Panel>

          {/* ── 3 · Day and slot ───────────────────────────────────────── */}
          <Panel
            className="mb-4"
            bodyClassName="p-[16px]"
            title={<StepTitle n={3} label="Day & Slot" />}
            actions={<DayNav day={day} today={today} carry={carry} q={q} />}
          >
            {!chosen ? (
              <p className="text-[12px] text-ink-3">
                Choose a consultant above to see their free slots on {fmtDate(day)}.
              </p>
            ) : (
              <>
                {SESSIONS.map((session) => (
                  <div key={session.name} className="mb-2.5 last:mb-0">
                    <p className="microlabel mb-1.5">
                      {session.name} · {slotLabel(session.slots[0])} –{" "}
                      {slotLabel(session.slots[session.slots.length - 1])}
                    </p>
                    <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">
                      {session.slots.map((slot) => {
                        const holder = taken.get(slot);
                        const gone = !holder && passed(slot);
                        return (
                          <label key={slot} className="min-w-0">
                            <input
                              type="radio"
                              name="slot"
                              value={slot}
                              required
                              disabled={!!holder || gone}
                              defaultChecked={slot === preselected}
                              className="peer sr-only"
                            />
                            <span
                              className={cn(
                                CHIP,
                                holder || gone
                                  ? "cursor-not-allowed border-line bg-surface-2 text-ink-3"
                                  : "cursor-pointer border-line-2 bg-white text-ink shadow-[var(--shadow-card)] hover:border-accent-border hover:bg-accent-soft",
                                "peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent",
                                "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                              )}
                            >
                              <span className="tnum text-[12px] font-semibold">{slotLabel(slot)}</span>
                              <span className="mt-[3px] w-full truncate text-center text-[10px] text-ink-3">
                                {holder ?? (gone ? "Passed" : "Free")}
                              </span>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))}
                {free.length === 0 && (
                  <p className="mt-1 text-[11.5px] text-warn">
                    {day.getTime() < startOfDay(today).getTime()
                      ? `${fmtDate(day)} has passed. Move to today or a later day.`
                      : bookedCount === SLOT_TIMES.length
                        ? `${chosen.name} is fully booked on ${fmtDate(day)}. Move to the next day, or pick another consultant in ${dept}.`
                        : `${chosen.name} has no free slot left on ${fmtDate(day)}. Move to the next day, or pick another consultant in ${dept}.`}
                  </p>
                )}
              </>
            )}
          </Panel>

          {/* ── 4 · Reason ─────────────────────────────────────────────── */}
          <Panel className="mb-4" bodyClassName="px-[20px] py-[16px]" title={<StepTitle n={4} label="Reason for Visit" />}>
            <FieldGrid>
              <Field
                label="Presenting reason"
                required
                span={8}
                hint="One line, as the patient gave it on the phone. It rides on the day grid so the consultant sees what the slot is for before the file reaches them."
              >
                <Input
                  name="reason"
                  required
                  maxLength={80}
                  defaultValue={reason}
                  placeholder="Follow-up: blood pressure review and repeat prescription"
                />
              </Field>
            </FieldGrid>
          </Panel>

          <div className="flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3.5 py-2.5 shadow-[var(--shadow-card)]">
            {chosen ? (
              <p className="text-[11.5px] text-ink-3">
                The slot is held for{" "}
                <span className="font-semibold text-ink">{selectedPatient.name}</span> with{" "}
                <span className="font-semibold text-ink">{chosen.name}</span>. The OPD encounter is
                opened when they report to the desk, not now.
              </p>
            ) : (
              <p className="text-[11.5px] text-ink-3">
                Choose a consultant and a slot for{" "}
                <span className="font-semibold text-ink">{selectedPatient.name}</span> before booking.
              </p>
            )}
            <SubmitButton size="lg" disabled={!chosen || free.length === 0 || fuClosed}>
              <CalendarPlus size={15} strokeWidth={2} />
              Book Slot
            </SubmitButton>
          </div>
        </form>
      )}
    </>
  );
}

/**
 * Why a follow-up's consultant cannot be booked: their specialty is inactive,
 * or missing from the Specialties master (bookAppointment refuses both).
 */
async function notBookableReason(department: string): Promise<string> {
  const s = await getSpecialty(department);
  if (!s) return `Their specialty, ${department}, is not in the Specialties master, so it is not offered for booking.`;
  if (!s.active) return `Their specialty, ${department}, is inactive in the Specialties master, so it is not offered for booking.`;
  return `Their specialty, ${department}, is not offered for booking.`;
}

/** No active specialty has a consultant: nothing can be booked yet. */
function NoConsultants() {
  return (
    <>
      <PageHeader title="Book Appointment" />
      <Panel>
        <EmptyState
          icon={<CalendarPlus strokeWidth={1.5} />}
          title="No consultant to book with"
          message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
          action={
            <Link href="/appointments" className={buttonVariants({ variant: "secondary" })}>
              Back to appointments
            </Link>
          }
        />
      </Panel>
    </>
  );
}

/** Day stepper for the slot picker — links only, so it can live inside the form. */
function DayNav({
  day,
  today,
  carry,
  q,
}: {
  day: Date;
  today: Date;
  carry: Record<string, string | number | undefined>;
  q: string;
}) {
  const step = (n: number) =>
    withParams("/appointments/new", {
      ...carry,
      q,
      slot: undefined,
      date: isoDate(addDays(day, n)),
    });
  const arrow =
    "inline-flex h-7 w-7 items-center justify-center rounded-[5px] border border-line-2 bg-white text-ink-2 hover:border-ink-3/40 hover:bg-surface-3";

  return (
    <span className="flex items-center gap-1.5">
      <Link href={step(-1)} aria-label="Previous day" className={arrow}>
        <ChevronLeft size={14} strokeWidth={2} />
      </Link>
      <span className="tnum min-w-[124px] text-center text-[12px] font-medium text-ink">
        {fmtDate(day)}
        {isSameDay(day, today) && <span className="ml-1.5 text-[11px] text-ink-3">today</span>}
      </span>
      <Link href={step(1)} aria-label="Next day" className={arrow}>
        <ChevronRight size={14} strokeWidth={2} />
      </Link>
    </span>
  );
}
