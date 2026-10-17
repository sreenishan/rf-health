import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CalendarCheck, CalendarPlus, LogIn } from "lucide-react";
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
import { SubmitButton } from "@/components/ui/submit-button";
import { canAct } from "@/lib/action-roles";
import { ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER } from "@/lib/constants";
import { bookableSpecialties } from "@/lib/specialties";
import { awaitingAppointmentsToday, describeVisit, openVisitsToday } from "@/lib/open-visits";
import { CLOSED_VISIT_STATUSES } from "@/lib/visit-closure";
import { AppointmentBadge } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { cn, fmtDate, fmtTime } from "@/lib/utils";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";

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
 * The three steps are numbered and read top to bottom. The middle one is the
 * decision that actually matters — who the patient sees, and how full that
 * consultant's list already is — so it is the panel with the most room.
 */

/** Numbered step head. Neutral, not accent: a sequence marker is not an action. */
function StepTitle({ n, label, note }: { n: number; label: string; note?: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold leading-none text-white tnum">
        {n}
      </span>
      <span className="text-[12px] font-semibold tracking-[-0.005em] text-ink">{label}</span>
      {note && <span className="truncate text-[11px] text-ink-3">{note}</span>}
    </span>
  );
}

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
        <PageHeader
          title="Book OPD Visit"
          breadcrumb={
            <>
              <Link href="/patients" className="hover:text-accent hover:underline">
                Patients
              </Link>
              <span className="mx-1.5">/</span>
              <Link href={`/patients/${p.id}`} className="hover:text-accent hover:underline">
                <span className="tnum">{p.uhid}</span>
              </Link>
              <span className="mx-1.5">/</span>
              <span>Book OPD Visit</span>
            </>
          }
        />
        <PatientHeader patient={p} />
        <Panel>
          <EmptyState
            icon={<CalendarPlus strokeWidth={1.5} />}
            title="OPD visits are booked at the front desk"
            message={`Your role can view ${p.name}'s record but cannot book a visit. Ask the front desk to book the OPD visit and the patient will join today's queue.`}
            action={
              <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
                Back to patient record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  // How many consultants sit behind each department tab, so the clerk can see
  // the choice is real before spending a click on it.
  const perDept = new Map<string, number>();
  for (const r of (await db
      .select({ department: consultant.department, n: sql<number>`count(*)::int` })
      .from(consultant)
      .groupBy(consultant.department))) {
    perDept.set(r.department, r.n);
  }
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
                Back to patient record
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  const doctors = await db
      .select()
      .from(consultant)
      .where(eq(consultant.department, selected))
      .orderBy(asc(consultant.name));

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
        breadcrumb={
          <>
            <Link href="/patients" className="hover:text-accent hover:underline">
              Patients
            </Link>
            <span className="mx-1.5">/</span>
            <Link href={`/patients/${p.id}`} className="hover:text-accent hover:underline">
              <span className="tnum">{p.uhid}</span>
            </Link>
            <span className="mx-1.5">/</span>
            <span>Book OPD Visit</span>
          </>
        }
      />

      <PatientHeader patient={p} />

      {/* An inpatient right now: warned, not refused (owner roadmap P0-13). */}
      <InpatientNotice
        patientId={p.id}
        patientName={p.name}
        consequence="A walk-in visit booked here, or an appointment marked arrived, opens a separate OPD visit beside the inpatient stay. Check with the ward before sending the patient to the clinic."
      />

      {/* ── Today's appointment ─────────────────────────────────────────────
          A patient with an appointment today reports for it: arrival opens
          (or joins) the visit with that consultant. Shown first so the desk
          does not book a walk-in visit beside it. */}
      {appointmentsToday.length > 0 && (
        <Panel
          className="mb-4"
          bodyClassName="p-0"
          title={
            <span className="flex items-center gap-[8px] text-[14px] font-semibold text-ink">
              <CalendarCheck size={16} strokeWidth={1.75} className="text-ink-3" aria-hidden />
              {appointmentsToday.length === 1 ? "Appointment today" : "Appointments today"}
            </span>
          }
        >
          <ul className="divide-y divide-line">
            {appointmentsToday.map((a) => (
              <li key={a.id} className="flex flex-col gap-[12px] px-[20px] py-[14px] lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-[8px] gap-y-[4px] text-[13.5px] text-ink">
                    <span className="font-semibold tnum">{fmtTime(a.slotAt)}</span>
                    <span>with {a.consultantName}</span>
                    <span className="text-ink-3">· {a.department}</span>
                    <AppointmentBadge status={a.status} />
                  </p>
                  <p className="mt-[4px] text-[12.5px] leading-[18px] text-ink-3">
                    {canArrive
                      ? `${p.name} is booked with ${a.consultantName} today. Mark the appointment arrived rather than booking a walk-in visit with ${a.consultantName}.`
                      : `${p.name} is booked with ${a.consultantName} today. The front desk marks the appointment arrived.`}
                  </p>
                  <Link href={`/appointments/${a.id}`} className="mt-[4px] inline-block text-[12.5px] font-medium text-accent hover:underline">
                    Open appointment
                  </Link>
                </div>
                {canArrive && (
                  <form action={markArrived} className="flex flex-col gap-[8px] md:flex-row md:items-end">
                    <input type="hidden" name="appointmentId" value={a.id} />
                    <label className="block min-w-0 md:w-[300px]">
                      <span className="mb-[6px] block text-[12.5px] font-medium text-ink-2">Arrival billed to</span>
                      <Select name="payerId" required defaultValue={String(defaultPayer.id)}>
                        {payers.map((x) => (
                          <option key={x.id} value={x.id}>
                            {payerLabel(x)}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <SubmitButton variant="secondary" aria-label={`Mark arrived for the ${fmtTime(a.slotAt)} appointment with ${a.consultantName}`}>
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
        {/* No department field: bookOpdVisit files the visit under the chosen consultant's specialty. */}
        <input type="hidden" name="patientId" value={p.id} />

        {/* Refused: a visit with the same consultant is already open today. */}
        {refusedBy && (
          <div
            role="alert"
            className="mb-[16px] flex items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[16px] py-[14px]"
          >
            <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-critical" />
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-ink">
                Not booked: {p.name} is already in today&rsquo;s queue with {refusedBy.consultantName}
              </p>
              <p className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
                Open visit: {describeVisit(refusedBy)}. A second visit with the same consultant is not opened, so
                nothing was booked.
              </p>
            </div>
          </div>
        )}

        {/* Refused: the patient has an appointment today with the consultant chosen. */}
        {refusedForAppointment && !refusedBy && (
          <div
            role="alert"
            className="mb-[16px] flex items-start gap-[10px] rounded-[12px] border border-critical-border bg-critical-soft px-[16px] py-[14px]"
          >
            <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-critical" />
            <div className="min-w-0">
              <p className="text-[13.5px] font-semibold text-ink">
                Not booked: {p.name} has a {fmtTime(refusedForAppointment.slotAt)} appointment with{" "}
                {refusedForAppointment.consultantName} today
              </p>
              <p className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
                A walk-in visit with the same consultant is not booked beside it, so nothing was booked. Mark the
                appointment arrived instead; arrival opens the visit and keeps the appointment on record.
              </p>
            </div>
          </div>
        )}

        {/* Held back: a visit with another consultant is open today. Booking a
            second one needs the clerk's explicit confirmation. */}
        {othersOpen.length > 0 && chosenConsultant && (
          <div
            role="alert"
            className="mb-[16px] flex flex-col gap-[12px] rounded-[12px] border border-warn-border bg-warn-soft px-[16px] py-[14px] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-[10px]">
              <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-warn" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-ink">
                  {p.name} already has an open visit today
                </p>
                <ul className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
                  {othersOpen.map((v) => (
                    <li key={v.id}>{describeVisit(v)}</li>
                  ))}
                </ul>
                <p className="mt-[4px] text-[13px] leading-[19px] text-ink-2">
                  Nothing has been booked yet. Book a second visit with {chosenConsultant.name} only if the patient
                  is to be seen in both clinics today.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-[8px]">
              {/* The visits this warning named: the confirmation holds only while
                  they are still the only ones open. */}
              <input type="hidden" name="acknowledgedVisits" value={othersOpen.map((v) => v.id).join(",")} />
              <SubmitButton name="confirmSecondVisit" value="1">
                Book second visit
              </SubmitButton>
            </div>
          </div>
        )}

        {/* ── 1 · Department ─────────────────────────────────────────────────
            Links, not client state — the URL is the selection, so back and a
            pasted link both land on the same list of consultants. */}
        <Panel
          title={<StepTitle n={1} label="Department" />}
          className="mb-4"
          bodyClassName="p-[16px]"
        >
          <div className="flex flex-wrap gap-1.5">
            {departments.map((d) => {
              const active = d === selected;
              return (
                <Link
                  key={d}
                  href={`/patients/${p.id}/book-opd?department=${encodeURIComponent(d)}`}
                  aria-current={active ? "true" : undefined}
                  // The consultant count is supplementary: the link is named for
                  // the department alone, so what it announces is what it does.
                  aria-label={d}
                  className={cn(
                    "inline-flex h-9 items-center gap-2 rounded-[5px] border px-3 text-[13px] leading-none",
                    active
                      ? "border-accent bg-accent-soft font-semibold text-accent shadow-[inset_0_0_0_1px_var(--color-accent-border)]"
                      : "border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                  )}
                >
                  {d}
                  <span
                    aria-hidden
                    className={cn(
                      "rounded px-1 py-px text-[10.5px] font-semibold tnum",
                      active ? "bg-white/70 text-accent" : "bg-surface-2 text-ink-3"
                    )}
                  >
                    {perDept.get(d) ?? 0}
                  </span>
                </Link>
              );
            })}
          </div>
        </Panel>

        {/* ── 2 · Consultant ─────────────────────────────────────────────── */}
        <Panel
          title={<StepTitle n={2} label="Consultant" note={`· ${selected}`} />}
          bodyClassName="p-0"
          className="mb-4"
          actions={
            <span className="text-[11px] text-ink-3 tnum">
              On duty {fmtDate(now)} · {deptLoad} booked in this department today
            </span>
          }
        >
          <Table>
            <THead>
              <tr>
                <TH className="w-9" />
                <TH className="w-[240px]">Consultant</TH>
                <TH>Qualification</TH>
                <TH className="w-[140px]">Reg. No.</TH>
                <TH className="w-[164px]" numeric>
                  Booked Today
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
                  // a left marker so the selection is unmistakable.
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
                        className="peer h-3.5 w-3.5 accent-accent align-middle"
                      />
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 hidden w-[3px] bg-accent peer-checked:block"
                      />
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center gap-2.5 px-2.5"
                      >
                        {c.photoUrl ? (
                          // Decorative — the consultant's name is right beside it.
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={c.photoUrl}
                            alt=""
                            width={32}
                            height={32}
                            className="h-8 w-8 shrink-0 rounded-full ring-1 ring-line-2"
                          />
                        ) : null}
                        <span className="min-w-0 truncate text-[13.5px] font-semibold leading-tight tracking-[-0.01em] text-ink">
                          {c.name}
                        </span>
                        {/* Booked with this consultant today: arrive the appointment (above) instead. */}
                        {hasAppointment && (
                          <Badge tone="neutral" className="shrink-0">
                            Appointment {fmtTime(appointmentWith.get(c.id)!.slotAt)}
                          </Badge>
                        )}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center px-2.5 text-ink-2"
                      >
                        {c.qualification}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center px-2.5 text-[12px] tnum text-ink-2"
                      >
                        {c.regNo}
                      </label>
                    </TD>
                    <TD className="p-0">
                      <label
                        htmlFor={inputId}
                        className="flex h-12 cursor-pointer items-center justify-end gap-2.5 px-2.5"
                      >
                        {/* Relative load, so a full list is visible without
                            reading the number. Neutral by design — the accent
                            belongs to the selection, not to a measure. */}
                        <span
                          aria-hidden
                          className="h-1 w-[56px] overflow-hidden rounded-full bg-surface-2"
                        >
                          <span
                            className="block h-full rounded-full bg-ink-3"
                            style={{ width: `${Math.round((booked / busiest) * 100)}%` }}
                          />
                        </span>
                        <span className="w-4 text-right text-[13px] font-medium tnum text-ink">
                          {booked}
                        </span>
                      </label>
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </Panel>

        {/* ── 3 · Payer ──────────────────────────────────────────────────── */}
        <Panel
          title={<StepTitle n={3} label="Payer" />}
          className="mb-4"
          bodyClassName="px-[20px] py-[16px]"
        >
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

        <div className="flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3.5 py-2.5 shadow-[var(--shadow-card)]">
          <p className="text-[11.5px] text-ink-3">
            The visit joins today&rsquo;s OPD queue as{" "}
            <span className="font-semibold text-ink">
              {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
            </span>{" "}
            and moves forward from there.
          </p>
          <SubmitButton size="lg" disabled={!chosenConsultant}>
            <CalendarPlus size={15} strokeWidth={2} />
            Book OPD Visit
          </SubmitButton>
        </div>
      </form>
    </>
  );
}
