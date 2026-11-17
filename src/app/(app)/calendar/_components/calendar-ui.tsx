import Link from "next/link";
import { CalendarClock, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { cn } from "@/lib/utils";
import {
  CALENDAR_EVENT_LABEL,
  CALENDAR_EVENT_TONE,
  CALENDAR_EVENT_TYPES,
  LOCATION_MAX,
  NOTES_MAX,
  TITLE_MAX,
  eventTimeLabel,
  isCalendarEventType,
  type DoctorStatus,
} from "@/lib/calendar";

/**
 * The Calendar's presentation pieces (hospital feedback step 2): an event's
 * row, a doctor's status badge and the event form's fields. Presentation only;
 * the pages read the data and decide who may change what.
 *
 * The look follows the retired Appointments grids: a time in tabular figures,
 * then the event's type as a toned badge (a word, never colour alone), its
 * title as the row's link, and its place beneath in the caption size.
 */

export type EventRowData = {
  id: number;
  type: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  location: string | null;
  consultantName: string;
  cancelledAt: Date | null;
};

export function EventTypeBadge({ type }: { type: string }) {
  const t = isCalendarEventType(type) ? type : "other";
  return (
    <Badge tone={CALENDAR_EVENT_TONE[t]} dot>
      {CALENDAR_EVENT_LABEL[t]}
    </Badge>
  );
}

/** A doctor's status now ("In a meeting until 3:30 pm"): informational, never a refusal. */
export function DoctorStatusBadge({ status, className }: { status: DoctorStatus; className?: string }) {
  return (
    <span data-doctor-status={status.type} className={cn("inline-flex max-w-full", className)} title={status.title}>
      <Badge tone={status.tone} icon={<CalendarClock strokeWidth={2} />} className="whitespace-normal text-left">
        {status.label}
      </Badge>
    </span>
  );
}

/** One event in a list: time, type, title (its link), place, and the doctor when the list holds several. */
export function EventRow({ e, showDoctor }: { e: EventRowData; showDoctor: boolean }) {
  const cancelled = !!e.cancelledAt;
  return (
    <li
      data-calendar-event={e.id}
      className="relative flex flex-col gap-[4px] px-gutter-sm py-[10px] hover:bg-surface-3 sm:flex-row sm:items-start sm:gap-[14px] sm:px-gutter"
    >
      <span className={cn("shrink-0 text-label font-medium tnum text-ink-2 sm:w-[168px]", cancelled && "text-ink-3 line-through")}>
        {eventTimeLabel(e)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px]">
          <EventTypeBadge type={e.type} />
          {cancelled && <Badge tone="critical">Cancelled</Badge>}
          <Link
            href={`/calendar/${e.id}`}
            className={cn(
              "min-w-0 break-words font-semibold text-ink underline-offset-2 after:absolute after:inset-0 hover:text-accent hover:underline",
              cancelled && "text-ink-3 line-through"
            )}
          >
            {e.title}
          </Link>
        </span>
        {(showDoctor || e.location) && (
          <span className="mt-[2px] flex flex-wrap gap-x-[12px] gap-y-[2px] text-label text-ink-3">
            {showDoctor && <span>{e.consultantName}</span>}
            {e.location && (
              <span className="inline-flex items-center gap-[4px]">
                <MapPin size={12} strokeWidth={2} aria-hidden />
                {e.location}
              </span>
            )}
          </span>
        )}
      </span>
    </li>
  );
}

export type EventFormValues = {
  type?: string;
  title?: string;
  date?: string;
  start?: string;
  end?: string;
  allDay?: boolean;
  endDate?: string;
  location?: string;
  notes?: string;
};

/**
 * The event form's fields, for adding and for changing an event. The type
 * starts empty (Choices start empty, UI-14). A timed event needs its start and
 * end; an all-day one its first and, optionally, last day. The server checks
 * the same (readEventInput in @/lib/calendar); without the page's script the
 * fields are all shown, and the all-day box decides which are read.
 */
export function EventFields({ values }: { values: EventFormValues }) {
  return (
    <FieldGrid>
      <Field label="Type" required span={4}>
        <Select name="type" required defaultValue={values.type && isCalendarEventType(values.type) ? values.type : ""}>
          <option value="" disabled>
            Choose a type…
          </option>
          {CALENDAR_EVENT_TYPES.map((t) => (
            <option key={t} value={t}>
              {CALENDAR_EVENT_LABEL[t]}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Title" required span={8} hint="What the event is, as colleagues should read it on the calendar.">
        <Input name="title" required maxLength={TITLE_MAX} defaultValue={values.title ?? ""} autoComplete="off" />
      </Field>
      <Field label="Date" required span={4}>
        <Input type="date" name="date" required defaultValue={values.date ?? ""} />
      </Field>
      <Field label="Starts" span={4} hint="Leave empty for an all-day event.">
        <Input type="time" name="start" defaultValue={values.start ?? ""} />
      </Field>
      <Field label="Ends" span={4} hint="On the same day, after the start.">
        <Input type="time" name="end" defaultValue={values.end ?? ""} />
      </Field>
      <div className="col-span-12 md:col-span-4">
        <label className="flex min-h-[36px] cursor-pointer items-center gap-[8px] text-body text-ink">
          <input
            type="checkbox"
            name="allDay"
            value="1"
            defaultChecked={!!values.allDay}
            className="h-[16px] w-[16px] accent-accent"
          />
          All day
        </label>
        <p className="mt-[2px] text-caption text-ink-3">Leave, or anything that takes the whole day.</p>
      </div>
      <Field label="Last day" span={4} hint="Optional. For all-day events over several days.">
        <Input type="date" name="endDate" defaultValue={values.endDate ?? ""} />
      </Field>
      <Field label="Location" span={4} hint="Optional.">
        <Input name="location" maxLength={LOCATION_MAX} defaultValue={values.location ?? ""} autoComplete="off" />
      </Field>
      <Field label="Notes" span={12} hint="Optional. Never patient details: the calendar is read by the front desk.">
        <Textarea name="notes" rows={3} maxLength={NOTES_MAX} defaultValue={values.notes ?? ""} />
      </Field>
    </FieldGrid>
  );
}
