import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, CheckCircle2, ClipboardList, LogIn, Stethoscope } from "lucide-react";
import { asc, eq } from "drizzle-orm";
import {
  appointment,
  consultant,
  db,
  encounter,
  encounterPayer,
  patient,
  payer,
} from "@/lib/db";
import { markArrived, markSeen } from "@/app/actions/scheduling";
import { APPOINTMENT_STATUS, ENCOUNTER_STATUS, ENCOUNTER_STATUS_ORDER } from "@/lib/constants";
import { fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { StatusBadge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Field, FieldGrid, Select } from "@/components/ui/field";
import { PageHeader, Panel, Stat, StatStrip } from "@/components/ui/panel";
import { ARRIVED, BOOKED, SEEN, isoDate, slotKey, slotLabel, withParams } from "../_lib/scheduling";
import { AppointmentBadge, StepTitle } from "../_lib/scheduling-ui";

export const dynamic = "force-dynamic";

/**
 * One booked slot, and the two moves it can still make: the patient reports to
 * the desk, and the consultation happens. Forward-only — there is no cancel and
 * no reschedule on this screen, by design.
 *
 * Arrival is the hinge of the whole module. It is what opens the OPD encounter
 * the queue, the consulting room and the billing counter all work from, so the
 * payer is asked here, once, and written with the encounter in one transaction.
 */

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

export default async function AppointmentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const appointmentId = Number(id);
  if (!Number.isInteger(appointmentId)) notFound();

  const row = db
    .select({
      appointment,
      patient,
      consultant,
    })
    .from(appointment)
    .innerJoin(patient, eq(appointment.patientId, patient.id))
    .innerJoin(consultant, eq(appointment.consultantId, consultant.id))
    .where(eq(appointment.id, appointmentId))
    .get();
  if (!row) notFound();

  const appt = row.appointment;
  const iso = isoDate(appt.slotAt);

  const visit = appt.encounterId
    ? db
        .select({
          encounter,
          payerName: payer.name,
          payerType: payer.type,
          copayPercent: payer.copayPercent,
        })
        .from(encounter)
        .leftJoin(encounterPayer, eq(encounterPayer.encounterId, encounter.id))
        .leftJoin(payer, eq(encounterPayer.payerId, payer.id))
        .where(eq(encounter.id, appt.encounterId))
        .get()
    : undefined;

  const payers = db.select().from(payer).orderBy(asc(payer.id)).all();
  const defaultPayer = payers.find((p) => p.type === "cash") ?? payers[0];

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

      {/* ── The visit this appointment opened ───────────────────────────────
          Shown the moment arrival is recorded: the encounter is the thing every
          other desk in the hospital now works from. */}
      {visit && (
        <Panel
          className="mb-4"
          bodyClassName="px-[20px] py-[16px]"
          title="OPD Encounter"
          actions={
            <Link href="/opd" className="text-[11px] font-medium text-accent hover:underline">
              Open OPD queue
            </Link>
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
      {appt.status === BOOKED && (
        <Panel
          bodyClassName="px-[20px] py-[16px]"
          title={<StepTitle n={1} label="Arrival" note="· patient reports to the desk" />}
          actions={
            <span className="text-[11px] text-ink-3">
              Slot {slotLabel(slotKey(appt.slotAt))} · {fmtDate(appt.slotAt)}
            </span>
          }
        >
          <form action={markArrived}>
            <input type="hidden" name="appointmentId" value={appt.id} />
            <FieldGrid>
              <Field
                label="Billed to"
                required
                span={6}
                hint="Set once, here. Every charge on this visit splits against this payer. The billing counter never asks again."
              >
                <Select name="payerId" required defaultValue={String(defaultPayer.id)}>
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
                <Button type="submit" size="lg">
                  <LogIn size={15} strokeWidth={2} />
                  Mark Arrived
                </Button>
              </div>
            </FieldGrid>
            <p className="mt-3 border-t border-line pt-2.5 text-[11.5px] text-ink-3">
              Marking arrival opens the OPD encounter for{" "}
              <span className="font-semibold text-ink">{row.patient.name}</span> under{" "}
              <span className="font-semibold text-ink">{row.consultant.name}</span> at{" "}
              <span className="font-semibold text-ink">
                {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
              </span>
              , and puts them on today&rsquo;s queue. Forward only: the slot never returns to{" "}
              {APPOINTMENT_STATUS[BOOKED]}.
            </p>
          </form>
        </Panel>
      )}

      {appt.status === ARRIVED && (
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
              <Link
                href="/opd"
                className={buttonVariants({ variant: "secondary", size: "md" })}
              >
                <ClipboardList size={14} strokeWidth={2} />
                OPD Queue
              </Link>
              <form action={markSeen}>
                <input type="hidden" name="appointmentId" value={appt.id} />
                <Button type="submit" size="md">
                  <Stethoscope size={14} strokeWidth={2} />
                  Mark Seen
                </Button>
              </form>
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
    </>
  );
}
