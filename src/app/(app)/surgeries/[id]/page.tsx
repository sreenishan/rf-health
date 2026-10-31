import Link from "next/link";
import { notFound } from "next/navigation";
import {
  AlertTriangle,
  Ban,
  CalendarCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ClipboardPlus,
  Clock,
  DoorOpen,
  RotateCcw,
  Scissors,
  Send,
  Stethoscope,
  UsersRound,
  XCircle,
  type LucideIcon,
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
import { canViewProcedureConsents } from "@/lib/access";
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
  endsAt,
  isFinal,
  isSurgeryDecision,
  isTheatre,
  parseDatetimeLocal,
  parseDuration,
  parsePositiveId,
  timeWindowLabel,
  type InvestigationLink,
  type SurgeryStatus,
} from "@/lib/surgery";
import { cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { AuditTrail } from "@/components/audit-trail";
import { PatientHeader } from "@/components/patient-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailBlock, RailList, RailRow } from "@/components/ui/rail-list";
import { FigureValue, StatCell } from "@/components/ui/stat";
import { TONE_SOFT, type StatusTone } from "@/components/ui/tone";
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
import { LinkedOrders, SurgeryBadge, SurgeryTimeline } from "../_lib/ui";
import { BackLink } from "@/components/back-link";
import { procedureConsentsForSurgery } from "@/app/(app)/consents/_lib/queries";
import { SurgeryConsentPanel } from "@/app/(app)/consents/_lib/ui";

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
 *
 * Layout (Wave 4): the page heading (the header breadcrumb is the one
 * breadcrumb; no page breadcrumb), the patient banner, the case at a glance as
 * one card of cells (status, start, theatre, surgeon), then the moves still
 * open, the decision and the history beside the case's details (a rail list
 * from 1280px; under the history below that).
 *
 * Consent (Phase 3 of the consents plan; OD-10, 31 Oct 2026): above the
 * details, the case's procedure consent and its state, for the roles that may
 * view one (PROCEDURE_CONSENT_ROLES). Informational only: it never blocks a
 * move on the case. Each move is its own panel,
 * with its form's fields above a footer that holds the note and the button.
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

/** The details rail and the record panels: rows on the gutter, hairlines between them. */
const RAIL_BODY = "px-gutter-sm py-[4px] sm:px-gutter";
/** A panel whose body is one short statement, or a statement and its one button. */
const NOTE_BODY = "px-gutter-sm py-[16px] sm:px-gutter";

/**
 * A move's or a state's panel title: a small icon tile (decorative, in the
 * state's tone where it has one) before the h2, so the panels that act on the
 * case read apart from the record panels, whose titles are plain.
 */
function PanelTitle({
  icon: Icon,
  tone = "neutral",
  children,
}: {
  icon: LucideIcon;
  tone?: StatusTone;
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-1 basis-[200px] items-center gap-[10px]">
      <span
        aria-hidden
        className={cn("flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-control border", TONE_SOFT[tone])}
      >
        <Icon size={15} strokeWidth={2} />
      </span>
      <h2 className="min-w-0 text-card-title font-semibold text-ink">{children}</h2>
    </div>
  );
}

/** A move's statement on the left, its one button on the right (stacked on a phone). */
function ActionRow({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">{children}</div>;
}

/** The foot of a move's form: what pressing the button does, then the button, on a quiet band. */
function FormFooter({ note, children }: { note?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-[12px] border-t border-line bg-surface-3/60 px-gutter-sm py-[12px] sm:flex-row sm:items-center sm:justify-between sm:px-gutter">
      {note && <p className="min-w-0 text-label text-ink-3">{note}</p>}
      <div className="flex shrink-0 flex-wrap items-center gap-[8px] sm:ml-auto">{children}</div>
    </div>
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

  const showsConsent = canViewProcedureConsents(role);
  const [events, history, visit, capableNow, plannable, consents] = await Promise.all([
    surgeryEvents(s.id),
    auditEntries({ entity: "surgery", entityId: s.id }),
    linkedEncounter(s.encounterId),
    // Scheduling reserves a theatre, so it needs the surgeon's specialty to
    // perform surgery now; completing and cancelling never do.
    maySchedule || mayReschedule ? specialtyPerformsSurgeryNow(row.surgeon.department) : Promise.resolve(true),
    status === CANCELLED && canAct(role, "planSurgery") && canAccess(role, "/surgeries/new")
      ? plannableSurgeons()
      : Promise.resolve([]),
    showsConsent ? procedureConsentsForSurgery(s.id) : Promise.resolve([]),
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

  // The booked slot's times under its day, in the same words as the slot's
  // one-line label (timeWindowLabel): "10:00 am to 11:30 am", or the end's
  // date too when the surgery runs past midnight; then the expected time in theatre.
  const slotEnd = s.scheduledAt && s.durationMinutes ? endsAt(s.scheduledAt, s.durationMinutes) : null;
  const slotTimes = s.scheduledAt
    ? slotEnd
      ? `${fmtTime(s.scheduledAt)} to ${fmtDate(slotEnd) === fmtDate(s.scheduledAt) ? fmtTime(slotEnd) : fmtDateTime(slotEnd)} · ${durationLabel(s.durationMinutes)}`
      : fmtTime(s.scheduledAt)
    : null;
  const theatreShown = s.theatre ?? s.preferredTheatre;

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
    <Panel
      title={
        <PanelTitle icon={AlertTriangle} tone="warn">
          {what}
        </PanelTitle>
      }
      className="border-warn-border"
      bodyClassName={NOTE_BODY}
    >
      <p className="text-body-sm text-ink-2">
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
        actions={
          canOpenList ? (
            <BackLink href="/surgeries">Back to Surgery List</BackLink>
          ) : undefined
        }
      />

      <PatientHeader patient={row.patient} />

      {/* The case at a glance: one card of cells (two a row on a phone, one row
          from 720px). The status pill says the state in words; the rest are
          the slot (or the plan, until the case is scheduled) and the surgeon.
          Wrapped as every summary card is (the OPD Queue's, the Bed Board's,
          Admission Requests'): a named section holding the Card. */}
      <section aria-label="Case summary" className="@container mb-[20px]">
        <Card as="div">
          <ul className="grid grid-cols-2 gap-px bg-line @min-[720px]:grid-cols-4">
            <StatCell label="Status" icon={<Scissors strokeWidth={2} />}>
              <span className="mt-[10px] flex">
                <SurgeryBadge status={status} />
              </span>
            </StatCell>
            {s.scheduledAt ? (
              <StatCell label="Start" icon={<CalendarClock strokeWidth={2} />}>
                <FigureValue value={fmtDate(s.scheduledAt)} size="sm" className="mt-[6px]" />
                <span className="mt-[2px] break-words text-label text-ink-3 tnum">{slotTimes}</span>
              </StatCell>
            ) : (
              <StatCell label="Tentative date" icon={<CalendarClock strokeWidth={2} />}>
                <FigureValue
                  value={s.tentativeDate ? fmtDate(s.tentativeDate) : "None"}
                  tone={s.tentativeDate ? "default" : "quiet"}
                  size="sm"
                  className="mt-[6px]"
                />
              </StatCell>
            )}
            <StatCell label={s.theatre ? "Theatre" : "Preferred theatre"} icon={<DoorOpen strokeWidth={2} />}>
              <FigureValue value={theatreShown ?? "None"} tone={theatreShown ? "default" : "quiet"} size="sm" className="mt-[6px]" />
            </StatCell>
            <StatCell label="Surgeon" icon={<Stethoscope strokeWidth={2} />}>
              <FigureValue value={row.surgeon.name} size="sm" className="mt-[6px]" />
              <span className="mt-[2px] break-words text-label text-ink-3">{s.specialty}</span>
            </StatCell>
          </ul>
        </Card>
      </section>

      {clash && (
        <div
          role="alert"
          className="mb-[20px] flex items-start gap-[12px] rounded-card border border-critical-border bg-critical-soft px-gutter-sm py-[14px] text-body-sm text-critical sm:px-gutter"
        >
          <AlertTriangle size={16} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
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
                <Link href={`/surgeries/${clash.id}`} className="font-semibold text-accent underline-offset-2 hover:underline">
                  {clash.procedureName}
                </Link>
              ) : (
                <span className="font-semibold">{clash.procedureName}</span>
              )}{" "}
              for {clash.patientName} ({clash.uhid}) with {clash.surgeonName}, {clash.theatre},{" "}
              {timeWindowLabel(clash.scheduledAt, clash.durationMinutes)}.
            </p>
            <p className="mt-[4px] text-label text-ink-2">
              Nothing has been changed. Choose another time
              {theatreClash && !surgeonClash && !patientClash ? " or theatre" : ""} below.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-stack xl:grid-cols-12">
        <div className="flex min-w-0 flex-col gap-stack xl:col-span-8">
          {/* ── Moves still open ─────────────────────────────────────────── */}
          {!final && !anyAction && (
            <Panel title={<PanelTitle icon={UsersRound}>Surgery Team</PanelTitle>} bodyClassName={NOTE_BODY}>
              <p className="text-body-sm text-ink-3">
                Doctors review, schedule, complete or cancel surgery cases. This record is shown here for reference.
              </p>
            </Panel>
          )}

          {canSend && (
            <Panel title={<PanelTitle icon={Send}>Review</PanelTitle>} bodyClassName={NOTE_BODY}>
              <ActionRow>
                <p className="text-body-sm text-ink-3">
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
              </ActionRow>
            </Panel>
          )}

          {canDecide && (
            <Panel title={<PanelTitle icon={ClipboardCheck}>Record Decision</PanelTitle>} bodyClassName="p-0">
              <form action={recordSurgeryDecision} className="group">
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <div className="px-gutter-sm py-[16px] sm:px-gutter">
                  <fieldset>
                    <legend className="mb-[8px] block text-label font-medium text-ink-2">
                      Decision
                      <span className="ml-[2px] text-critical" aria-hidden>
                        *
                      </span>
                    </legend>
                    <div className="grid grid-cols-1 gap-[8px] md:grid-cols-2">
                      {DECISION_OPTIONS.map((o) => (
                        <label
                          key={o.value}
                          className="flex cursor-pointer items-start gap-[10px] rounded-control border border-line bg-surface p-[12px] hover:border-line-2 has-[:checked]:border-accent has-[:checked]:bg-accent-soft"
                        >
                          <input
                            type="radio"
                            name="decision"
                            value={o.value}
                            required
                            className={`${o.marker} mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]`}
                          />
                          <span>
                            <span className="block text-body font-medium text-ink">{SURGERY_DECISION[o.value]}</span>
                            <span className="mt-[2px] block text-caption text-ink-3">{o.hint}</span>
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
                  <div className="mt-[16px] rounded-control border border-line bg-surface-3/50 px-[14px] py-[12px] group-has-[.decision-opt-fit:checked]:hidden group-has-[.decision-opt-notfit:checked]:hidden group-has-[.decision-opt-investigations:checked]:hidden">
                    <p className="microlabel mb-[10px]">When deferring</p>
                    <FieldGrid>
                      <Field label="Review on" span={6} hint="Required when deferring: the day the case is to be reviewed again.">
                        <Input type="date" name="reviewOn" min={minDay} max={maxDay} className="tnum" />
                      </Field>
                    </FieldGrid>
                  </div>

                  <div className="mt-[16px] rounded-control border border-line bg-surface-3/50 px-[14px] py-[12px] group-has-[.decision-opt-fit:checked]:hidden group-has-[.decision-opt-notfit:checked]:hidden group-has-[.decision-opt-deferred:checked]:hidden">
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
                        <legend className="mb-[6px] block text-label font-medium text-ink-2">
                          Link existing orders (optional)
                        </legend>
                        <p className="mb-[8px] text-caption text-ink-3">
                          This patient&rsquo;s lab and radiology orders, newest first. Up to {MAX_LINKED_ORDERS}.
                        </p>
                        <ul className="max-h-[260px] divide-y divide-line overflow-y-auto rounded-control border border-line bg-surface">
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
                                  <span className="block text-body-sm font-medium text-ink">{o.name}</span>
                                  <span className="block text-caption text-ink-3">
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
                </div>

                <FormFooter
                  note={
                    <>
                      Recorded as {user.name}, with today&rsquo;s date and time. A later decision does not erase this one:
                      it stays in the status history.
                    </>
                  }
                >
                  <SubmitButton>
                    <ClipboardCheck size={15} strokeWidth={2} />
                    Record Decision
                  </SubmitButton>
                </FormFooter>
              </form>
            </Panel>
          )}

          {canResume && (
            <Panel title={<PanelTitle icon={RotateCcw}>Resume Review</PanelTitle>} bodyClassName={NOTE_BODY}>
              <ActionRow>
                <p className="text-body-sm text-ink-3">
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
              </ActionRow>
            </Panel>
          )}

          {canSchedule && (
            <Panel title={<PanelTitle icon={CalendarCheck}>Schedule</PanelTitle>} bodyClassName="p-0">
              <form action={scheduleSurgery}>
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <div className="px-gutter-sm py-[16px] sm:px-gutter">
                  <FieldGrid>
                    {slotFields({
                      at: typedAt,
                      theatre: typedTheatre ?? (s.preferredTheatre && isTheatre(s.preferredTheatre) ? s.preferredTheatre : null),
                      minutes: typedMinutes,
                    })}
                  </FieldGrid>
                </div>
                <FormFooter
                  note={
                    <>
                      {s.tentativeDate ? `Tentative date: ${fmtDate(s.tentativeDate)}. ` : ""}
                      Refused if the theatre, {row.surgeon.name} or the patient already has a scheduled surgery overlapping
                      that time.
                    </>
                  }
                >
                  <SubmitButton>
                    <CalendarCheck size={15} strokeWidth={2} />
                    Schedule Surgery
                  </SubmitButton>
                </FormFooter>
              </form>
            </Panel>
          )}
          {maySchedule && !capableNow && notCapableNote("Schedule")}

          {mayComplete && (
            <Panel title={<PanelTitle icon={Clock}>Surgery Day</PanelTitle>} bodyClassName={NOTE_BODY}>
              <ActionRow>
                <p id="mark-completed-when" className="text-body-sm text-ink-3">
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
              </ActionRow>
            </Panel>
          )}

          {canReschedule && (
            <Panel title={<PanelTitle icon={CalendarClock}>Reschedule</PanelTitle>} bodyClassName="p-0">
              <form action={rescheduleSurgery}>
                <NoImplicitSubmit />
                <input type="hidden" name="surgeryId" value={s.id} />
                <div className="px-gutter-sm py-[16px] sm:px-gutter">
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
                </div>
                <FormFooter note="The new slot must be free. The move and its reason are kept on this record and in the audit log.">
                  <SubmitButton variant="secondary">
                    <CalendarClock size={15} strokeWidth={2} />
                    Reschedule Surgery
                  </SubmitButton>
                </FormFooter>
              </form>
            </Panel>
          )}
          {mayReschedule && !capableNow && notCapableNote("Reschedule")}

          {mayCancel && (
            <Panel
              title={
                <PanelTitle icon={XCircle} tone="critical">
                  Cancel
                </PanelTitle>
              }
              bodyClassName="p-0"
            >
              <form action={cancelSurgery}>
                <input type="hidden" name="surgeryId" value={s.id} />
                <div className="px-gutter-sm py-[16px] sm:px-gutter">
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
                </div>
                <FormFooter>
                  <SubmitButton variant="danger">
                    <XCircle size={15} strokeWidth={2} />
                    Cancel Surgery
                  </SubmitButton>
                </FormFooter>
              </form>
            </Panel>
          )}

          {status === COMPLETED && (
            <Panel
              title={
                <PanelTitle icon={CheckCircle2} tone="ok">
                  Surgery Completed
                </PanelTitle>
              }
              bodyClassName={NOTE_BODY}
            >
              <p className="text-body-sm font-medium text-ok">
                Recorded as completed{s.statusAt ? ` on ${fmtDateTime(s.statusAt)}` : ""}
                {closedBy?.userName ? ` by ${closedBy.userName}` : ""}.
              </p>
            </Panel>
          )}

          {status === NOT_FIT && (
            <Panel
              title={
                <PanelTitle icon={Ban} tone="critical">
                  Case Closed
                </PanelTitle>
              }
              bodyClassName={NOTE_BODY}
            >
              <p className="text-body-sm text-ink-2">
                Found not fit for surgery. This case is closed; the decision is shown below. A new case can be planned if
                the plan changes.
              </p>
            </Panel>
          )}

          {status === CANCELLED && (
            <Panel
              title={
                <PanelTitle icon={XCircle} tone="critical">
                  Surgery Cancelled
                </PanelTitle>
              }
              bodyClassName={NOTE_BODY}
            >
              <ActionRow>
                <div className="min-w-0">
                  <p className="text-body-sm font-medium text-critical">
                    Cancelled{s.statusAt ? ` on ${fmtDateTime(s.statusAt)}` : ""}
                    {closedBy?.userName ? ` by ${closedBy.userName}` : ""}.
                  </p>
                  <p className="mt-[4px] whitespace-pre-line break-words text-body-sm text-ink-2">
                    Reason: {s.statusReason ?? "not recorded"}
                  </p>
                </div>
                {canPlanAgain && (
                  <Link
                    href={`/surgeries/new?patientId=${row.patient.id}`}
                    className={cn(buttonVariants({ variant: "secondary", size: "md" }), "shrink-0")}
                  >
                    <ClipboardPlus size={14} strokeWidth={2} aria-hidden />
                    Plan Again
                  </Link>
                )}
              </ActionRow>
            </Panel>
          )}

          {/* ── The decision ─────────────────────────────────────────────── */}
          {s.decision && (
            <Panel
              title={status === UNDER_REVIEW || status === CANCELLED ? "Last Decision" : "Fitness Decision"}
              bodyClassName="p-0"
            >
              <div className="flex flex-wrap items-center gap-x-[10px] gap-y-[6px] px-gutter-sm pt-[16px] sm:px-gutter">
                <Badge tone={isSurgeryDecision(s.decision) ? SURGERY_TONE[s.decision] : "neutral"} dot>
                  {decisionLabel(s.decision)}
                </Badge>
                <span className="text-body-sm text-ink-2">
                  Recorded by <span className="font-medium text-ink">{row.decisionByName ?? "Unknown user"}</span>
                  {s.decisionAt ? <span className="tnum">{` on ${fmtDateTime(s.decisionAt)}`}</span> : ""}
                </span>
              </div>
              {resumed && (
                <p className="mx-gutter-sm mt-[10px] rounded-control border border-info-border bg-info-soft px-[12px] py-[8px] text-label text-info sm:mx-gutter">
                  Review resumed on {fmtDateTime(resumed.at)}
                  {resumed.userName ? ` by ${resumed.userName}` : ""}. A new decision is awaited.
                </p>
              )}
              <RailList className="mt-[8px] px-gutter-sm pb-[8px] sm:px-gutter">
                <RailBlock size="md" label="Notes">
                  <span className="whitespace-pre-line break-words">{s.decisionNotes}</span>
                </RailBlock>
                {s.decision === DEFERRED && s.reviewOn && (
                  <RailRow size="md" label="Review on" value={fmtDate(s.reviewOn)} />
                )}
                {s.decision === INVESTIGATIONS && s.investigationsRequired && (
                  <RailBlock size="md" label="Investigations required">
                    <span className="whitespace-pre-line break-words">{s.investigationsRequired}</span>
                  </RailBlock>
                )}
                {s.decision === INVESTIGATIONS && s.investigationsRequired && linked.length > 0 && (
                  <RailBlock size="md" label="Linked orders">
                    <div className="mt-[2px]">
                      <LinkedOrders orders={linked} canOpenReports />
                    </div>
                  </RailBlock>
                )}
              </RailList>
            </Panel>
          )}

          {/* ── History ──────────────────────────────────────────────────── */}
          <Panel title="Status History" note="Oldest first" bodyClassName="p-0">
            <SurgeryTimeline events={events} ordersOf={(e) => ordersFor(e.detail?.orders, orderByKey)} />
          </Panel>

          <Panel title="Reschedules" bodyClassName="p-0">
            <AuditTrail entries={history} showEntity={false} empty="This surgery has not been rescheduled." />
          </Panel>
        </div>

        {/* ── The record ─────────────────────────────────────────────────── */}
        <div className="flex min-w-0 flex-col gap-stack xl:col-span-4">
          {showsConsent && (
            <SurgeryConsentPanel
              patientId={row.patient.id}
              surgery={{ id: s.id, status: s.status, procedureName: s.procedureName }}
              rows={consents}
              canWrite={canAct(role, "createProcedureConsent") && canAccess(role, `/patients/${row.patient.id}/consents/procedure/new`)}
            />
          )}
          <Panel title="Details" bodyClassName={RAIL_BODY}>
            <RailList>
              <RailBlock size="md" label="Procedure">
                <span className="break-words font-medium">{s.procedureName}</span>
              </RailBlock>
              <RailBlock size="md" label="Surgeon">
                <span className="font-medium">{row.surgeon.name}</span>
                <span className="mt-[2px] block text-caption text-ink-3">
                  {row.surgeon.qualification} · {row.surgeon.department}
                </span>
              </RailBlock>
              <RailRow size="md" label="Specialty when planned" value={s.specialty} />
              <RailRow
                size="md"
                label="Planned anaesthesia"
                value={s.anaesthesia ?? "Not decided"}
                tone={s.anaesthesia ? "default" : "muted"}
              />
              <RailRow
                size="md"
                label="Tentative date"
                value={s.tentativeDate ? fmtDate(s.tentativeDate) : "None"}
                tone={s.tentativeDate ? "default" : "muted"}
              />
              <RailBlock size="md" label="Preferred theatre">
                {s.preferredTheatre ?? <span className="text-ink-3">No preference</span>}
                {s.preferredTheatre && !s.theatre && (
                  <span className="mt-[2px] block text-caption text-ink-3">Not reserved until the case is scheduled.</span>
                )}
              </RailBlock>
              <RailBlock size="md" label="Visit or admission">
                {visit ? (
                  <>
                    {visit.type === "ipd" ? "Admission" : "OPD visit"} · {visit.department}
                    <span className="mt-[2px] block text-caption text-ink-3 tnum">
                      {fmtDate(visit.startedAt)} · {ENCOUNTER_STATUS[visit.status as EncounterStatus] ?? visit.status}
                    </span>
                  </>
                ) : (
                  <span className="text-ink-3">Not linked to a visit</span>
                )}
              </RailBlock>
              <RailBlock size="md" label="Planned">
                <span className="tnum">{fmtDateTime(s.createdAt)}</span>
                {row.createdByName && <span className="mt-[2px] block text-caption text-ink-3">by {row.createdByName}</span>}
              </RailBlock>
              <RailBlock size="md" label="Notes">
                {s.notes ? (
                  <span className="whitespace-pre-line break-words">{s.notes}</span>
                ) : (
                  <span className="text-ink-3">None</span>
                )}
              </RailBlock>
            </RailList>
          </Panel>
        </div>
      </div>
    </>
  );
}
