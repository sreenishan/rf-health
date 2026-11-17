import Link from "next/link";
import { isSiteAssetPath } from "@/lib/asset-path";
import { notFound } from "next/navigation";
import { CalendarCheck, CalendarPlus, LogIn } from "lucide-react";
import { and, asc, eq, gte, lt, notInArray, sql } from "drizzle-orm";
import { db, patient, consultant, encounter, payer, first } from "@/lib/db";
import { bookOpdVisit } from "@/app/actions/patients";
import { markArrived } from "@/app/actions/scheduling";
import { PatientHeader } from "@/components/patient-header";
import { InpatientNotice } from "@/components/inpatient-notice";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { CardLink } from "@/components/ui/card";
import { Notice } from "@/components/ui/notice";
import { Progress } from "@/components/ui/progress";
import { SubmitButton } from "@/components/ui/submit-button";
import { canAct } from "@/lib/action-roles";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER } from "@/lib/constants";
import { activeConsultants, specialtiesByConsultant } from "@/lib/consultant-specialties";
import { bookableSpecialties } from "@/lib/specialties";
import { awaitingAppointmentsToday, describeVisit, openVisitsToday } from "@/lib/open-visits";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { AppointmentBadge, ChoiceChips, FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";

export const dynamic = "force-dynamic";

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

/** "Star Health · TPA, 10% patient co-pay": a payer as the select lists it. */
function payerLabel(x: { name: string; type: string; copayPercent: number }): string {
  return `${x.name} · ${
    x.type === "cash" ? "patient pays in full" : `${PAYER_TYPE_LABEL[x.type]}, ${x.copayPercent}% patient co-pay`
  }`;
}

/**
 * Step 3 — department, then consultant, then who is paying.
 *
 * The department switch is a link that rewrites `?department=`; the consultant
 * list is re-queried on the server. No client state, so the back button and a
 * copied URL both land exactly where the clerk was.
 *
 * The three steps read top to bottom, each a panel titled with its basis
 * beside it (Panel `note`). The middle one is the decision that actually
 * matters (who the patient sees, and how full that consultant's list already
 * is), so it is the panel with the most room. No page breadcrumb: the app
 * header carries the one breadcrumb, and Back to Patient Record in the page
 * header returns to the record.
 */

export default async function BookOpdPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    department?: string;
    /** Back from a refused booking: what was chosen, kept. */
    consultantId?: string;
    payerId?: string;
    /** Refused: this open visit is with the same consultant. */
    openVisit?: string;
    /** Refused: this appointment today is with the same consultant. */
    appointment?: string;
    /** Held back: a visit with another consultant is open; confirm a second one. */
    confirmSecond?: string;
  }>;
}) {
  const user = await requirePageAccess();
  const { id } = await params;
  const sp = await searchParams;
  const { department } = sp;

  const patientId = parseId(id);
  if (!patientId) notFound();

  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  // Roles that can open the register (a doctor, billing) reach this address
  // too, but only the front desk books. Say so instead of showing a form the
  // server would refuse.
  if (!canAct(user.role, "bookOpdVisit")) {
    return (
      <>
        <PageHeader title="Book OPD Visit" />
        <PatientHeader patient={p} />
        <Panel>
          <EmptyState
            icon={<CalendarPlus strokeWidth={1.5} />}
            title="OPD visits are booked at the front desk"
            message={`Your role can view ${p.name}'s record but cannot book a visit. Ask the front desk to book the OPD visit and the patient will join today's queue.`}
            action={
              <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
                Back to Patient Record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  // How many consultants sit behind each department tab, so the clerk can see
  // the choice is real before spending a click on it. A consultant counts in
  // every active specialty they practise (0020); an inactive consultant in none.
  const active = await activeConsultants();
  const practised = await specialtiesByConsultant(active);
  const perDept = new Map<string, number>();
  for (const c of active) for (const d of practised.get(c.id) ?? []) perDept.set(d, (perDept.get(d) ?? 0) + 1);
  // Active specialties with at least one consultant, in master order.
  const departments = await bookableSpecialties([...perDept.keys()].map((d) => ({ department: d })));

  const selected = departments.find((d) => d === department) ?? departments[0];
  if (!selected) {
    return (
      <>
        <PageHeader title="Book OPD Visit" />
        <PatientHeader patient={p} />
        <Panel>
          <EmptyState
            icon={<CalendarPlus strokeWidth={1.5} />}
            title="No consultant to book with"
            message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
            action={
              <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
                Back to Patient Record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  // The active consultants who practise this specialty, primary or additional.
  const doctors = active.filter((c) => (practised.get(c.id) ?? []).includes(selected));

  const payers = await db.select().from(payer).orderBy(asc(payer.id));
  // Cash is the default: most walk-ins at the counter pay themselves.
  const defaultPayer = payers.find((x) => x.type === "cash") ?? payers[0];

  // How many patients each consultant already has on today's list — the one
  // number that actually decides who the clerk books. A visit closed without a
  // consultation is on nobody's list.
  const now = new Date();
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const loadToday = new Map<number, number>();
  for (const r of (await db
      .select({ consultantId: encounter.consultantId, n: sql<number>`count(*)::int` })
      .from(encounter)
      .where(
        and(
          eq(encounter.type, "opd"),
          gte(encounter.startedAt, dayStart),
          lt(encounter.startedAt, dayEnd),
          notInArray(encounter.status, CLOSED_VISIT_STATUSES)
        )
      )
      .groupBy(encounter.consultantId))) {
    loadToday.set(r.consultantId, r.n);
  }

  const busiest = Math.max(1, ...doctors.map((c) => loadToday.get(c.id) ?? 0));
  const deptLoad = doctors.reduce((n, c) => n + (loadToday.get(c.id) ?? 0), 0);

  // Same-day visits (owner decision, see @/lib/open-visits): the visits this
  // patient already has open today, and today's appointments still waiting.
  const [openVisits, appointmentsToday] = await Promise.all([
    openVisitsToday(p.id, db, now),
    awaitingAppointmentsToday(p.id, db, now),
  ]);
  const canArrive = canAct(user.role, "markArrived");
  const appointmentWith = new Map(appointmentsToday.map((a) => [a.consultantId, a]));

  // Back from a refused booking: the consultant and payer chosen come back
  // selected. A consultant the patient has an appointment with today is not
  // offered for a walk-in (bookOpdVisit refuses it): that appointment is marked
  // arrived instead, so it is never the one selected.
  const walkInWith = (c: { id: number }) => !appointmentWith.has(c.id);
  const chosenConsultant =
    doctors.find((c) => String(c.id) === sp.consultantId && walkInWith(c)) ?? doctors.find(walkInWith);
  const chosenPayer = payers.find((x) => String(x.id) === sp.payerId) ?? defaultPayer;

  // Refused: the visit still open with the consultant that was chosen.
  const refusedBy = openVisits.find((v) => String(v.id) === sp.openVisit);
  // Refused: today's appointment with the consultant that was chosen.
  const refusedForAppointment = appointmentsToday.find((a) => String(a.id) === sp.appointment);
  // Held back for confirmation: the open visits with other consultants. Not
  // shown when one with the chosen consultant is open (that is refused anyway).
  const othersOpen =
    sp.confirmSecond === "1" && chosenConsultant && !openVisits.some((v) => v.consultantId === chosenConsultant.id)
      ? openVisits.filter((v) => v.consultantId !== chosenConsultant.id)
      : [];

  return (
    <>
      <PageHeader
        title="Book OPD Visit"
        subtitle={`Out-patient department · ${fmtDate(now)}`}
        actions={
          <BackLink href={`/patients/${p.id}`}>Back to Patient Record</BackLink>
        }
      />

      <PatientHeader patient={p} />

      {/* An inpatient right now: warned, not refused (owner roadmap P0-13). */}
      <InpatientNotice
        patientId={p.id}
        patientName={p.name}
        consequence="A walk-in visit booked here, or an appointment marked arrived, opens a separate OPD visit beside the inpatient stay. Check with the ward before sending the patient to the clinic."
        className="mb-[20px]"
      />

      {/* ── Today's appointment ─────────────────────────────────────────────
          A patient with an appointment today reports for it: arrival opens
          (or joins) the visit with that consultant. Shown first so the desk
          does not book a walk-in visit beside it. */}
      {appointmentsToday.length > 0 && (
        <Panel
          className="mb-[20px]"
          bodyClassName="p-0"
          title={appointmentsToday.length === 1 ? "Appointment today" : "Appointments today"}
        >
          <ul className="divide-y divide-line">
            {appointmentsToday.map((a) => (
              <li
                key={a.id}
                className="flex flex-col gap-[14px] px-gutter-sm py-[16px] sm:px-gutter lg:flex-row lg:items-end lg:justify-between"
              >
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] text-body text-ink">
                    <span className="inline-flex items-center gap-[6px] font-semibold tnum">
                      <CalendarCheck size={15} strokeWidth={2} aria-hidden className="shrink-0 text-ink-3" />
                      {fmtTime(a.slotAt)}
                    </span>
                    {/* One run of text, the dot held to the name by a no-break
                        space: on a phone the department wraps under it, never
                        a line that starts with the dot. */}
                    <span>
                      with {a.consultantName}
                      <span className="text-ink-3">{" "}· {a.department}</span>
                    </span>
                    <AppointmentBadge status={a.status} />
                  </p>
                  <p className="mt-[4px] text-label text-ink-3">
                    {canArrive
                      ? `${p.name} is booked with ${a.consultantName} today. Mark the appointment arrived rather than booking a walk-in visit with ${a.consultantName}.`
                      : `${p.name} is booked with ${a.consultantName} today. The front desk marks the appointment arrived.`}
                  </p>
                  <CardLink href={`/appointments/${a.id}`} className="-ml-[8px] mt-[2px]">
                    Open appointment
                  </CardLink>
                </div>
                {canArrive && (
                  <form action={markArrived} className="flex flex-col gap-[8px] md:flex-row md:items-end">
                    <input type="hidden" name="appointmentId" value={a.id} />
                    <label className="block min-w-0 md:w-[300px]">
                      <span className="mb-[6px] block text-label font-medium text-ink-2">Arrival billed to</span>
                      {/* No payer is chosen for the clerk (UI-B2-PREFILL, UI-14). */}
                      <Select name="payerId" required defaultValue="">
                        <option value="" disabled>
                          Choose a payer…
                        </option>
                        {payers.map((x) => (
                          <option key={x.id} value={x.id}>
                            {payerLabel(x)}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <SubmitButton
                      variant="secondary"
                      className="shrink-0"
                      aria-label={`Mark arrived for the ${fmtTime(a.slotAt)} appointment with ${a.consultantName}`}
                    >
                      <LogIn size={15} strokeWidth={2} aria-hidden />
                      Mark Arrived
                    </SubmitButton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <form action={bookOpdVisit}>
        {/* Pressing Enter submits the form's first submit button. Keep that the
            plain booking (which asks again about another open visit), never the
            "Book second visit" confirmation in the warning below. */}
        <SubmitButton unstyled tabIndex={-1} aria-hidden="true" className="sr-only" disabled={!chosenConsultant}>
          Book OPD Visit
        </SubmitButton>
        {/* The specialty this visit is filed under: the tab chosen, which bookOpdVisit
            accepts only when the chosen consultant practises it (0020). */}
        <input type="hidden" name="patientId" value={p.id} />
        <input type="hidden" name="department" value={selected} />

        {/* Refused: a visit with the same consultant is already open today. */}
        {refusedBy && (
          <Notice
            tone="critical"
            role="alert"
            className="mb-[20px]"
            title={
              <>
                Not booked: {p.name} is already in today&rsquo;s queue with {refusedBy.consultantName}
              </>
            }
          >
            <p className="mt-[2px]">
              Open visit: {describeVisit(refusedBy)}. A second visit with the same consultant is not opened, so
              nothing was booked.
            </p>
          </Notice>
        )}

        {/* Refused: the patient has an appointment today with the consultant chosen. */}
        {refusedForAppointment && !refusedBy && (
          <Notice
            tone="critical"
            role="alert"
            className="mb-[20px]"
            title={
              <>
                Not booked: {p.name} has a {fmtTime(refusedForAppointment.slotAt)} appointment with{" "}
                {refusedForAppointment.consultantName} today
              </>
            }
          >
            <p className="mt-[2px]">
              A walk-in visit with the same consultant is not booked beside it, so nothing was booked. Mark the
              appointment arrived instead; arrival opens the visit and keeps the appointment on record.
            </p>
          </Notice>
        )}

        {/* Held back: a visit with another consultant is open today. Booking a
            second one needs the clerk's explicit confirmation. */}
        {othersOpen.length > 0 && chosenConsultant && (
          <Notice
            tone="warn"
            role="alert"
            className="mb-[20px]"
            title={<>{p.name} already has an open visit today</>}
            actions={
              <>
                {/* The visits this warning named: the confirmation holds only while
                    they are still the only ones open. */}
                <input type="hidden" name="acknowledgedVisits" value={othersOpen.map((v) => v.id).join(",")} />
                <SubmitButton name="confirmSecondVisit" value="1">
                  Book Second Visit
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
              Nothing has been booked yet. Book a second visit with {chosenConsultant.name} only if the patient
              is to be seen in both clinics today.
            </p>
          </Notice>
        )}

        {/* ── Department ───────────────────────────────────────────────────
            Links, not client state — the URL is the selection, so back and a
            pasted link both land on the same list of consultants. The count is
            how many consultants sit behind each chip (supplementary: each link
            is named for the department alone). */}
        <Panel title="Department" className="mb-[20px]">
          <ChoiceChips
            items={departments.map((d) => ({
              href: `/patients/${p.id}/book-opd?department=${encodeURIComponent(d)}`,
              label: d,
              current: d === selected,
              count: perDept.get(d) ?? 0,
            }))}
          />
        </Panel>

        {/* ── Consultant ───────────────────────────────────────────────────── */}
        <Panel
          title="Consultant"
          note={selected}
          bodyClassName="p-0"
          className="mb-[20px]"
          actions={
            <span className="text-label text-ink-3 tnum">
              On duty {fmtDate(now)} · {deptLoad} booked in this department today
            </span>
          }
        >
          <Table>
            <THead>
              <tr>
                <TH className="w-[44px]" />
                <TH className="sm:min-w-[160px]">Consultant</TH>
                <TH className="max-sm:hidden">Qualification</TH>
                <TH className="w-[1%] max-sm:hidden">Reg. No.</TH>
                <TH className="w-[1%]" numeric>
                  {/* Two lines on a phone, so the column stays narrow. */}
                  <span className="max-sm:whitespace-normal">Booked Today</span>
                </TH>
              </tr>
            </THead>
            <TBody>
              {doctors.map((c) => {
                const inputId = `consultant-${c.id}`;
                const booked = loadToday.get(c.id) ?? 0;
                // Booked with this consultant today: not offered for a walk-in.
                const hasAppointment = appointmentWith.has(c.id);
                return (
                  // The whole row is the control: every cell is a <label> for
                  // the radio, and the checked row takes the accent ground plus
                  // a left marker so the selection is unmistakable. The labels
                  // are at least 48px tall, never exactly: a qualification that
                  // wraps on a tablet grows its row instead of running over the next.
                  <TR
                    key={c.id}
                    clickable={!hasAppointment}
                    className={cn("relative has-[:checked]:bg-accent-soft", hasAppointment && "[&_label]:cursor-default")}
                  >
                    <TD className="relative pr-0">
                      <input
                        id={inputId}
                        type="radio"
                        name="consultantId"
                        value={c.id}
                        required
                        disabled={hasAppointment}
                        defaultChecked={c.id === chosenConsultant?.id}
                        className="peer h-[16px] w-[16px] accent-accent align-middle"
                      />
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 hidden w-[3px] bg-accent peer-checked:block"
                      />
                    </TD>
                    <TD className="p-0">
                      <label htmlFor={inputId} className="flex min-h-[48px] cursor-pointer items-center py-[6px] gap-[10px] px-[10px]">
                        {/* Only a path on this site is ever fetched (@/lib/asset-path), whatever is stored. */}
                        {c.photoUrl && isSiteAssetPath(c.photoUrl) ? (
                          // Decorative — the consultant's name is right beside it.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.photoUrl}
                            alt=""
                            width={32}
                            height={32}
                            className="h-[32px] w-[32px] shrink-0 rounded-full ring-1 ring-line-2"
                          />
                        ) : null}
                        {/* On a phone the qualification and reg. no. sit under the name (their columns step
                            aside), so the table never scrolls sideways; a long name wraps. */}
                        <span className="min-w-0 whitespace-normal break-words">
                          <span className="block text-body font-semibold text-ink">{c.name}</span>
                          <span className="block text-label text-ink-2 sm:hidden">{c.qualification}</span>
                          <span className="block font-mono text-label tnum text-ink-3 sm:hidden">{c.regNo}</span>
                          {/* Booked with this consultant today: arrive the appointment (above) instead. The badge
                              sits under the name, never beside it, so it adds no width to the column and the table
                              stays inside its box on a phone and at 1024 with the rail kept open (screen fixes). */}
                          {hasAppointment && (
                            <span className="mt-[4px] flex">
                              <Badge tone="neutral">Appointment {fmtTime(appointmentWith.get(c.id)!.slotAt)}</Badge>
                            </span>
                          )}
                        </span>
                      </label>
                    </TD>
                    <TD className="p-0 max-sm:hidden">
                      <label htmlFor={inputId} className="flex min-h-[48px] cursor-pointer items-center whitespace-normal py-[6px] px-[10px] text-ink-2">
                        {c.qualification}
                      </label>
                    </TD>
                    <TD className="p-0 max-sm:hidden">
                      <label
                        htmlFor={inputId}
                        className="flex min-h-[48px] cursor-pointer items-center whitespace-nowrap py-[6px] px-[10px] font-mono text-label tnum text-ink-2"
                      >
                        {c.regNo}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex min-h-[48px] cursor-pointer items-center py-[6px] justify-end gap-[10px] pl-[10px] pr-gutter-sm sm:pr-gutter"
                      >
                        {/* Relative load, so a full list is visible without
                            reading the number. Neutral by design — the accent
                            belongs to the selection, not to a measure. The
                            number beside it says it in words. */}
                        <span aria-hidden className="w-[56px] max-sm:hidden">
                          <Progress
                            size="sm"
                            total={busiest}
                            segments={[{ value: booked, tone: "neutral", label: "booked" }]}
                          />
                        </span>
                        <span className="w-[20px] text-right text-body-sm font-medium tnum text-ink">{booked}</span>
                      </label>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Panel>

        {/* ── Payer ────────────────────────────────────────────────────────── */}
        <Panel title="Payer" className="mb-[20px]">
          <FieldGrid>
            <Field
              label="Billed to"
              required
              span={6}
              hint="Every charge on this encounter splits against this payer. Set it now; it is not asked again at the billing counter."
            >
              <Select name="payerId" required defaultValue={String(chosenPayer.id)}>
                {payers.map((x) => (
                  <option key={x.id} value={x.id}>
                    {payerLabel(x)}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldGrid>
        </Panel>

        <FormFooter
          action={
            <SubmitButton size="lg" disabled={!chosenConsultant}>
              <CalendarPlus size={15} strokeWidth={2} />
              Book OPD Visit
            </SubmitButton>
          }
        >
          <p>
            The visit joins today&rsquo;s OPD queue as{" "}
            <span className="font-semibold text-ink">
              {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
            </span>{" "}
            and moves forward from there.
          </p>
        </FormFooter>
      </form>
    </>
  );
}
