import { notFound } from "next/navigation";
import { Ban, Save } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Textarea } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { FormFooter } from "@/components/scheduling-ui";
import { auditEntries } from "@/lib/audit";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { addDays, isoDate, withParams } from "@/lib/scheduling";
import { REASON_MAX, canManageCalendarOf, coversNow, doctorStatus, eventTimeLabel, hhmm } from "@/lib/calendar";
import { eventById } from "@/lib/calendar-data";
import { cancelCalendarEvent, updateCalendarEvent } from "@/app/actions/calendar";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { DoctorStatusBadge, EventFields, EventTypeBadge } from "../_components/calendar-ui";

export const dynamic = "force-dynamic";

/**
 * One calendar event (hospital feedback step 2): what it is, when, where,
 * whose calendar, who added it, and its history (every correction and the
 * cancellation, from audit_log). The doctor whose calendar it is on, and the
 * administrator, may change it or cancel it with a reason; it is never
 * deleted. The front desk reads it.
 */
export default async function CalendarEventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    edit?: string;
    type?: string;
    title?: string;
    date?: string;
    start?: string;
    end?: string;
    allDay?: string;
    endDate?: string;
    location?: string;
  }>;
}) {
  const user = await requirePageAccess();
  const eventId = parseId((await params).id);
  if (!eventId) notFound();
  const e = await eventById(eventId);
  if (!e) notFound();
  const sp = await searchParams;
  const now = new Date();

  const manages = canManageCalendarOf(user, e.consultantId);
  const cancelled = !!e.cancelledAt;
  const status = coversNow(e, now) ? doctorStatus([e], now) : null;
  const history = await auditEntries({ entity: "calendar_event", entityId: e.id });
  // Back from a refused change: what was typed comes back (never the notes, which stay as stored).
  const refused = sp.edit === "1";
  const lastDay = e.allDay ? addDays(e.endsAt, -1) : null;

  const facts: [string, React.ReactNode][] = [
    ["Doctor", `${e.consultantName} · ${e.department}`],
    ["Date", e.allDay && lastDay && isoDate(lastDay) !== isoDate(e.startsAt) ? `${fmtDate(e.startsAt)} to ${fmtDate(lastDay)}` : fmtDate(e.startsAt)],
    ["Time", eventTimeLabel(e)],
    ["Location", e.location ?? "Not given"],
    ["Notes", e.notes ?? "None"],
    ["Added", `${fmtDateTime(e.createdAt)}${e.createdByName ? ` by ${e.createdByName}` : ""}`],
  ];

  return (
    <>
      <PageHeader
        title={e.title}
        subtitle={<EventTypeBadge type={e.type} />}
        actions={
          <BackLink href={withParams("/calendar", { doctor: e.consultantId, date: isoDate(e.startsAt) })}>
            Back to Calendar
          </BackLink>
        }
      />

      {cancelled && (
        <Notice tone="warn" className="mb-[20px]" title={`Cancelled on ${fmtDateTime(e.cancelledAt)}${e.cancelledByName ? ` by ${e.cancelledByName}` : ""}`}>
          <p className="mt-[2px]">Reason: {e.cancelReason}</p>
        </Notice>
      )}
      {status && (
        <p className="mb-[16px]">
          <DoctorStatusBadge status={status} />
        </p>
      )}

      <Panel title="Event" className="mb-[20px]">
        <dl className="grid gap-x-[16px] gap-y-[10px] sm:grid-cols-[140px_1fr]">
          {facts.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-label text-ink-3">{k}</dt>
              <dd className="min-w-0 whitespace-pre-line break-words text-body text-ink">{v}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      {manages && !cancelled && (
        <>
          <form action={updateCalendarEvent} className="mb-[20px]">
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="eventId" value={e.id} />
            <Panel title="Change Event" note="Every change is kept on the history below" className="mb-[12px]">
              <EventFields
                values={
                  refused
                    ? {
                        type: sp.type,
                        title: sp.title,
                        date: sp.date,
                        start: sp.start,
                        end: sp.end,
                        allDay: sp.allDay === "1",
                        endDate: sp.endDate,
                        location: sp.location,
                        notes: e.notes ?? "",
                      }
                    : {
                        type: e.type,
                        title: e.title,
                        date: isoDate(e.startsAt),
                        start: e.allDay ? "" : hhmm(e.startsAt),
                        end: e.allDay ? "" : hhmm(e.endsAt),
                        allDay: e.allDay,
                        endDate: lastDay && isoDate(lastDay) !== isoDate(e.startsAt) ? isoDate(lastDay) : "",
                        location: e.location ?? "",
                        notes: e.notes ?? "",
                      }
                }
              />
            </Panel>
            <FormFooter
              action={
                <SubmitButton variant="secondary" size="lg">
                  <Save size={15} strokeWidth={2} aria-hidden />
                  Save Changes
                </SubmitButton>
              }
            >
              <p>The event is changed in place; who changed what, and when, is kept.</p>
            </FormFooter>
          </form>

          <Panel title="Cancel Event" note="It stays on record with the reason" className="mb-[20px]">
            <form action={cancelCalendarEvent} id="cancel-calendar-event">
              <NoImplicitSubmit />
              <input type="hidden" name="eventId" value={e.id} />
              <FieldGrid>
                <Field label="Reason" required span={12}>
                  <Textarea name="cancelReason" required rows={2} maxLength={REASON_MAX} />
                </Field>
              </FieldGrid>
              <div className="mt-[12px] flex justify-end">
                <SubmitButton variant="danger-outline">
                  <Ban size={14} strokeWidth={2} aria-hidden />
                  Cancel Event
                </SubmitButton>
              </div>
            </form>
          </Panel>
        </>
      )}

      <Panel title="History" bodyClassName="p-0">
        <AuditTrail entries={history} showEntity={false} empty="No changes have been recorded." />
      </Panel>
    </>
  );
}
