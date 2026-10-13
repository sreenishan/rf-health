import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CalendarCheck, CalendarClock, CheckCircle2, ClipboardPlus, XCircle } from "lucide-react";
import { cancelSurgery, completeSurgery, rescheduleSurgery, scheduleSurgery } from "@/app/actions/surgery";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { ENCOUNTER_STATUS, type EncounterStatus } from "@/lib/constants";
import {
  CANCELLED,
  COMPLETED,
  MAX_AHEAD_DAYS,
  MAX_BACKDATE_DAYS,
  MAX_DURATION_MINUTES,
  MIN_DURATION_MINUTES,
  PLANNED,
  REASON_MAX,
  SCHEDULED,
  THEATRES,
  datetimeLocalValue,
  durationLabel,
  isTheatre,
  parseDatetimeLocal,
  parseDuration,
  surgeryStatusLabel,
  timeWindowLabel,
} from "@/lib/surgery";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { AuditTrail } from "@/components/audit-trail";
import { PatientHeader } from "@/components/patient-header";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { getSurgery, linkedEncounter, surgeryEvents, surgeryRow } from "../_lib/queries";
import { readSurgeryReason } from "../_lib/draft";
import { SurgeryBadge } from "../_lib/ui";

export const dynamic = "force-dynamic";

/**
 * One surgery and the moves it can still make. Planned: schedule it (start,
 * theatre, duration) or cancel it. Scheduled: record it completed once it has
 * started, reschedule it with a reason, or cancel it. Completed and cancelled
 * are final. Below, every status move with who made it, and the field-level
 * record of each reschedule from the audit trail.
 *
 * Every control is offered only to the roles its action accepts (doctors);
 * front desk and nurses read the same record without them.
 */

const DAY_MS = 86_400_000;

function DetailRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="py-[10px]">
      <div className="microlabel">{label}</div>
      <div className="mt-[4px] text-[13px] leading-snug text-ink">{children}</div>
    </div>
  );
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
  const surgeryId = Number(id);
  if (!Number.isInteger(surgeryId) || surgeryId <= 0) notFound();
  const sp = await searchParams;

  const row = await getSurgery(surgeryId);
  if (!row) notFound();
  const s = row.surgery;
  const status = s.status;

  const [events, history, visit] = await Promise.all([
    surgeryEvents(s.id),
    auditEntries({ entity: "surgery", entityId: s.id }),
    linkedEncounter(s.encounterId),
  ]);

  const role = user.role;
  const canSchedule = status === PLANNED && canAct(role, "scheduleSurgery");
  const canComplete = status === SCHEDULED && canAct(role, "completeSurgery");
  const canReschedule = status === SCHEDULED && canAct(role, "rescheduleSurgery");
  const canCancel = (status === PLANNED || status === SCHEDULED) && canAct(role, "cancelSurgery");
  const canPlan = canAct(role, "planSurgery") && canAccess(role, "/surgeries/new");
  const canOpenList = canAccess(role, "/surgeries");
  const open = status === PLANNED || status === SCHEDULED;

  // Back from a refused scheduling: the clashing surgery, and the slot as typed.
  const form = sp.form === "schedule" || sp.form === "reschedule" ? sp.form : undefined;
  const formLive = (form === "schedule" && canSchedule) || (form === "reschedule" && canReschedule);
  const clash = formLive && Number(sp.clash) > 0 ? await surgeryRow(Number(sp.clash)) : undefined;
  const typedAt = formLive ? parseDatetimeLocal(sp.at) : null;
  const typedTheatre = formLive && sp.theatre && isTheatre(sp.theatre) ? sp.theatre : undefined;
  const typedMinutes = formLive ? parseDuration(sp.minutes) : null;
  const typedReason = clash && form === "reschedule" ? await readSurgeryReason() : "";
  const theatreClash = !!clash && !!typedTheatre && clash.theatre === typedTheatre;
  const surgeonClash = !!clash && clash.surgeonId === s.surgeonId;

  const now = new Date();
  const minStart = datetimeLocalValue(new Date(now.getTime() - MAX_BACKDATE_DAYS * DAY_MS));
  const maxStart = datetimeLocalValue(new Date(now.getTime() + MAX_AHEAD_DAYS * DAY_MS));
  const started = !!s.scheduledAt && s.scheduledAt.getTime() <= now.getTime();
  const closedBy = [...events].reverse().find((e) => e.toStatus === status && e.fromStatus !== e.toStatus);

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

  return (
    <>
      <PageHeader
        title={s.procedureName}
        subtitle={`Surgery #${s.id} · ${row.surgeon.name} · ${row.surgeon.department}`}
        breadcrumb={
          <>
            {canOpenList ? (
              <Link href="/surgeries" className="hover:text-accent hover:underline">
                OT List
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
              Back to OT list
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={row.patient} />

      <StatStrip>
        <Stat label="Start" value={s.scheduledAt ? timeWindowLabel(s.scheduledAt, s.durationMinutes) : "Not scheduled"} />
        <Stat label="Theatre" value={s.theatre ?? "–"} />
        <Stat label="Duration" value={durationLabel(s.durationMinutes)} />
        <Stat label="Surgeon" value={row.surgeon.name} />
        <span className="flex items-center gap-2 sm:ml-auto">
          <span className="microlabel">Status</span>
          <SurgeryBadge status={status} />
        </span>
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
              Nothing has been changed. Choose another time{theatreClash && !surgeonClash ? " or theatre" : ""} below.
            </p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-12 gap-[20px]">
        <div className="col-span-12 space-y-[20px] xl:col-span-8">
          {/* ── Moves still open ─────────────────────────────────────────── */}
          {open && !canSchedule && !canComplete && !canReschedule && !canCancel && (
            <Panel title="Theatre Team" bodyClassName="px-[20px] py-[16px]">
              <p className="text-[13px] leading-[20px] text-ink-3">
                Doctors schedule, reschedule, complete or cancel surgeries. This record is shown here for reference.
              </p>
            </Panel>
          )}

          {canSchedule && (
            <Panel
              title={
                <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
                  <CalendarCheck size={16} strokeWidth={1.75} className="text-ink-3" />
                  Schedule
                </span>
              }
            >
              <form action={scheduleSurgery}>
                <input type="hidden" name="surgeryId" value={s.id} />
                <FieldGrid>{slotFields({ at: typedAt, theatre: typedTheatre, minutes: typedMinutes })}</FieldGrid>
                <div className="mt-[16px] flex flex-col gap-[12px] border-t border-line pt-[14px] sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-[12.5px] text-ink-3">
                    Refused if the theatre or {row.surgeon.name} already has a scheduled surgery overlapping that time.
                  </p>
                  <Button type="submit">
                    <CalendarCheck size={15} strokeWidth={2} />
                    Schedule Surgery
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          {canComplete && (
            <Panel title="Surgery Day" bodyClassName="px-[20px] py-[16px]">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                <p className="text-[13px] leading-[20px] text-ink-3">
                  {started
                    ? "The scheduled start has passed. Record the surgery as completed once it has taken place."
                    : `Scheduled to start on ${fmtDateTime(s.scheduledAt)}. It can be recorded as completed once it has started.`}
                </p>
                <form action={completeSurgery} className="shrink-0">
                  <input type="hidden" name="surgeryId" value={s.id} />
                  <Button type="submit" variant={started ? "primary" : "secondary"}>
                    <CheckCircle2 size={15} strokeWidth={2} />
                    Mark Completed
                  </Button>
                </form>
              </div>
            </Panel>
          )}

          {canReschedule && (
            <Panel
              title={
                <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
                  <CalendarClock size={16} strokeWidth={1.75} className="text-ink-3" />
                  Reschedule
                </span>
              }
            >
              <form action={rescheduleSurgery}>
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
                  <Button type="submit" variant="secondary">
                    <CalendarClock size={15} strokeWidth={2} />
                    Reschedule Surgery
                  </Button>
                </div>
              </form>
            </Panel>
          )}

          {canCancel && (
            <Panel
              title={
                <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
                  <XCircle size={16} strokeWidth={1.75} className="text-ink-3" />
                  Cancel
                </span>
              }
            >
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
                  <Button type="submit" variant="danger">
                    <XCircle size={15} strokeWidth={2} />
                    Cancel Surgery
                  </Button>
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
                {canPlan && (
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

          {/* ── History ──────────────────────────────────────────────────── */}
          <Panel title="Status History" bodyClassName="p-0">
            <Table density="compact" className="min-w-[620px]">
              <THead>
                <tr>
                  <TH className="w-[170px]">When</TH>
                  <TH className="w-[130px]">Status</TH>
                  <TH>By</TH>
                  <TH>Reason</TH>
                </tr>
              </THead>
              <TBody>
                {events.map((e) => (
                  <TR key={e.id}>
                    <TD className="whitespace-nowrap tnum text-ink-2">{fmtDateTime(e.at)}</TD>
                    <TD>
                      {e.fromStatus === e.toStatus ? (
                        <Badge tone="info">Rescheduled</Badge>
                      ) : (
                        <span className="inline-flex items-center gap-[6px]">
                          {e.fromStatus && (
                            <span className="text-[12px] text-ink-3">{surgeryStatusLabel(e.fromStatus)} to</span>
                          )}
                          <SurgeryBadge status={e.toStatus} />
                        </span>
                      )}
                    </TD>
                    <TD className="whitespace-nowrap text-ink-2">{e.userName ?? "Unknown user"}</TD>
                    <TD className="text-[13px] text-ink-2">{e.reason ?? "–"}</TD>
                  </TR>
                ))}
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
              <DetailRow label="Planned anaesthesia">{s.anaesthesia ?? <span className="text-ink-3">Not decided</span>}</DetailRow>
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
                {s.notes ? (
                  <span className="whitespace-pre-line">{s.notes}</span>
                ) : (
                  <span className="text-ink-3">None</span>
                )}
              </DetailRow>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
