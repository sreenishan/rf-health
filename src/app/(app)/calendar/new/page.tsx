import Link from "next/link";
import { CalendarPlus, UserRoundX } from "lucide-react";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { BackLink } from "@/components/back-link";
import { FormFooter } from "@/components/scheduling-ui";
import { requirePageAccess } from "@/lib/auth";
import { activeConsultants } from "@/lib/consultant-specialties";
import { isoDate, parseIsoDate, withParams } from "@/lib/scheduling";
import { canManageCalendarOf } from "@/lib/calendar";
import { createCalendarEvent } from "@/app/actions/calendar";
import { EventFields } from "../_components/calendar-ui";

export const dynamic = "force-dynamic";

/**
 * Add Event (hospital feedback step 2). Opens only for the roles of
 * createCalendarEvent (ACTION_SCREENS: a doctor, and the administrator), so the
 * front desk gets the No access screen. A doctor adds to their own calendar
 * (their login's consultant, fixed on the form); the administrator chooses the
 * doctor. The action checks both again.
 */
export default async function NewCalendarEventPage({
  searchParams,
}: {
  searchParams: Promise<{
    consultantId?: string;
    date?: string;
    type?: string;
    title?: string;
    start?: string;
    end?: string;
    allDay?: string;
    endDate?: string;
    location?: string;
  }>;
}) {
  const user = await requirePageAccess();
  const sp = await searchParams;
  const day = parseIsoDate(sp.date);
  const active = await activeConsultants();
  const isAdmin = user.role === "admin";
  const own = user.consultantId ? active.find((c) => c.id === user.consultantId) : undefined;
  const asked = active.find((c) => String(c.id) === (sp.consultantId ?? ""));
  const fixed = isAdmin ? undefined : own;
  const back = withParams("/calendar", { doctor: (fixed ?? asked)?.id, date: isoDate(day) });

  if (!isAdmin && !own) {
    return (
      <>
        <PageHeader title="Add Event" actions={<BackLink href="/calendar">Back to Calendar</BackLink>} />
        <Panel>
          <EmptyState
            icon={<UserRoundX strokeWidth={1.5} />}
            title="Your login is not linked to a consultant"
            message="A doctor adds events to their own calendar. Ask an administrator to link your login to your consultant record in Masters, Users & Roles."
            action={
              <Link href="/calendar" className={buttonVariants({ variant: "secondary" })}>
                Back to Calendar
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Add Event"
        subtitle={fixed ? `On your calendar, ${fixed.name}` : "On a doctor's calendar"}
        actions={<BackLink href={back}>Back to Calendar</BackLink>}
      />
      <form action={createCalendarEvent}>
        {/* Enter never adds the event: only a click does (owner decision, 20 Oct 2026). */}
        <NoImplicitSubmit />
        <SubmissionToken />
        {fixed ? (
          <input type="hidden" name="consultantId" value={fixed.id} />
        ) : (
          <Panel title="Doctor" className="mb-[20px]">
            <FieldGrid>
              <Field label="Whose calendar" required span={6}>
                <Select
                  name="consultantId"
                  required
                  defaultValue={asked && canManageCalendarOf(user, asked.id) ? String(asked.id) : ""}
                >
                  <option value="" disabled>
                    Choose a doctor…
                  </option>
                  {active.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.department}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
          </Panel>
        )}
        <Panel title="Event" className="mb-[20px]">
          <EventFields
            values={{
              type: sp.type,
              title: sp.title,
              date: isoDate(day),
              start: sp.start,
              end: sp.end,
              allDay: sp.allDay === "1",
              endDate: sp.endDate,
              location: sp.location,
            }}
          />
        </Panel>
        <FormFooter
          action={
            <SubmitButton size="lg">
              <CalendarPlus size={15} strokeWidth={2} aria-hidden />
              Add Event
            </SubmitButton>
          }
        >
          <p>The event shows on the calendar and, while it is on, as the doctor&rsquo;s status at the front desk. It never blocks a booking.</p>
        </FormFooter>
      </form>
    </>
  );
}
