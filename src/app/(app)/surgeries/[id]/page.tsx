import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ClipboardPlus,
  RotateCcw,
  Send,
  XCircle,
} from "lucide-react";
import {
  cancelSurgery,
  completeSurgery,
  recordSurgeryDecision,
  rescheduleSurgery,
  resumeSurgeryReview,
  scheduleSurgery,
  sendSurgeryForReview,
} from "@/app/actions/surgery";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import {
  CANCELLABLE,
  CANCELLED,
  COMPLETED,
  DECISION_NOTES_MAX,
  DEFERRED,
  FIT,
  INVESTIGATIONS,
  INVESTIGATIONS_MAX,
  MAX_AHEAD_DAYS,
  MAX_BACKDATE_DAYS,
  MAX_DURATION_MINUTES,
  MAX_LINKED_ORDERS,
  MIN_DURATION_MINUTES,
  NOT_FIT,
  REASON_MAX,
  SCHEDULED,
  SURGERY_DECISION,
  SURGERY_TONE,
  TENTATIVE,
  THEATRES,
  UNDER_REVIEW,
  canRecordSurgeryDecision,
  dateValue,
  datetimeLocalValue,
  decisionLabel,
  durationLabel,
  isFinal,
  isSurgeryDecision,
  isTheatre,
  parseDateValue,
  parseDatetimeLocal,
  parseDuration,
  parsePositiveId,
  surgeryStatusLabel,
  timeWindowLabel,
  type InvestigationLink,
  type SurgeryStatus,
} from "@/lib/surgery";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { AuditTrail } from "@/components/audit-trail";
import { PatientHeader } from "@/components/patient-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import {
  getSurgery,
  linkedEncounter,
  patientOrders,
  plannableSurgeons,
  specialtyPerformsSurgeryNow,
  surgeryEvents,
  surgeryRow,
  type PatientOrder,
} from "../_lib/queries";
import { readSurgeryReason } from "../_lib/draft";
import { LinkedOrders, SurgeryBadge } from "../_lib/ui";

export const dynamic = "force-dynamic";

/**
 * One surgery case and the moves it can still make, offered only for its
 * current status and only to the roles that may make them:
 *
 *   Tentative       send for review, or cancel
 *   Under review    record the decision (a user whose role is doctor; the
 *                   administrator is not offered the form), or cancel
 *   Deferred /      resume the review, or cancel
 *   Investigations
 *   Fit             schedule (while the surgeon's specialty performs surgery),
 *                   or cancel
 *   Scheduled       record completed once started, reschedule with a reason,
 *                   or cancel
 *   Not fit, Completed, Cancelled are final.
 *
 * Below: the decision (who, when, notes), every status move with who made it,
 * and the field-level record of each reschedule from the audit trail.
 */

const DAY_MS = 86_400_000;

/**
 * The decision options, in the order a clinician reads them. Each radio carries
 * a marker class the conditional sections read through `group-has-*` (as on the
 * admit form); the markers avoid "_", which Tailwind reads as a space.
 */
const DECISION_OPTIONS = [
  { value: "fit", marker: "decision-opt-fit", hint: "Ready to be scheduled into a theatre." },
  { value: "not_fit", marker: "decision-opt-notfit", hint: "Closes this case. A new case can be planned later." },
  { value: "deferred", marker: "decision-opt-deferred", hint: "Review again on a set day. Needs the date." },
  { value: "investigations", marker: "decision-opt-investigations", hint: "Decide once more results are in. Needs the list." },
] as const;

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-[10px]">
      <div className="microlabel">{label}</div>
      <div className="mt-[4px] text-[13px] leading-snug text-ink">{children}</div>
    </div>
  );
}

function PanelTitle({ icon: Icon, children }: { icon: typeof CalendarCheck; children: React.ReactNode }) {
  return (
    <h2 className="flex items-center gap-[8px] text-[14px] font-semibold tracking-[-0.012em] text-ink">
      <Icon size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
      {children}
    </h2>
  );
}

/** The orders a decision linked, read against the patient's current orders. */
function ordersFor(links: InvestigationLink[] | undefined, byKey: Map<string, PatientOrder>): PatientOrder[] {
  return (links ?? []).map((l) => byKey.get(`${l.kind}-${l.orderId}`)).filter((o): o is PatientOrder => !!o);
}

export default async function SurgeryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ clash?: string; form?: string; at?: string; theatre?: string; minutes?: string }>;
}) {
  const user = await requirePageAccess();
  const { id } = await params;
  const surgeryId = parsePositiveId(id);
  if (!surgeryId) notFound();
  const sp = await searchParams;

  const row = await getSurgery(surgeryId);
  if (!row) notFound();
  const s = row.surgery;
  const status = s.status as SurgeryStatus;
  const role = user.role;

  // Who may do what, here and now. The decision is a doctor's alone: not canAct,
  // which lets the administrator through.
  const canSend = status === TENTATIVE && canAct(role, "sendSurgeryForReview");
  const canDecide = status === UNDER_REVIEW && canAct(role, "recordSurgeryDecision") && canRecordSurgeryDecision(role);
  const canResume = (status === DEFERRED || status === INVESTIGATIONS) && canAct(role, "resumeSurgeryReview");
  const mayComplete = status === SCHEDULED && canAct(role, "completeSurgery");
  const mayCancel = CANCELLABLE.includes(status) && canAct(role, "cancelSurgery");
  const maySchedule = status === FIT && canAct(role, "scheduleSurgery");
  const mayReschedule = status === SCHEDULED && canAct(role, "rescheduleSurgery");

  const [events, history, visit, capableNow, plannable] = await Promise.all([
    surgeryEvents(s.id),
    auditEntries({ entity: "surgery", entityId: s.id }),
    linkedEncounter(s.encounterId),
    // Scheduling reserves a theatre, so it needs the surgeon's specialty to
    // perform surgery now; completing and cancelling never do.
    maySchedule || mayReschedule ? specialtyPerformsSurgeryNow(row.surgeon.department) : Promise.resolve(true),
    status === CANCELLED && canAct(role, "planSurgery") && canAccess(role, "/surgeries/new")
      ? plannableSurgeons()
      : Promise.resolve([]),
  ]);
  // The patient's orders: offered on the decision form, and read back for any
  // decision that linked some (with where each order stands now).
  const needOrders = canDecide || s.investigationOrders.length > 0 || events.some((e) => (e.detail?.orders?.length ?? 0) > 0);
  const orders: PatientOrder[] = needOrders ? await patientOrders(row.patient.id) : [];
  const orderByKey = new Map(orders.map((o) => [`${o.kind}-${o.orderId}`, o]));
  const canSchedule = maySchedule && capableNow;
  const canReschedule = mayReschedule && capableNow;
  const canPlanAgain = plannable.length > 0;
  const canOpenList = canAccess(role, "/surgeries");

  // Back from a refused scheduling: the clashing case, and the slot as typed.
  const form = sp.form === "schedule" || sp.form === "reschedule" ? sp.form : undefined;
  const formLive = (form === "schedule" && canSchedule) || (form === "reschedule" && canReschedule);
  const clashId = formLive ? parsePositiveId(sp.clash) : null;
  const clash = clashId ? await surgeryRow(clashId) : undefined;
  const typedAt = formLive ? parseDatetimeLocal(sp.at) : null;
  const typedTheatre = formLive && sp.theatre && isTheatre(sp.theatre) ? sp.theatre : undefined;
  const typedMinutes = formLive ? parseDuration(sp.minutes) : null;
  const typedReason = clash && form === "reschedule" ? await readSurgeryReason() : "";
  const theatreClash = !!clash && !!typedTheatre && clash.theatre === typedTheatre;
  const surgeonClash = !!clash && clash.surgeonId === s.surgeonId;
  // The patient's own other case: one patient is in one theatre at a time (GAP-033).
  const patientClash = !!clash && clash.patientId === s.patientId;

  const now = new Date();
  const minStart = datetimeLocalValue(new Date(now.getTime() - MAX_BACKDATE_DAYS * DAY_MS));
  const maxStart = datetimeLocalValue(new Date(now.getTime() + MAX_AHEAD_DAYS * DAY_MS));
  const minDay = dateValue(now);
  const maxDay = dateValue(new Date(now.getFullYear(), now.getMonth(), now.getDate() + MAX_AHEAD_DAYS));
  const started = !!s.scheduledAt && s.scheduledAt.getTime() <= now.getTime();
  const lastMoveTo = (to: string) => [...events].reverse().find((e) => e.toStatus === to && e.fromStatus !== e.toStatus);
  const closedBy = lastMoveTo(status);
  const resumed = status === UNDER_REVIEW && s.decision ? lastMoveTo(UNDER_REVIEW) : undefined;
  const linked = ordersFor(s.investigationOrders, orderByKey);

  const final = isFinal(status);
  const anyAction = canSend || canDecide || canResume || maySchedule || mayComplete || mayReschedule || mayCancel;

  const slotFields = (defaults: { at?: Date | null; theatre?: string | null; minutes?: number | null }) => (
    <>
      <Field label="Start" required span={4} hint="Date and time the surgery begins.">
        <Input
          type="datetime-local"
          name="scheduledAt"
          required
          min={minStart}
          max={maxStart}
          defaultValue={defaults.at ? datetimeLocalValue(defaults.at) : ""}
          className="tnum"
        />
      </Field>
      <Field label="Theatre" required span={4}>
        <Select name="theatre" required defaultValue={defaults.theatre ?? ""}>
          <option value="" disabled>
            Choose a theatre
          </option>
          {THEATRES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Duration (minutes)" required span={4} hint={`Expected time in theatre, ${MIN_DURATION_MINUTES} to ${MAX_DURATION_MINUTES}.`}>
        <Input
          type="number"
          name="durationMinutes"
          required
          min={MIN_DURATION_MINUTES}
          max={MAX_DURATION_MINUTES}
          inputMode="numeric"
          defaultValue={defaults.minutes ?? ""}
          className="tnum"
        />
      </Field>
    </>
  );

  const notCapableNote = (what: string) => (
    <Panel title={<PanelTitle icon={AlertTriangle}>{what}</PanelTitle>} bodyClassName="px-[20px] py-[16px]">
      <p className="text-[13px] leading-[20px] text-ink-2">
        {row.surgeon.department} is not currently set up to perform surgery, so this case cannot be{" "}
        {what === "Schedule" ? "scheduled" : "moved to a new slot"} now. It can still be{" "}
        {status === SCHEDULED ? "recorded as completed or cancelled" : "cancelled"}. An administrator can turn surgery on
        for the specialty in Masters, Specialties.
      </p>
    </Panel>
  );

  return (
    <>
      <PageHeader
        title={s.procedureName}
        subtitle={`Surgery #${s.id} · ${row.surgeon.name} · ${s.specialty}`}
        breadcrumb={
          <>
            {canOpenList ? (
              <Link href="/surgeries" className="hover:text-accent hover:underline">
                Surgeries
              </Link>
            ) : (
              <span>Surgeries</span>
            )}
            <span className="mx-1.5">/</span>
            <span>Surgery #{s.id}</span>
          </>
        }
        actions={
          canOpenList ? (
            <Link href="/surgeries" className={buttonVariants({ variant: "secondary", size: "md" })}>
              Back to surgery list
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={row.patient} />

      <StatStrip>
        <span className="flex items-center gap-2">
          <span className="microlabel">Status</span>
          <SurgeryBadge status={status} />
        </span>
        <Stat label="Specialty" value={s.specialty} />
        <Stat label="Surgeon" value={row.surgeon.name} />
        {s.scheduledAt ? (
          <Stat label="Start" value={timeWindowLabel(s.scheduledAt, s.durationMinutes)} />
        ) : (
          <Stat label="Tentative date" value={s.tentativeDate ? fmtDate(s.tentativeDate) : "None"} />
        )}
        <Stat
          label={s.theatre ? "Theatre" : "Preferred theatre"}
          value={s.theatre ?? s.preferredTheatre ?? "None"}
        />
      </StatStrip>

      {clash && (
        <div
          role="alert"
          className="mb-[20px] flex items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[16px] py-[12px] text-[13px] text-critical"
        >
          <AlertTriangle size={16} strokeWidth={2.25} className="mt-[2px] shrink-0" />
          <div className="min-w-0">
            <p className="font-semibold">
              Not {form === "schedule" ? "scheduled" : "rescheduled"}.{" "}
              {theatreClash && surgeonClash
                ? `${clash.theatre} and ${clash.surgeonName} are already booked at that time.`
                : theatreClash
                  ? `${clash.theatre} is already booked at that time.`
                  : patientClash && !surgeonClash
                    ? "This patient is already scheduled for another surgery at that time."
                    : `${clash.surgeonName} is already operating at that time.`}
            </p>
            <p className="mt-[4px] text-ink">
              {canAccess(role, `/surgeries/${clash.id}`) ? (
                <Link href={`/surgeries/${clash.id}`} className="font-semibold text-accent hover:underline">
                  {clash.procedureName}
                </Link>
              ) : (
                <span className="font-semibold">{clash.procedureName}</span>
              )}{" "}
              for {clash.patientName} ({clash.uhid}) with {clash.surgeonName}, {clash.theatre},{" "}
              {timeWindowLabel(clash.scheduledAt, clash.durationMinutes)}.
            </p>
            <p className="mt-[4px] text-[12.5px] text-ink-2">
              Nothing has been changed. Choose another time
              {theatreClash && !surgeonClash && !patientClash ? " or theatre" : ""} below.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-12 gap-[20px]">
        <div className="col-span-12 space-y-[20px] xl:col-span-8">
          {/* ── Moves still open ─────────────────────────────────────────── */}
          {!final && !anyAction && (
            <Panel title="Surgery Team" bodyClassName="px-[20px] py-[16px]">
              <p className="text-[13px] leading-[20px] text-ink-3">
                Doctors review, schedule, complete or cancel surgery cases. This record is shown here for reference.
              </p>
            </Panel>
          )}

          {canSend && (
            <Panel title={<PanelTitle icon={Send}>Review</PanelTitle>} bodyClassName="px-[20px] py-[16px]">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13px] leading-[20px] text-ink-3">
                  This case is tentative. Send it for a doctor&rsquo;s review when the work-up is ready; the decision is
                  recorded on this page.
                </p>
                <form action={sendSurgeryForReview} className="shrink-0">
                  <input type="hidden" name="surgeryId" value={s.id} />
                  <SubmitButton>
                    <Send size={15} strokeWidth={2} />
                    Send for Review
                  </SubmitButton>
                </form>
              </div>
            </Panel>
          )}

          {/* A role with other moves here (the administrator) is told why the decision is not offered. */}
          {status === UNDER_REVIEW && !canDecide && anyAction && (
            <Panel title={<PanelTitle icon={ClipboardCheck}>Fitness Decision</PanelTitle>} bodyClassName="px-[20px] py-[16px]">
              <p className="text-[13px] leading-[20px] text-ink-3">
                This case is under review. Only a doctor records the fitness decision for surgery, signed in as
                themselves.
              </p>
            </Panel>
          )}

          {canDecide && (
            <Panel title={<PanelTitle icon={ClipboardCheck}>Record Decision</PanelTitle>}>
              <form action={recordSurgeryDecision} className="group">
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <fieldset>
                  <legend className="mb-[8px] block text-[12.5px] font-medium leading-[16px] text-ink-2">
                    Decision
                    <span className="ml-0.5 text-critical" aria-hidden>
                      *
                    </span>
                  </legend>
                  <div className="grid grid-cols-1 gap-[8px] md:grid-cols-2">
                    {DECISION_OPTIONS.map((o) => (
                      <label
                        key={o.value}
                        className="flex cursor-pointer items-start gap-[10px] rounded-[8px] border border-line bg-white p-[12px] has-[:checked]:border-accent has-[:checked]:bg-accent-soft"
                      >
                        <input
                          type="radio"
                          name="decision"
                          value={o.value}
                          required
                          className={`${o.marker} mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]`}
                        />
                        <span>
                          <span className="block text-[13.5px] font-medium text-ink">{SURGERY_DECISION[o.value]}</span>
                          <span className="mt-[2px] block text-[12px] leading-[16px] text-ink-3">{o.hint}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <FieldGrid className="mt-[16px]">
                  <Field label="Decision notes" required span={12} hint="Your reasoning, as it should read on the record.">
                    <Textarea name="decisionNotes" required maxLength={DECISION_NOTES_MAX} rows={3} />
                  </Field>
                </FieldGrid>

                {/* Shown unless another decision is chosen (CSS only; the server checks what each decision needs). */}
                <div className="mt-[16px] rounded-[8px] border border-line px-[14px] py-[12px] group-has-[.decision-opt-fit:checked]:hidden group-has-[.decision-opt-notfit:checked]:hidden group-has-[.decision-opt-investigations:checked]:hidden">
                  <p className="microlabel mb-[10px]">When deferring</p>
                  <FieldGrid>
                    <Field label="Review on" span={6} hint="Required when deferring: the day the case is to be reviewed again.">
                      <Input type="date" name="reviewOn" min={minDay} max={maxDay} className="tnum" />
                    </Field>
                  </FieldGrid>
                </div>

                <div className="mt-[16px] rounded-[8px] border border-line px-[14px] py-[12px] group-has-[.decision-opt-fit:checked]:hidden group-has-[.decision-opt-notfit:checked]:hidden group-has-[.decision-opt-deferred:checked]:hidden">
                  <p className="microlabel mb-[10px]">When asking for additional investigations</p>
                  <FieldGrid>
                    <Field
                      label="Investigations required"
                      span={12}
                      hint="Required when asking for investigations: what is needed before a decision, as you would write it."
                    >
                      <Textarea name="investigationsRequired" maxLength={INVESTIGATIONS_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  {orders.length > 0 && (
                    <fieldset className="mt-[14px]">
                      <legend className="mb-[6px] block text-[12.5px] font-medium leading-[16px] text-ink-2">
                        Link existing orders (optional)
                      </legend>
                      <p className="mb-[8px] text-[12px] leading-[16px] text-ink-3">
                        This patient&rsquo;s lab and radiology orders, newest first. Up to {MAX_LINKED_ORDERS}.
                      </p>
                      <ul className="max-h-[260px] divide-y divide-line overflow-y-auto rounded-[8px] border border-line">
                        {orders.slice(0, 40).map((o) => (
                          <li key={`${o.kind}-${o.orderId}`}>
                            <label className="flex cursor-pointer items-center gap-[10px] px-[12px] py-[8px] hover:bg-surface-3">
                              <input
                                type="checkbox"
                                name={o.kind === "lab" ? "labOrderIds" : "radiologyOrderIds"}
                                value={o.orderId}
                                className="h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                              />
                              <span className="min-w-0 flex-1">
                                <span className="block text-[13px] font-medium text-ink">{o.name}</span>
                                <span className="block text-[12px] text-ink-3">
                                  {o.kind === "lab" ? "Laboratory" : "Radiology"} · ordered {fmtDate(o.orderedAt)}
                                </span>
                              </span>
                              <Badge tone={o.tone} dot>
                                {o.stage}
                              </Badge>
                              {o.correction && <Badge tone={o.kind === "lab" ? "warn" : "done"}>{o.correction}</Badge>}
                            </label>
                          </li>
                        ))}
                      </ul>
                    </fieldset>
                  )}
                </div>

                <div className="mt-[16px] flex flex-col gap-[12px] border-t border-line pt-[14px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12.5px] text-ink-3">
                    Recorded as {user.name}, with today&rsquo;s date and time. A later decision does not erase this one: it
                    stays in the status history.
                  </p>
                  <SubmitButton>
                    <ClipboardCheck size={15} strokeWidth={2} />
                    Record Decision
                  </SubmitButton>
                </div>
              </form>
            </Panel>
          )}

          {canResume && (
            <Panel title={<PanelTitle icon={RotateCcw}>Resume Review</PanelTitle>} bodyClassName="px-[20px] py-[16px]">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13px] leading-[20px] text-ink-3">
                  {status === DEFERRED
                    ? `Deferred${s.reviewOn ? ` until ${fmtDate(s.reviewOn)}` : ""}. Resume the review when the case is to be decided again.`
                    : "Waiting on additional investigations. Resume the review when the results are available."}
                </p>
                <form action={resumeSurgeryReview} className="shrink-0">
                  <input type="hidden" name="surgeryId" value={s.id} />
                  <SubmitButton>
                    <RotateCcw size={15} strokeWidth={2} />
                    Resume Review
                  </SubmitButton>
                </form>
              </div>
            </Panel>
          )}

          {canSchedule && (
            <Panel title={<PanelTitle icon={CalendarCheck}>Schedule</PanelTitle>}>
              <form action={scheduleSurgery}>
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <FieldGrid>
                  {slotFields({
                    at: typedAt,
                    theatre: typedTheatre ?? (s.preferredTheatre && isTheatre(s.preferredTheatre) ? s.preferredTheatre : null),
                    minutes: typedMinutes,
                  })}
                </FieldGrid>
                <div className="mt-[16px] flex flex-col gap-[12px] border-t border-line pt-[14px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12.5px] text-ink-3">
                    {s.tentativeDate ? `Tentative date: ${fmtDate(s.tentativeDate)}. ` : ""}
                    Refused if the theatre, {row.surgeon.name} or the patient already has a scheduled surgery overlapping
                    that time.
                  </p>
                  <SubmitButton>
                    <CalendarCheck size={15} strokeWidth={2} />
                    Schedule Surgery
                  </SubmitButton>
                </div>
              </form>
            </Panel>
          )}
          {maySchedule && !capableNow && notCapableNote("Schedule")}

          {mayComplete && (
            <Panel title="Surgery Day" bodyClassName="px-[20px] py-[16px]">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                <p id="mark-completed-when" className="text-[13px] leading-[20px] text-ink-3">
                  {started
                    ? "The scheduled start has passed. Record the surgery as completed once it has taken place."
                    : `Scheduled to start on ${fmtDateTime(s.scheduledAt)}. Mark Completed becomes available once it has started; if this page is still open then, reload it.`}
                </p>
                {/* Disabled until the start (CD-6, go-ahead G-10). `started` is
                    read when the page is drawn, so a page left open across the
                    start keeps the button disabled until it is reloaded, as the
                    note says. The server refuses a completion before the start
                    whatever the button shows. */}
                <form action={completeSurgery} className="shrink-0">
                  <input type="hidden" name="surgeryId" value={s.id} />
                  <SubmitButton
                    variant={started ? "primary" : "secondary"}
                    disabled={!started}
                    aria-describedby="mark-completed-when"
                  >
                    <CheckCircle2 size={15} strokeWidth={2} />
                    Mark Completed
                  </SubmitButton>
                </form>
              </div>
            </Panel>
          )}

          {canReschedule && (
            <Panel title={<PanelTitle icon={CalendarClock}>Reschedule</PanelTitle>}>
              <form action={rescheduleSurgery}>
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <FieldGrid>
                  {slotFields({
                    at: typedAt ?? s.scheduledAt,
                    theatre: typedTheatre ?? s.theatre,
                    minutes: typedMinutes ?? s.durationMinutes,
                  })}
                  <Field label="Reason for rescheduling" required span={12}>
                    <Input name="reason" required maxLength={REASON_MAX} defaultValue={typedReason} autoComplete="off" />
                  </Field>
                </FieldGrid>
                <div className="mt-[16px] flex flex-col gap-[12px] border-t border-line pt-[14px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12.5px] text-ink-3">
                    The new slot must be free. The move and its reason are kept on this record and in the audit log.
                  </p>
                  <SubmitButton variant="secondary">
                    <CalendarClock size={15} strokeWidth={2} />
                    Reschedule Surgery
                  </SubmitButton>
                </div>
              </form>
            </Panel>
          )}
          {mayReschedule && !capableNow && notCapableNote("Reschedule")}

          {mayCancel && (
            <Panel title={<PanelTitle icon={XCircle}>Cancel</PanelTitle>}>
              <form action={cancelSurgery}>
                <input type="hidden" name="surgeryId" value={s.id} />
                <FieldGrid>
                  <Field
                    label="Reason for cancelling"
                    required
                    span={12}
                    hint={
                      status === SCHEDULED
                        ? "Cancelling frees the theatre and the surgeon at that time. It cannot be undone; plan the surgery again if it is still needed."
                        : "It cannot be undone; plan the surgery again if it is still needed."
                    }
                  >
                    <Textarea name="reason" required maxLength={REASON_MAX} rows={2} />
                  </Field>
                </FieldGrid>
                <div className="mt-[16px] flex justify-end border-t border-line pt-[14px]">
                  <SubmitButton variant="danger">
                    <XCircle size={15} strokeWidth={2} />
                    Cancel Surgery
                  </SubmitButton>
                </div>
              </form>
            </Panel>
          )}

          {status === COMPLETED && (
            <Panel title="Surgery Completed" bodyClassName="px-[20px] py-[16px]">
              <p className="inline-flex items-center gap-[8px] text-[13px] font-medium text-ok">
                <CheckCircle2 size={15} strokeWidth={2} />
                Recorded as completed{s.statusAt ? ` on ${fmtDateTime(s.statusAt)}` : ""}
                {closedBy?.userName ? ` by ${closedBy.userName}` : ""}.
              </p>
            </Panel>
          )}

          {status === NOT_FIT && (
            <Panel title="Case Closed" bodyClassName="px-[20px] py-[16px]">
              <p className="text-[13px] leading-[20px] text-ink-2">
                Found not fit for surgery. This case is closed; the decision is shown below. A new case can be planned if
                the plan changes.
              </p>
            </Panel>
          )}

          {status === CANCELLED && (
            <Panel title="Surgery Cancelled" bodyClassName="px-[20px] py-[16px]">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="inline-flex items-center gap-[8px] text-[13px] font-medium text-critical">
                    <XCircle size={15} strokeWidth={2} />
                    Cancelled{s.statusAt ? ` on ${fmtDateTime(s.statusAt)}` : ""}
                    {closedBy?.userName ? ` by ${closedBy.userName}` : ""}.
                  </p>
                  <p className="mt-[4px] text-[13px] text-ink-2">Reason: {s.statusReason ?? "not recorded"}</p>
                </div>
                {canPlanAgain && (
                  <Link
                    href={`/surgeries/new?patientId=${row.patient.id}`}
                    className={buttonVariants({ variant: "secondary", size: "md" })}
                  >
                    <ClipboardPlus size={14} strokeWidth={2} />
                    Plan Again
                  </Link>
                )}
              </div>
            </Panel>
          )}

          {/* ── The decision ─────────────────────────────────────────────── */}
          {s.decision && (
            <Panel
              title={status === UNDER_REVIEW || status === CANCELLED ? "Last Decision" : "Fitness Decision"}
              bodyClassName="px-[20px] py-[16px]"
            >
              <div className="flex flex-wrap items-center gap-[10px]">
                <Badge tone={isSurgeryDecision(s.decision) ? SURGERY_TONE[s.decision] : "neutral"} dot>
                  {decisionLabel(s.decision)}
                </Badge>
                <span className="text-[13px] text-ink-2">
                  Recorded by <span className="font-medium text-ink">{row.decisionByName ?? "Unknown user"}</span>
                  {s.decisionAt ? ` on ${fmtDateTime(s.decisionAt)}` : ""}
                </span>
              </div>
              {resumed && (
                <p className="mt-[8px] text-[12.5px] text-ink-3">
                  Review resumed on {fmtDateTime(resumed.at)}
                  {resumed.userName ? ` by ${resumed.userName}` : ""}. A new decision is awaited.
                </p>
              )}
              <div className="mt-[12px]">
                <div className="microlabel">Notes</div>
                <p className="mt-[4px] whitespace-pre-line text-[13px] leading-[20px] text-ink">{s.decisionNotes}</p>
              </div>
              {s.decision === DEFERRED && s.reviewOn && (
                <div className="mt-[12px]">
                  <div className="microlabel">Review on</div>
                  <p className="mt-[4px] text-[13px] text-ink tnum">{fmtDate(s.reviewOn)}</p>
                </div>
              )}
              {s.decision === INVESTIGATIONS && s.investigationsRequired && (
                <div className="mt-[12px]">
                  <div className="microlabel">Investigations required</div>
                  <p className="mt-[4px] whitespace-pre-line text-[13px] leading-[20px] text-ink">{s.investigationsRequired}</p>
                  {linked.length > 0 && (
                    <div className="mt-[10px]">
                      <div className="microlabel mb-[6px]">Linked orders</div>
                      <LinkedOrders orders={linked} canOpenReports />
                    </div>
                  )}
                </div>
              )}
            </Panel>
          )}

          {/* ── History ──────────────────────────────────────────────────── */}
          <Panel title="Status History" bodyClassName="p-0">
            <Table density="compact" className="min-w-[680px]">
              <THead>
                <tr>
                  <TH className="w-[170px]">When</TH>
                  <TH className="w-[230px]">Status</TH>
                  <TH className="w-[150px]">By</TH>
                  <TH>Reason or notes</TH>
                </tr>
              </THead>
              <TBody>
                {events.map((e) => {
                  const eventOrders = ordersFor(e.detail?.orders, orderByKey);
                  return (
                    <TR key={e.id}>
                      <TD className="whitespace-nowrap tnum text-ink-2">{fmtDateTime(e.at)}</TD>
                      <TD>
                        {e.fromStatus === e.toStatus ? (
                          <Badge tone="info">Rescheduled</Badge>
                        ) : (
                          <span className="inline-flex flex-wrap items-center gap-[6px]">
                            {e.fromStatus && (
                              <span className="text-[12px] text-ink-3">{surgeryStatusLabel(e.fromStatus)} to</span>
                            )}
                            <SurgeryBadge status={e.toStatus} />
                          </span>
                        )}
                      </TD>
                      <TD className="whitespace-nowrap text-ink-2">{e.userName ?? "Unknown user"}</TD>
                      <TD className="text-[13px] text-ink-2">
                        <span className="whitespace-pre-line">{e.reason ?? "–"}</span>
                        {e.detail?.reviewOn && (
                          <span className="block text-[12px] text-ink-3">Review on {fmtDate(parseDateValue(e.detail.reviewOn))}</span>
                        )}
                        {e.detail?.investigationsRequired && (
                          <span className="block whitespace-pre-line text-[12px] text-ink-3">
                            Investigations required: {e.detail.investigationsRequired}
                          </span>
                        )}
                        {eventOrders.length > 0 && (
                          <span className="block text-[12px] text-ink-3">
                            Linked: {eventOrders.map((o) => o.name).join(", ")}
                          </span>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </Panel>

          <Panel title="Reschedules" bodyClassName="p-0">
            <AuditTrail entries={history} showEntity={false} empty="This surgery has not been rescheduled." />
          </Panel>
        </div>

        {/* ── The record ─────────────────────────────────────────────────── */}
        <div className="col-span-12 xl:col-span-4">
          <Panel title="Details" bodyClassName="px-[20px] py-[4px]">
            <div className="divide-y divide-line">
              <DetailRow label="Procedure">{s.procedureName}</DetailRow>
              <DetailRow label="Surgeon">
                {row.surgeon.name}
                <span className="block text-[12px] text-ink-3">
                  {row.surgeon.qualification} · {row.surgeon.department}
                </span>
              </DetailRow>
              <DetailRow label="Specialty when planned">{s.specialty}</DetailRow>
              <DetailRow label="Planned anaesthesia">{s.anaesthesia ?? <span className="text-ink-3">Not decided</span>}</DetailRow>
              <DetailRow label="Tentative date">
                {s.tentativeDate ? fmtDate(s.tentativeDate) : <span className="text-ink-3">None</span>}
              </DetailRow>
              <DetailRow label="Preferred theatre">
                {s.preferredTheatre ?? <span className="text-ink-3">No preference</span>}
                {s.preferredTheatre && !s.theatre && (
                  <span className="block text-[12px] text-ink-3">Not reserved until the case is scheduled.</span>
                )}
              </DetailRow>
              <DetailRow label="Visit or admission">
                {visit ? (
                  <>
                    {visit.type === "ipd" ? "Admission" : "OPD visit"} · {visit.department}
                    <span className="block text-[12px] text-ink-3">
                      {fmtDate(visit.startedAt)} · {ENCOUNTER_STATUS[visit.status as EncounterStatus] ?? visit.status}
                    </span>
                  </>
                ) : (
                  <span className="text-ink-3">Not linked to a visit</span>
                )}
              </DetailRow>
              <DetailRow label="Planned">
                {fmtDateTime(s.createdAt)}
                {row.createdByName && <span className="block text-[12px] text-ink-3">by {row.createdByName}</span>}
              </DetailRow>
              <DetailRow label="Notes">
                {s.notes ? <span className="whitespace-pre-line">{s.notes}</span> : <span className="text-ink-3">None</span>}
              </DetailRow>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
