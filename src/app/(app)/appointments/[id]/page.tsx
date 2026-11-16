import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CalendarClock,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  LogIn,
  Stethoscope,
  UserX,
  XCircle,
} from "lucide-react";
import { asc, eq } from "drizzle-orm";
import {
  appointment,
  consultant,
  db,
  encounter,
  encounterPayer,
  patient,
  payer, first } from "@/lib/db";
import {
  cancelAppointment,
  confirmAppointment,
  markArrived,
  markNoShow,
  markSeen,
  rescheduleAppointment,
} from "@/app/actions/scheduling";
import { auditEntries } from "@/lib/audit";
import { getSpecialties } from "@/lib/specialties";
import { describeVisit, openVisitsToday } from "@/lib/open-visits";
import { AuditTrail } from "@/components/audit-trail";
import {
  CANCEL_REASONS,
  ENCOUNTER_STATUS,
  ENCOUNTER_STATUS_ORDER,
  RESCHEDULE_REASONS,
  SLOT_TIMES,
} from "@/lib/constants";
import { cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { InpatientNotice } from "@/components/inpatient-notice";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardLink } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { PageHeader, Panel } from "@/components/ui/panel";
import { FigureValue, StatCell } from "@/components/ui/stat";
import {
  ARRIVED,
  AWAITING,
  BOOKED,
  CANCELLED,
  NO_SHOW,
  SEEN,
  isSameDay,
  isoDate,
  slotKey,
  slotLabel,
  withParams,
  type AppointmentStatus,
} from "../_lib/scheduling";
import { AppointmentBadge } from "../_lib/scheduling-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { followUpBookHref, followUpFlags, followUpForAppointment } from "@/lib/follow-up";
import { isClosedVisit } from "@/lib/visit-closure";
import { recorderNames } from "@/lib/signers";
import { VisitClosedPanel } from "@/components/visit-closure";
import { FollowUpBadges } from "../../follow-ups/_lib/follow-up-ui";
import { DateDotUnits, DateTimeUnits, HeldName, TimeUnit } from "@/components/nowrap-units";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

/**
 * One booked slot and the moves it can still make: confirm it, the patient
 * reports to the desk, and the consultation happens. While it is still waiting
 * it can instead be cancelled (with a reason) or, once its time has passed,
 * marked a no-show. Forward-only: nothing is reversed or rescheduled here; a
 * cancelled or missed visit is rebooked as a new appointment.
 *
 * Arrival is the hinge of the whole module. It is what opens the OPD encounter
 * the queue, the consulting room and the billing counter all work from, so the
 * payer is asked here, once, and written with the encounter in one transaction.
 *
 * Layout: the page header (no page breadcrumb: the app header carries the one
 * breadcrumb; Back to day grid returns to the slot's day), the patient strip,
 * the booking's facts as one card, then a panel per thing that can still
 * happen, and the history last.
 */

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

export default async function AppointmentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  /** Back from an arrival held for confirmation: a visit with another consultant is open. */
  searchParams: Promise<{ confirmSecond?: string; payerId?: string }>;
}) {
  const user = await requirePageAccess();
  const { id } = await params;
  const sp = await searchParams;
  const appointmentId = parseId(id);
  if (!appointmentId) notFound();

  const row = await db
      .select({
        appointment,
        patient,
        consultant,
      })
      .from(appointment)
      .innerJoin(patient, eq(appointment.patientId, patient.id))
      .innerJoin(consultant, eq(appointment.consultantId, consultant.id))
      .where(eq(appointment.id, appointmentId)).then(first);
  if (!row) notFound();

  const appt = row.appointment;
  const iso = isoDate(appt.slotAt);

  const visit = appt.encounterId
    ? (await db
              .select({
                encounter,
                payerName: payer.name,
                payerType: payer.type,
                copayPercent: payer.copayPercent,
              })
              .from(encounter)
              .leftJoin(encounterPayer, eq(encounterPayer.encounterId, encounter.id))
              .leftJoin(payer, eq(encounterPayer.payerId, payer.id))
              .where(eq(encounter.id, appt.encounterId)).then(first))
    : undefined;

  const payers = await db.select().from(payer).orderBy(asc(payer.id));
  const doctors = await db.select().from(consultant).orderBy(asc(consultant.department), asc(consultant.name));
  // Rescheduling may move to any active consultant in an active specialty, or stay with this one
  // while they are active (an inactive consultant takes no new slot, 0020).
  const offered = new Set((await getSpecialties({ activeOnly: true })).map((s) => s.name));
  const history = await auditEntries({ entity: "appointment", entityId: appt.id });
  const status = appt.status as AppointmentStatus;
  const awaiting = AWAITING.includes(status);
  const slotPassed = appt.slotAt.getTime() < Date.now();
  // Booked for a follow-up: say which, and book it again from here if this
  // appointment was cancelled or missed, so the follow-up moves with it.
  const linkedFollowUp = await followUpForAppointment(appt.id);
  const followUpLapsed = !!linkedFollowUp && followUpFlags(linkedFollowUp).lapsed;
  const bookAgain =
    linkedFollowUp && followUpLapsed
      ? followUpBookHref(linkedFollowUp)
      : withParams("/appointments/new", {
          date: isoDate(new Date()),
          consultantId: row.consultant.id,
          patientId: row.patient.id,
          reason: appt.reason ?? undefined,
        });
  // No payer is chosen for the clerk (UI-B2-PREFILL, UI-14): the arrival's
  // "Billed to" opens on "Choose a payer…". Back from an arrival held for
  // confirmation, the payer chosen is kept.
  const arrivalPayer = payers.find((p) => String(p.id) === sp.payerId);

  // Doctors read appointments too; the desk work is the front desk's. Each
  // control is offered only to the roles its server action accepts.
  const role = user.role;
  const canArrive = canAct(role, "markArrived");
  const canConfirm = canAct(role, "confirmAppointment");
  const canNoShow = canAct(role, "markNoShow");
  const canCancel = canAct(role, "cancelAppointment");
  const canReschedule = canAct(role, "rescheduleAppointment");
  const canSeen = canAct(role, "markSeen");
  const canBook = canAct(role, "bookAppointment") && canAccess(role, "/appointments/new");
  const canBeforeVisit = canConfirm || canNoShow;

  // Same-day visits (owner decision, see @/lib/open-visits), read only while
  // the arrival form is on screen. With this consultant, arrival of today's
  // appointment joins the open visit, and an appointment for another day is not
  // marked arrived at all (markArrived refuses it); with another consultant, a
  // second visit needs confirming.
  const openToday = awaiting && canArrive ? await openVisitsToday(row.patient.id) : [];
  const sameOpen = openToday.find((v) => v.consultantId === appt.consultantId);
  const slotToday = isSameDay(appt.slotAt, new Date());
  const arrivalBlocked = !!sameOpen && !slotToday;
  const othersOpen = sp.confirmSecond === "1" && !sameOpen ? openToday.filter((v) => v.consultantId !== appt.consultantId) : [];
  // The OPD queue for the desk; a doctor's own queue is their equivalent.
  // The visit was closed without a consultation (Left Without Being Seen; an
  // Entered in Error visit cancels its appointment): the appointment stays
  // Arrived and is never marked seen.
  const visitClosed = !!visit && isClosedVisit(visit.encounter.status);
  const closedByName =
    visitClosed && visit.encounter.closedBy
      ? ((await recorderNames([visit.encounter.closedBy])).get(visit.encounter.closedBy) ?? null)
      : null;

  const queue = canAccess(role, "/opd")
    ? { href: "/opd", label: "OPD Queue", open: "Open OPD queue" }
    : canAccess(role, "/doctor")
      ? { href: "/doctor", label: "OPD Queue", open: "Open OPD queue" }
      : null;

  return (
    <>
      <PageHeader
        title="Appointment"
        subtitle={`${row.consultant.name} · ${appt.department} · ${fmtDate(appt.slotAt)} at ${fmtTime(appt.slotAt)}`}
        actions={
          <BackLink href={withParams("/appointments", { date: iso })}>Back to Day Grid</BackLink>
        }
      />

      <PatientHeader patient={row.patient} />

      {/* The booking at a glance: one card of facts with hairline separators,
          each value on the shared figure scale (FigureValue xs, a record-header
          reading), as on the follow-up record. Two rows of three until the
          card is wide enough for six cells with every value on one line
          (1400px, measured on the card); dates, times and a consultant's
          title and first name are no-wrap units, so a value that must wrap
          breaks between them ("24 Oct 2026," / "7:13 am"), never inside one.
          Test hook: the "Status" micro-label's parent holds the appointment's
          status pill. */}
      <section aria-label="Appointment summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line md:grid-cols-3 @min-[1400px]:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.5fr)_repeat(2,minmax(0,1fr))]">
            <StatCell label="Slot" icon={<CalendarClock />}>
              <FigureValue
                value={<DateDotUnits at={appt.slotAt} then={<TimeUnit at={appt.slotAt} />} />}
                size="xs"
                className="mt-[6px]"
              />
            </StatCell>
            <StatCell label="Consultant" icon={<Stethoscope />}>
              <FigureValue
                value={
                  <>
                    <HeldName name={row.consultant.name} />
                    {!row.consultant.active && " (inactive)"}
                  </>
                }
                size="xs"
                className="mt-[6px]"
              />
            </StatCell>
            <StatCell label="Department" icon={<Building2 />}>
              <FigureValue value={appt.department} size="xs" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Reason" icon={<ClipboardList />}>
              <FigureValue
                value={appt.reason ?? "Not recorded"}
                size="xs"
                tone={appt.reason ? "default" : "quiet"}
                className="mt-[6px]"
              />
            </StatCell>
            <StatCell label="Booked" icon={<CalendarPlus />}>
              <FigureValue value={<DateTimeUnits at={appt.createdAt} />} size="xs" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Status" icon={<BadgeCheck />}>
              <span className="mt-[8px] flex">
                <AppointmentBadge status={appt.status} />
              </span>
            </StatCell>
          </ul>
        </Card>
      </section>

      {linkedFollowUp && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-gutter py-[14px]"
          title="Follow-up"
          actions={
            canAccess(role, `/follow-ups/${linkedFollowUp.id}`) ? (
              <CardLink href={`/follow-ups/${linkedFollowUp.id}`}>Open follow-up</CardLink>
            ) : undefined
          }
        >
          <div className="flex flex-wrap items-center justify-between gap-x-[16px] gap-y-[8px]">
            <p className="text-body-sm leading-[19px] text-ink-2">
              Booked for the follow-up {linkedFollowUp.consultantName} recommended on{" "}
              {fmtDate(linkedFollowUp.createdAt)}, due{" "}
              <span className="font-semibold text-ink">{fmtDate(linkedFollowUp.dueOn)}</span>.
            </p>
            <span className="flex flex-wrap items-center gap-[8px]">
              <FollowUpBadges f={linkedFollowUp} />
            </span>
          </div>
        </Panel>
      )}

      {/* ── The visit this appointment opened ───────────────────────────────
          Shown the moment arrival is recorded: the encounter is the thing every
          other desk in the hospital now works from. */}
      {visit && (
        <Panel
          className="mb-[20px]"
          bodyClassName="p-0"
          title="OPD Encounter"
          actions={queue ? <CardLink href={queue.href}>{queue.open}</CardLink> : undefined}
        >
          <ul className="grid grid-cols-2 gap-px bg-line lg:grid-cols-4">
            <StatCell label="Encounter">
              <FigureValue value={`#${visit.encounter.id}`} size="xs" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Opened">
              <FigureValue value={<DateTimeUnits at={visit.encounter.startedAt} />} size="xs" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Billed to">
              <FigureValue
                value={
                  visit.payerName
                    ? `${visit.payerName}${
                        visit.payerType && visit.payerType !== "cash" ? ` · ${visit.copayPercent}% co-pay` : ""
                      }`
                    : "–"
                }
                size="xs"
                className="mt-[6px]"
              />
            </StatCell>
            <StatCell label="Stage">
              <span className="mt-[8px] flex">
                <StatusBadge status={visit.encounter.status} />
              </span>
            </StatCell>
          </ul>
        </Panel>
      )}

      {/* ── Forward actions ─────────────────────────────────────────────── */}
      {awaiting && !canArrive && !canBeforeVisit && !canCancel && !canReschedule && (
        <Panel className="mb-[20px]" bodyClassName="px-gutter py-[16px]" title="Front Desk">
          <p className="text-body-sm leading-[19px] text-ink-2">
            The front desk records arrival, confirms, cancels or reschedules this appointment.
            Once {row.patient.name} arrives, the visit joins today&rsquo;s OPD queue.
          </p>
        </Panel>
      )}

      {awaiting && canArrive && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-gutter py-[16px]"
          title="Arrival"
          note="patient reports to the desk"
          actions={
            <span className="text-label text-ink-3 tnum">
              Slot {slotLabel(slotKey(appt.slotAt))} · {fmtDate(appt.slotAt)}
            </span>
          }
        >
          {/* An inpatient right now: warned, not refused (owner roadmap P0-13). */}
          <InpatientNotice
            patientId={row.patient.id}
            patientName={row.patient.name}
            consequence="Marking this appointment arrived opens a separate OPD visit beside the inpatient stay. Check with the ward before recording the arrival."
          />
          {/* An existing booking is still honoured; the desk is told (0020). */}
          {!row.consultant.active && (
            <p className="mb-[12px] text-body-sm leading-[19px] text-ink-2">
              {row.consultant.name} is marked inactive in the Consultants master. This booking can still be
              marked arrived; check that the doctor is seeing patients, or reschedule it with another consultant.
            </p>
          )}
          {arrivalBlocked && sameOpen ? (
            // Another day's appointment while a visit with this consultant is
            // open today: not marked arrived here (markArrived refuses it), so
            // its follow-up is not closed by an unrelated visit.
            <p className="text-body-sm leading-[19px] text-ink-2">
              <span className="font-semibold text-ink">{row.patient.name}</span> already has an open visit with{" "}
              <span className="font-semibold text-ink">{row.consultant.name}</span> today ({describeVisit(sameOpen)}).
              This appointment is for {fmtDate(appt.slotAt)}, so it is not marked arrived or linked to that visit. If
              the patient came for this appointment, reschedule it to today first; otherwise it stays booked for its
              own day.
            </p>
          ) : (
            <form action={markArrived}>
              {/* Pressing Enter submits the form's first submit button. Keep that
                  the plain arrival (which asks again about another open visit),
                  never the confirmation in the warning below. */}
              <SubmitButton unstyled tabIndex={-1} aria-hidden="true" className="sr-only">
                Mark Arrived
              </SubmitButton>
              <input type="hidden" name="appointmentId" value={appt.id} />
              {othersOpen.length > 0 && (
                <Notice
                  tone="warn"
                  role="alert"
                  className="mb-[16px]"
                  title={<>{row.patient.name} already has an open visit today</>}
                  actions={
                    <>
                      {/* The visits this warning named: the confirmation holds only
                          while they are still the only ones open. */}
                      <input type="hidden" name="acknowledgedVisits" value={othersOpen.map((v) => v.id).join(",")} />
                      <SubmitButton name="confirmSecondVisit" value="1">
                        Mark Arrived as a Second Visit
                      </SubmitButton>
                    </>
                  }
                >
                  <ul className="mt-[2px]">
                    {othersOpen.map((v) => (
                      <li key={v.id}>{describeVisit(v)}</li>
                    ))}
                  </ul>
                  <p className="mt-[4px]">
                    Arrival has not been recorded yet. Mark arrived as a second visit with{" "}
                    {row.consultant.name} only if the patient is to be seen in both clinics today.
                  </p>
                </Notice>
              )}
              <FieldGrid>
                <Field
                  label="Billed to"
                  required
                  span={6}
                  hint={
                    sameOpen
                      ? "Not used when arrival joins the visit already open: that visit keeps its own payer."
                      : "Set once, here. Every charge on this visit splits against this payer. The billing counter never asks again."
                  }
                >
                  <Select name="payerId" required defaultValue={arrivalPayer ? String(arrivalPayer.id) : ""}>
                    <option value="" disabled>
                      Choose a payer…
                    </option>
                    {payers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ·{" "}
                        {p.type === "cash"
                          ? "patient pays in full"
                          : `${PAYER_TYPE_LABEL[p.type]}, ${p.copayPercent}% patient co-pay`}
                      </option>
                    ))}
                  </Select>
                </Field>
                <div className="col-span-12 flex items-end md:col-span-6 md:justify-end [&>*]:w-full md:[&>*]:w-auto">
                  <SubmitButton size="lg">
                    <LogIn size={15} strokeWidth={2} />
                    Mark Arrived
                  </SubmitButton>
                </div>
              </FieldGrid>
              {sameOpen ? (
                <p className="mt-[16px] border-t border-line pt-[12px] text-label text-ink-3">
                  <span className="font-semibold text-ink">{row.patient.name}</span> already has an open visit
                  with <span className="font-semibold text-ink">{row.consultant.name}</span> today (
                  {describeVisit(sameOpen)}). Marking arrival links this appointment to that visit; no second
                  visit is opened.
                </p>
              ) : (
                <p className="mt-[16px] border-t border-line pt-[12px] text-label text-ink-3">
                  Marking arrival opens the OPD encounter for{" "}
                  <span className="font-semibold text-ink">{row.patient.name}</span> under{" "}
                  <span className="font-semibold text-ink">{row.consultant.name}</span> at{" "}
                  <span className="font-semibold text-ink">
                    {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
                  </span>
                  , and puts them on today&rsquo;s queue.
                </p>
              )}
            </form>
          )}
        </Panel>
      )}

      {awaiting && (canBeforeVisit || canCancel) && (
        <Panel className="mb-[20px]" bodyClassName="px-gutter py-[16px]" title="Before the Visit">
          <div className="grid gap-[20px] lg:grid-cols-2">
            {canBeforeVisit && (
              <div>
                <h3 className="text-body font-semibold text-ink">Confirm or record a no-show</h3>
                <p className="mt-[4px] text-label text-ink-3">
                  {status === BOOKED
                    ? "Confirm once the patient has said they will come, usually after a reminder call."
                    : "The patient has confirmed this appointment."}{" "}
                  {slotPassed
                    ? "The slot time has passed, so it can be closed as a no-show."
                    : "A no-show can only be recorded after the slot time."}
                </p>
                <div className="mt-[12px] flex flex-wrap gap-[8px]">
                  {status === BOOKED && canConfirm && (
                    <form action={confirmAppointment}>
                      <input type="hidden" name="appointmentId" value={appt.id} />
                      <SubmitButton variant="outline">
                        <CheckCircle2 size={15} strokeWidth={2} />
                        Confirm Appointment
                      </SubmitButton>
                    </form>
                  )}
                  {slotPassed && canNoShow && (
                    <form action={markNoShow} className="flex flex-col items-start gap-[6px]">
                      <input type="hidden" name="appointmentId" value={appt.id} />
                      <SubmitButton variant="secondary" aria-describedby={`noshow-final-${appt.id}`}>
                        <UserX size={15} strokeWidth={2} />
                        Mark No-show
                      </SubmitButton>
                      <p id={`noshow-final-${appt.id}`} className="text-caption text-ink-3">
                        Final: the slot is released.
                      </p>
                    </form>
                  )}
                </div>
              </div>
            )}
            {canCancel && (
              <form
                action={cancelAppointment}
                className={
                  canBeforeVisit
                    ? "border-t border-line pt-[20px] lg:border-l lg:border-t-0 lg:pl-[20px] lg:pt-0"
                    : undefined
                }
              >
                <input type="hidden" name="appointmentId" value={appt.id} />
                <h3 className="text-body font-semibold text-ink">Cancel appointment</h3>
                <p className="mt-[4px] text-label text-ink-3">
                  The slot becomes free for another booking. The appointment and its reason stay on
                  record.
                </p>
                <div className="mt-[12px] flex flex-wrap items-end gap-[8px]">
                  <label className="min-w-[220px] flex-1">
                    <span className="mb-[6px] block text-label font-medium text-ink-2">Reason</span>
                    {/* Nothing chosen for the clerk (UI-14): the audited
                        reason is one they pick. */}
                    <Select name="cancelReason" required defaultValue="">
                      <option value="" disabled>
                        Choose a reason…
                      </option>
                      {CANCEL_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                  </label>
                  {/* An outline danger button (UI-14): final, but not the loudest control on the screen. */}
                  <SubmitButton variant="danger-outline" aria-describedby={`cancel-final-${appt.id}`}>
                    <XCircle size={15} strokeWidth={2} />
                    Cancel Appointment
                  </SubmitButton>
                </div>
                <p id={`cancel-final-${appt.id}`} className="mt-[8px] text-caption text-ink-3">
                  Final: the slot is released.
                </p>
              </form>
            )}
          </div>
        </Panel>
      )}

      {awaiting && canReschedule && (
        <Panel className="mb-[20px]" title="Reschedule">
          <form action={rescheduleAppointment}>
            <input type="hidden" name="appointmentId" value={appt.id} />
            <FieldGrid>
              <Field label="Date" required span={3}>
                <Input type="date" name="date" required defaultValue={isoDate(appt.slotAt)} min={isoDate(new Date())} className="tnum" />
              </Field>
              <Field label="Consultant" required span={4}>
                <Select name="consultantId" required defaultValue={String(appt.consultantId)}>
                  {doctors.filter((c) => c.active && (c.id === appt.consultantId || offered.has(c.department))).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.department}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Time" required span={2}>
                <Select name="slot" required defaultValue={slotKey(appt.slotAt)}>
                  {SLOT_TIMES.map((t) => (
                    <option key={t} value={t}>
                      {slotLabel(t)}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Reason" required span={3}>
                <Select name="reason" required defaultValue="">
                  <option value="" disabled>
                    Choose a reason…
                  </option>
                  {RESCHEDULE_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
            <div className="mt-[16px] flex flex-col gap-[12px] border-t border-line pt-[14px] sm:flex-row sm:items-center sm:justify-between">
              <p className="text-label text-ink-3">
                The new slot must be free. A confirmed appointment returns to Booked until the
                patient confirms the new time.
              </p>
              <SubmitButton variant="secondary" className="shrink-0">
                <CalendarClock size={15} strokeWidth={2} />
                Move Appointment
              </SubmitButton>
            </div>
          </form>
        </Panel>
      )}

      {(status === CANCELLED || status === NO_SHOW) && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-gutter py-[16px]"
          title={status === CANCELLED ? "Appointment Cancelled" : "Patient Did Not Attend"}
        >
          <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
            <p
              className={cn(
                "inline-flex items-start gap-[8px] text-body-sm leading-[19px] font-medium",
                status === CANCELLED ? "text-critical" : "text-warn"
              )}
            >
              {status === CANCELLED ? (
                <XCircle size={15} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
              ) : (
                <UserX size={15} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
              )}
              {status === CANCELLED
                ? `Cancelled${appt.statusAt ? ` on ${fmtDateTime(appt.statusAt)}` : ""}: ${appt.cancelReason ?? "no reason recorded"}.`
                : `${row.patient.name} did not report for the ${slotLabel(slotKey(appt.slotAt))} slot.`}
            </p>
            {canBook && (
              <Link href={bookAgain} className={cn(buttonVariants({ variant: "secondary", size: "md" }), "shrink-0")}>
                <CalendarPlus size={14} strokeWidth={2} />
                Book Again
              </Link>
            )}
          </div>
        </Panel>
      )}

      {visitClosed && visit && (
        <VisitClosedPanel className="mb-[20px]" c={{ ...visit.encounter, closedByName }} />
      )}

      {appt.status === ARRIVED && !visitClosed && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-gutter py-[16px]"
          title="Consultation"
          note="close the slot once seen"
        >
          <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
            <p className="text-label text-ink-3">
              {row.patient.name} is on today&rsquo;s OPD queue. Mark the slot seen once{" "}
              {row.consultant.name} has finished. The clinical record itself stays on the
              encounter.
            </p>
            <div className="flex shrink-0 flex-wrap items-center gap-[8px]">
              {queue && (
                <Link
                  href={queue.href}
                  className={buttonVariants({ variant: "secondary", size: "md" })}
                >
                  <ClipboardList size={14} strokeWidth={2} />
                  {queue.label}
                </Link>
              )}
              {canSeen && (
                <form action={markSeen}>
                  <input type="hidden" name="appointmentId" value={appt.id} />
                  <SubmitButton size="md">
                    <Stethoscope size={14} strokeWidth={2} />
                    Mark Seen
                  </SubmitButton>
                </form>
              )}
            </div>
          </div>
        </Panel>
      )}

      {appt.status === SEEN && (
        <Panel className="mb-[20px]" bodyClassName="px-gutter py-[16px]" title="Slot Closed">
          <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
            <p className="inline-flex items-start gap-[8px] text-body-sm leading-[19px] font-medium text-ok">
              <CheckCircle2 size={15} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
              <span>
                {row.patient.name} was seen by {row.consultant.name} in the{" "}
                {slotLabel(slotKey(appt.slotAt))} slot.
              </span>
            </p>
            <Link
              href={`/patients/${row.patient.id}`}
              className={cn(buttonVariants({ variant: "secondary", size: "md" }), "shrink-0")}
            >
              Patient Record
              <ArrowRight size={14} strokeWidth={2} />
            </Link>
          </div>
        </Panel>
      )}

      <Panel title="History" bodyClassName="p-0">
        <AuditTrail entries={history} showEntity={false} empty="This appointment has not been changed since it was booked." />
      </Panel>
    </>
  );
}
