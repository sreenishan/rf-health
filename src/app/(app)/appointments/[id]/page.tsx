import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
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
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { InpatientNotice } from "@/components/inpatient-notice";
import { StatusBadge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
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
import { AppointmentBadge, StepTitle } from "../_lib/scheduling-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { followUpBookHref, followUpFlags, followUpForAppointment } from "@/lib/follow-up";
import { isClosedVisit } from "@/lib/visit-closure";
import { recorderNames } from "@/lib/signers";
import { VisitClosedPanel } from "@/components/visit-closure";
import { FollowUpBadges } from "../../follow-ups/_lib/follow-up-ui";
import { parseId } from "@/lib/ids";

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
 */

/** Cancel Appointment as an outline danger button (UI-14): final, but not the loudest control on the screen. */
const DANGER_OUTLINE =
  "border-critical-border text-critical hover:border-critical hover:bg-critical-soft";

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
  // Rescheduling may move to any consultant in an active specialty, or stay with this one.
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
  const defaultPayer = payers.find((p) => p.type === "cash") ?? payers[0];
  // Back from an arrival held for confirmation, the payer chosen is kept.
  const arrivalPayer = payers.find((p) => String(p.id) === sp.payerId) ?? defaultPayer;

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
      ? { href: "/doctor", label: "My Queue", open: "Open my queue" }
      : null;

  return (
    <>
      <PageHeader
        title="Appointment"
        subtitle={`${row.consultant.name} · ${appt.department} · ${fmtDate(appt.slotAt)} at ${fmtTime(appt.slotAt)}`}
        breadcrumb={
          <>
            <Link href="/appointments" className="hover:text-accent hover:underline">
              Appointments
            </Link>
            <span className="mx-1.5">/</span>
            <Link
              href={withParams("/appointments", { date: iso })}
              className="hover:text-accent hover:underline"
            >
              {fmtDate(appt.slotAt)}
            </Link>
            <span className="mx-1.5">/</span>
            <span>{slotLabel(slotKey(appt.slotAt))}</span>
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

      <PatientHeader patient={row.patient} />

      <StatStrip className="py-2.5">
        <Stat label="Slot" value={`${fmtDate(appt.slotAt)} · ${fmtTime(appt.slotAt)}`} />
        <Stat label="Consultant" value={row.consultant.name} />
        <Stat label="Department" value={appt.department} />
        <Stat label="Reason" value={appt.reason ?? "Not recorded"} />
        <Stat label="Booked" value={fmtDateTime(appt.createdAt)} />
        <span className="ml-auto flex items-center gap-2">
          <span className="microlabel">Status</span>
          <AppointmentBadge status={appt.status} />
        </span>
      </StatStrip>

      {linkedFollowUp && (
        <Panel className="mb-4" bodyClassName="px-[20px] py-[14px]" title="Follow-up">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[13px] text-ink-2">
              Booked for the follow-up {linkedFollowUp.consultantName} recommended on{" "}
              {fmtDate(linkedFollowUp.createdAt)}, due{" "}
              <span className="font-semibold text-ink">{fmtDate(linkedFollowUp.dueOn)}</span>.
            </p>
            <span className="flex flex-wrap items-center gap-3">
              <FollowUpBadges f={linkedFollowUp} />
              {canAccess(role, `/follow-ups/${linkedFollowUp.id}`) && (
                <Link href={`/follow-ups/${linkedFollowUp.id}`} className="text-[12.5px] font-medium text-accent hover:underline">
                  Open follow-up
                </Link>
              )}
            </span>
          </div>
        </Panel>
      )}

      {/* ── The visit this appointment opened ───────────────────────────────
          Shown the moment arrival is recorded: the encounter is the thing every
          other desk in the hospital now works from. */}
      {visit && (
        <Panel
          className="mb-4"
          bodyClassName="px-[20px] py-[16px]"
          title="OPD Encounter"
          actions={
            queue ? (
              <Link href={queue.href} className="text-[11px] font-medium text-accent hover:underline">
                {queue.open}
              </Link>
            ) : undefined
          }
        >
          <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
            <Stat label="Encounter" value={`#${visit.encounter.id}`} />
            <Stat label="Opened" value={fmtDateTime(visit.encounter.startedAt)} />
            <Stat
              label="Billed to"
              value={
                visit.payerName
                  ? `${visit.payerName}${
                      visit.payerType && visit.payerType !== "cash"
                        ? ` · ${visit.copayPercent}% co-pay`
                        : ""
                    }`
                  : "–"
              }
            />
            <span className="flex items-center gap-2">
              <span className="microlabel">Stage</span>
              <StatusBadge status={visit.encounter.status} />
            </span>
          </div>
        </Panel>
      )}

      {/* ── Forward actions ─────────────────────────────────────────────── */}
      {awaiting && !canArrive && !canBeforeVisit && !canCancel && !canReschedule && (
        <Panel className="mb-[20px]" bodyClassName="px-[20px] py-[16px]" title="Front Desk">
          <p className="text-[12.5px] leading-[18px] text-ink-3">
            The front desk records arrival, confirms, cancels or reschedules this appointment.
            Once {row.patient.name} arrives, the visit joins today&rsquo;s OPD queue.
          </p>
        </Panel>
      )}

      {awaiting && canArrive && (
        <Panel
          className="mb-[20px]"
          bodyClassName="px-[20px] py-[16px]"
          title={<StepTitle n={1} label="Arrival" note="· patient reports to the desk" />}
          actions={
            <span className="text-[11px] text-ink-3">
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
          {arrivalBlocked && sameOpen ? (
            // Another day's appointment while a visit with this consultant is
            // open today: not marked arrived here (markArrived refuses it), so
            // its follow-up is not closed by an unrelated visit.
            <p className="text-[12.5px] leading-[18px] text-ink-2">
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
                <div
                  role="alert"
                  className="mb-[16px] flex flex-col gap-[12px] rounded-[12px] border border-warn-border bg-warn-soft px-[16px] py-[14px] sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-[10px]">
                    <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-warn" />
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-ink">
                        {row.patient.name} already has an open visit today
                      </p>
                      <ul className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
                        {othersOpen.map((v) => (
                          <li key={v.id}>{describeVisit(v)}</li>
                        ))}
                      </ul>
                      <p className="mt-[4px] text-[13px] leading-[19px] text-ink-2">
                        Arrival has not been recorded yet. Mark arrived as a second visit with{" "}
                        {row.consultant.name} only if the patient is to be seen in both clinics today.
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-[8px]">
                    {/* The visits this warning named: the confirmation holds only
                        while they are still the only ones open. */}
                    <input type="hidden" name="acknowledgedVisits" value={othersOpen.map((v) => v.id).join(",")} />
                    <SubmitButton name="confirmSecondVisit" value="1">
                      Mark arrived as a second visit
                    </SubmitButton>
                  </div>
                </div>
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
                  <Select name="payerId" required defaultValue={String(arrivalPayer.id)}>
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
                <div className="col-span-12 md:col-span-6 flex items-end justify-end">
                  <SubmitButton size="lg">
                    <LogIn size={15} strokeWidth={2} />
                    Mark Arrived
                  </SubmitButton>
                </div>
              </FieldGrid>
              {sameOpen ? (
                <p className="mt-3 border-t border-line pt-2.5 text-[11.5px] text-ink-3">
                  <span className="font-semibold text-ink">{row.patient.name}</span> already has an open visit
                  with <span className="font-semibold text-ink">{row.consultant.name}</span> today (
                  {describeVisit(sameOpen)}). Marking arrival links this appointment to that visit; no second
                  visit is opened.
                </p>
              ) : (
                <p className="mt-3 border-t border-line pt-2.5 text-[11.5px] text-ink-3">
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
        <Panel bodyClassName="px-[20px] py-[16px]" title="Before the Visit">
          <div className="grid gap-[20px] lg:grid-cols-2">
            {canBeforeVisit && (
              <div>
                <h3 className="text-[13.5px] font-semibold text-ink">Confirm or record a no-show</h3>
                <p className="mt-[4px] text-[12.5px] leading-[18px] text-ink-3">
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
                      <p id={`noshow-final-${appt.id}`} className="text-[12px] text-ink-3">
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
                <h3 className="text-[13.5px] font-semibold text-ink">Cancel appointment</h3>
                <p className="mt-[4px] text-[12.5px] leading-[18px] text-ink-3">
                  The slot becomes free for another booking. The appointment and its reason stay on
                  record.
                </p>
                <div className="mt-[12px] flex flex-wrap items-end gap-[8px]">
                  <label className="min-w-[220px] flex-1">
                    <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Reason</span>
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
                  <SubmitButton
                    variant="secondary"
                    className={DANGER_OUTLINE}
                    aria-describedby={`cancel-final-${appt.id}`}
                  >
                    <XCircle size={15} strokeWidth={2} />
                    Cancel Appointment
                  </SubmitButton>
                </div>
                <p id={`cancel-final-${appt.id}`} className="mt-[8px] text-[12px] text-ink-3">
                  Final: the slot is released.
                </p>
              </form>
            )}
          </div>
        </Panel>
      )}

      {awaiting && canReschedule && (
        <Panel
          className="mt-[20px]"
          title={
            <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
              <CalendarClock size={16} strokeWidth={1.75} className="text-ink-3" />
              Reschedule
            </span>
          }
        >
          <form action={rescheduleAppointment}>
            <input type="hidden" name="appointmentId" value={appt.id} />
            <FieldGrid>
              <Field label="Date" required span={3}>
                <Input type="date" name="date" required defaultValue={isoDate(appt.slotAt)} min={isoDate(new Date())} className="tnum" />
              </Field>
              <Field label="Consultant" required span={4}>
                <Select name="consultantId" required defaultValue={String(appt.consultantId)}>
                  {doctors.filter((c) => c.id === appt.consultantId || offered.has(c.department)).map((c) => (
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
            <div className="mt-[16px] flex flex-wrap items-center justify-between gap-[12px] border-t border-line pt-[14px]">
              <p className="text-[12.5px] text-ink-3">
                The new slot must be free. A confirmed appointment returns to Booked until the
                patient confirms the new time.
              </p>
              <SubmitButton variant="secondary">
                <CalendarClock size={15} strokeWidth={2} />
                Move Appointment
              </SubmitButton>
            </div>
          </form>
        </Panel>
      )}

      {(status === CANCELLED || status === NO_SHOW) && (
        <Panel
          bodyClassName="px-[20px] py-[16px]"
          title={status === CANCELLED ? "Appointment Cancelled" : "Patient Did Not Attend"}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p
              className={
                status === CANCELLED
                  ? "inline-flex items-center gap-[8px] text-[13px] font-medium text-critical"
                  : "inline-flex items-center gap-[8px] text-[13px] font-medium text-warn"
              }
            >
              {status === CANCELLED ? (
                <XCircle size={15} strokeWidth={2} />
              ) : (
                <UserX size={15} strokeWidth={2} />
              )}
              {status === CANCELLED
                ? `Cancelled${appt.statusAt ? ` on ${fmtDateTime(appt.statusAt)}` : ""}: ${appt.cancelReason ?? "no reason recorded"}.`
                : `${row.patient.name} did not report for the ${slotLabel(slotKey(appt.slotAt))} slot.`}
            </p>
            {canBook && (
              <Link href={bookAgain} className={buttonVariants({ variant: "secondary", size: "md" })}>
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
          bodyClassName="px-[20px] py-[16px]"
          title={<StepTitle n={2} label="Consultation" note="· close the slot once seen" />}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11.5px] text-ink-3">
              {row.patient.name} is on today&rsquo;s OPD queue. Mark the slot seen once{" "}
              {row.consultant.name} has finished. The clinical record itself stays on the
              encounter.
            </p>
            <div className="flex items-center gap-2">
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
        <Panel bodyClassName="px-[20px] py-[16px]" title="Slot Closed">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-ok">
              <CheckCircle2 size={14} strokeWidth={2.5} />
              {row.patient.name} was seen by {row.consultant.name} in the{" "}
              {slotLabel(slotKey(appt.slotAt))} slot.
            </p>
            <Link
              href={`/patients/${row.patient.id}`}
              className={buttonVariants({ variant: "secondary", size: "md" })}
            >
              Patient record
              <ArrowRight size={14} strokeWidth={2} />
            </Link>
          </div>
        </Panel>
      )}

      <Panel className="mt-[20px]" title="History" bodyClassName="p-0">
        <AuditTrail entries={history} showEntity={false} empty="This appointment has not been changed since it was booked." />
      </Panel>
    </>
  );
}
