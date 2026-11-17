import Link from "next/link";
import { redirect } from "next/navigation";
import { canAct } from "@/lib/action-roles";
import { activeConsultants, specialtiesByConsultant } from "@/lib/consultant-specialties";
import {
  AlertTriangle,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { and, asc, eq, gte, inArray, lt } from "drizzle-orm";
import { appointment, consultant, db, patient, first } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { bookAppointment } from "@/app/actions/scheduling";
import { SLOT_TIMES } from "@/lib/constants";
import { bookableSpecialties, getSpecialty } from "@/lib/specialties";
import { cn, fmtDate } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { CardLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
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
import { ChoiceChips, FormFooter, PatientPicker } from "../_lib/scheduling-ui";
import { chooseConsultant, chooseSlot } from "../_lib/booking-choice";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { readBookingReason } from "@/lib/booking-draft";
import { FOLLOW_UP_REASON, FOLLOW_UP_STATUS, followUpById, followUpFlags, type FollowUpStatus } from "@/lib/follow-up";
import { FollowUpOutcome } from "../../follow-ups/_lib/follow-up-ui";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";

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
 *
 * Layout: the page header (no page breadcrumb: the app header carries the one
 * breadcrumb), any notice, then one panel per step titled with its basis beside
 * it (Patient, Consultant, Day & Slot, Reason for Visit) and the form footer
 * with Book Slot.
 */

/** A slot as a radio card: the time over who holds it ("Free", "Passed" or the patient). */
const CHIP =
  "flex h-[46px] w-full flex-col items-center justify-center gap-[2px] rounded-control border px-[6px] text-center motion-safe:transition-colors";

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

  // The active consultants, each once per specialty they practise (0020),
  // primary first: a consultant is listed under every specialty they see
  // patients in, and the booking asks which one when they have several.
  const active = await activeConsultants();
  const practised = await specialtiesByConsultant(active);
  const doctors = active.flatMap((c) => (practised.get(c.id) ?? []).map((department) => ({ ...c, department })));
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
  // The chosen consultant's specialties: more than one, and the form asks which this visit is for.
  const chosenSpecialties = chosen ? (practised.get(chosen.id) ?? []) : [];
  const recommenderInactive =
    forFollowUp && followUpUnbookable ? !active.some((c) => c.id === forFollowUp.consultantId) : false;
  const unbookableWhy =
    forFollowUp && followUpUnbookable
      ? recommenderInactive
        ? "They are inactive in the Consultants master, so they are not offered for booking."
        : await notBookableReason(forFollowUp.department)
      : undefined;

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
    // the department being looked at; with a consultant chosen in a specialty
    // other than their primary, that specialty (0020).
    department: chosen ? (chosen.department !== chosenSpecialties[0] ? dept : undefined) : dept,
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
        actions={
          <BackLink href={withParams("/appointments", { date: iso })}>Back to Day Grid</BackLink>
        }
      />

      {/* The one race this screen can lose: two clerks on the same free cell.
          The action refuses the second booking and sends it back here saying
          exactly which slot went, and to whom. */}
      {refused && chosen && (
        <Notice tone="critical" className="mb-[20px]">
          <p>
            <span className="font-semibold text-ink">{slotLabel(refused)} was taken</span> while this form
            was open. {chosen.name} now has {taken.get(refused) ?? "another patient"} in that
            slot. Nothing has been booked. Pick another time below.
          </p>
        </Notice>
      )}
      {refusedPassed && (
        <Notice tone="critical" className="mb-[20px]">
          <p>
            <span className="font-semibold text-ink">
              {slotLabel(refusedPassed)} on {fmtDate(day)} has passed.
            </span>{" "}
            Nothing has been booked. Pick a later time below.
          </p>
        </Notice>
      )}
      {/* Asked for a slot (a cell on the day grid) that is not free any more:
          say so rather than quietly choosing another one. */}
      {unavailable && chosen && (
        <Notice tone="warn" className="mb-[20px]">
          <p>
            <span className="font-semibold text-ink">{slotLabel(unavailable)} is not available.</span>{" "}
            {taken.has(unavailable)
              ? `${chosen.name} already has ${taken.get(unavailable)} in that slot.`
              : `That time on ${fmtDate(day)} has passed.`}{" "}
            Pick another time below.
          </p>
        </Notice>
      )}

      {forFollowUp && fuFlags && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-gutter py-[16px]"
          title="Booking a follow-up"
          actions={
            canAccess(user.role, `/follow-ups/${forFollowUp.id}`) ? (
              <CardLink href={`/follow-ups/${forFollowUp.id}`}>Open follow-up</CardLink>
            ) : undefined
          }
        >
          <p className="text-label text-ink-3">
            Recommended by {forFollowUp.consultantName} on {fmtDate(forFollowUp.createdAt)}, due{" "}
            <span className="font-semibold text-ink">{fmtDate(forFollowUp.dueOn)}</span>.
          </p>
          <p className="mt-[6px] whitespace-pre-line text-body text-ink">{forFollowUp.instructions}</p>
          {fuClosed && (
            <Notice tone="critical" className="mt-[14px]">
              <p>
                <span className="font-semibold text-ink">
                  This follow-up is already {FOLLOW_UP_STATUS[forFollowUp.status as FollowUpStatus]?.toLowerCase() ?? forFollowUp.status}.
                </span>{" "}
                <FollowUpOutcome f={forFollowUp} canOpenAppointments={canAccess(user.role, "/appointments/0")} />. Nothing
                can be booked against it again.
              </p>
            </Notice>
          )}
          {fuFlags.lapsed && (
            <p className="mt-[12px] flex items-start gap-[6px] text-label text-warn">
              <AlertTriangle size={14} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
              Its last appointment did not take place. Booking now puts the follow-up on the new appointment.
            </p>
          )}
          {/* Its consultant cannot be booked any more: say who and why, and
              choose nobody in their place (see chooseConsultant). */}
          {followUpUnbookable && (
            <Notice tone="warn" className="mt-[14px]">
              <p>
                <span className="font-semibold text-ink">{forFollowUp.consultantName} cannot be booked.</span> {unbookableWhy}{" "}
                {chosen
                  ? `This follow-up will be booked with ${chosen.name} instead. Choose a slot below.`
                  : "No other consultant has been chosen in their place. Choose the consultant for this follow-up below, then a slot."}
              </p>
            </Notice>
          )}
        </Panel>
      )}

      {!selectedPatient ? (
        <PatientPicker
          step={1}
          path="/appointments/new"
          carry={pickerCarry}
          q={q}
          note={`for ${chosen ? `${chosen.name}, ` : ""}${fmtDate(day)}${wanted ? ` at ${slotLabel(wanted)}` : ""}`}
          canRegister={canRegister}
        />
      ) : (
        <form action={bookAppointment}>
          <input type="hidden" name="date" value={iso} />
          {chosen && <input type="hidden" name="consultantId" value={chosen.id} />}
          {/* The specialty the appointment is filed under: asked below when the consultant has several. */}
          {chosen && chosenSpecialties.length <= 1 && <input type="hidden" name="department" value={chosen.department} />}
          {forFollowUp && <input type="hidden" name="followUpId" value={forFollowUp.id} />}

          <PatientPicker
            step={1}
            path="/appointments/new"
            carry={pickerCarry}
            q={q}
            selected={selectedPatient}
            canRegister={canRegister}
          />

          {/* ── Consultant: the specialty, then who in it ─────────────────── */}
          <Panel
            className="mb-[20px]"
            title="Consultant"
            actions={
              <span className="text-label text-ink-3 tnum">
                {chosen
                  ? `${bookedCount} of ${SLOT_TIMES.length} slots booked with ${chosen.name} on ${fmtDate(day)}`
                  : "No consultant chosen"}
              </span>
            }
          >
            <ChoiceChips
              className="mb-[14px]"
              items={departments.map((d) => ({
                href: withParams("/appointments/new", {
                  ...carry,
                  consultantId: undefined,
                  department: d,
                  q,
                }),
                label: d,
                current: d === dept,
              }))}
            />
            {!dept && (
              <p className="text-label text-ink-3">Choose a specialty to see its consultants.</p>
            )}
            <ul className="grid grid-cols-1 gap-[8px] min-[480px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {inDept.map((c) => {
                const active = c.id === chosen?.id;
                return (
                  <li key={c.id} className="min-w-0">
                    <Link
                      href={withParams("/appointments/new", {
                        ...carry,
                        consultantId: c.id,
                        slot: undefined,
                        q,
                      })}
                      aria-current={active ? "true" : undefined}
                      className={cn(
                        "flex min-w-0 items-center gap-[10px] rounded-control border px-[12px] py-[9px] motion-safe:transition-colors",
                        active
                          ? "border-accent bg-accent-soft shadow-[inset_0_0_0_1px_var(--color-accent)]"
                          : "border-line-2 bg-surface shadow-card hover:border-control-border hover:bg-surface-3"
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block truncate text-body font-semibold",
                            active ? "text-accent" : "text-ink"
                          )}
                        >
                          {c.name}
                        </span>
                        <span className="block truncate text-caption text-ink-3">{c.qualification}</span>
                      </span>
                      {/* The chosen consultant: a tick as well as the accent ground. */}
                      {active && (
                        <CheckCircle2 size={16} strokeWidth={2} aria-hidden className="shrink-0 text-accent" />
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
            {/* A consultant who practises several specialties (0020): which one this
                visit is for. Starts on the specialty they were chosen under (their
                primary when reached by name), and the visit's note template follows it. */}
            {chosen && chosenSpecialties.length > 1 && (
              <FieldGrid className="mt-[14px]">
                <Field
                  label="Specialty for This Visit"
                  required
                  span={6}
                  hint={`${chosen.name} sees patients in ${chosenSpecialties.length} specialties. The visit's note template follows the one chosen.`}
                >
                  <Select name="department" defaultValue={chosen.department} required>
                    {chosenSpecialties.map((d, i) => (
                      <option key={d} value={d}>
                        {i === 0 ? `${d} (primary)` : d}
                      </option>
                    ))}
                  </Select>
                </Field>
              </FieldGrid>
            )}
          </Panel>

          {/* ── Day and slot ──────────────────────────────────────────────── */}
          <Panel
            className="mb-[20px]"
            title="Day & Slot"
            actions={<DayNav day={day} today={today} carry={carry} q={q} />}
          >
            {!chosen ? (
              <p className="text-label text-ink-3">
                Choose a consultant above to see their free slots on {fmtDate(day)}.
              </p>
            ) : (
              <>
                {SESSIONS.map((session) => (
                  <div key={session.name} className="mb-[18px] last:mb-0">
                    <p className="microlabel mb-[8px]">
                      {session.name} · {slotLabel(session.slots[0])} –{" "}
                      {slotLabel(session.slots[session.slots.length - 1])}
                    </p>
                    <div className="grid grid-cols-3 gap-[6px] min-[420px]:grid-cols-4 sm:grid-cols-6 lg:grid-cols-8">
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
                                  : "cursor-pointer border-line-2 bg-surface text-ink shadow-card hover:border-accent-border hover:bg-accent-soft",
                                "peer-checked:border-accent peer-checked:bg-accent-soft peer-checked:text-accent peer-checked:shadow-[inset_0_0_0_1px_var(--color-accent)]",
                                "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                              )}
                            >
                              <span className="tnum text-body-sm leading-[16px] font-semibold">{slotLabel(slot)}</span>
                              <span
                                className={cn(
                                  "w-full truncate text-center text-micro leading-[14px]",
                                  holder ? "text-ink-2" : "text-ink-3"
                                )}
                              >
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
                  <p className="mt-[14px] flex items-start gap-[6px] text-label text-warn">
                    <AlertTriangle size={14} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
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

          {/* ── Reason for the visit ──────────────────────────────────────── */}
          <Panel className="mb-[20px]" title="Reason for Visit">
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

          <FormFooter
            action={
              <SubmitButton size="lg" disabled={!chosen || free.length === 0 || fuClosed}>
                <CalendarPlus size={15} strokeWidth={2} />
                Book Slot
              </SubmitButton>
            }
          >
            {chosen ? (
              <p>
                The slot is held for{" "}
                <span className="font-semibold text-ink">{selectedPatient.name}</span> with{" "}
                <span className="font-semibold text-ink">{chosen.name}</span>. The OPD encounter is
                opened when they report to the desk, not now.
              </p>
            ) : (
              <p>
                Choose a consultant and a slot for{" "}
                <span className="font-semibold text-ink">{selectedPatient.name}</span> before booking.
              </p>
            )}
          </FormFooter>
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
              Back to Appointments
            </Link>
          }
        />
      </Panel>
    </>
  );
}

/** One step of the previous / next pair: a square, quiet control (the Appointments header's DayNav). */
const STEP =
  "inline-flex h-[32px] w-[34px] items-center justify-center text-ink-2 hover:bg-surface-3 hover:text-ink active:bg-surface-2 motion-safe:transition-colors pointer-coarse:h-[38px] pointer-coarse:w-[40px]";

/**
 * Day stepper for the slot picker: previous day, the day shown, next day, in
 * one bordered control. Links only, so it can live inside the form.
 */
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

  return (
    <span className="inline-flex max-w-full items-stretch rounded-control border border-control-border bg-surface shadow-card">
      <Link href={step(-1)} aria-label="Previous day" title="Previous day" className={cn(STEP, "rounded-l-[7px]")}>
        <ChevronLeft size={16} strokeWidth={2} aria-hidden />
      </Link>
      <span className="flex min-w-[128px] items-center justify-center gap-[6px] border-x border-line px-[10px] text-label font-medium text-ink tnum">
        <CalendarDays size={14} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
        {fmtDate(day)}
        {isSameDay(day, today) && (
          <span className="inline-flex items-center rounded-chip border border-accent-border bg-accent-soft px-[6px] text-micro font-semibold text-accent">
            today
          </span>
        )}
      </span>
      <Link href={step(1)} aria-label="Next day" title="Next day" className={cn(STEP, "rounded-r-[7px]")}>
        <ChevronRight size={16} strokeWidth={2} aria-hidden />
      </Link>
    </span>
  );
}
