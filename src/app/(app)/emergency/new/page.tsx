import Link from "next/link";
import { Siren } from "lucide-react";
import { asc, eq } from "drizzle-orm";
import { consultant, db, patient, payer, first } from "@/lib/db";
import { ensureSeeded } from "@/lib/db/bootstrap";
import { registerCasualtyArrival } from "@/app/actions/scheduling";
import {
  ARRIVAL_MODES,
  ENCOUNTER_STATUS,
  ENCOUNTER_STATUS_ORDER,
  TRIAGE_LEVELS,
} from "@/lib/constants";
import { bookableSpecialties } from "@/lib/specialties";
import { cn, fmtDateTime } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { InpatientNotice } from "@/components/inpatient-notice";
import { withParams } from "../../appointments/_lib/scheduling";
import { PatientPicker, StepTitle } from "../../appointments/_lib/scheduling-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { readCasualtyComplaint } from "@/lib/casualty-draft";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";

export const dynamic = "force-dynamic";

/**
 * Triage intake at the casualty door (§5.3). Identify the patient, set the
 * acuity, record what brought them in — and, in the same submit, open the OPD
 * encounter with its payer so the arrival is billable from the first minute.
 *
 * Acuity comes before everything a clerk would normally ask, because on a bad
 * afternoon it is the only field that will get filled properly.
 */

/** What each acuity commits the department to. Shown on the control itself. */
const ACUITY_NOTE: Record<string, string> = {
  red: "Life-threatening: resuscitation bay, seen without waiting",
  amber: "Urgent: seen ahead of the standard queue",
  green: "Standard: waits for the next free consultant",
};

const ACUITY_CHIP: Record<string, { idle: string; checked: string }> = {
  critical: {
    idle: "border-critical-border bg-critical-soft/50 hover:bg-critical-soft",
    checked: "peer-checked:border-critical peer-checked:bg-critical-soft",
  },
  warn: {
    idle: "border-warn-border bg-warn-soft/50 hover:bg-warn-soft",
    checked: "peer-checked:border-warn peer-checked:bg-warn-soft",
  },
  ok: {
    idle: "border-ok-border bg-ok-soft/50 hover:bg-ok-soft",
    checked: "peer-checked:border-ok peer-checked:bg-ok-soft",
  },
};

const ACUITY_TEXT: Record<string, string> = {
  critical: "text-critical",
  warn: "text-warn",
  ok: "text-ok",
};

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

export default async function CasualtyIntakePage({
  searchParams,
}: {
  searchParams: Promise<{
    patientId?: string;
    q?: string;
    consultantId?: string;
    department?: string;
    level?: string;
    refused?: string;
  }>;
}) {
  const user = await requirePageAccess();
  await ensureSeeded();
  const sp = await searchParams;
  // Nurses open the intake but not registration: the picker offers "Register
  // Patient" only where it opens, and tells anyone else to ask the front desk (CD-1).
  const canRegister = canAccess(user.role, "/patients/new");

  const now = new Date();
  const q = (sp.q ?? "").trim();
  // Back from a refused arrival: the complaint typed comes from a short-lived
  // cookie, never the URL (HMIS-106, D-21), and only for the same patient.
  const complaint = (sp.refused ? await readCasualtyComplaint(parseId(sp.patientId) ?? 0) : "").trim();

  const doctors = await db.select().from(consultant).orderBy(asc(consultant.name));
  // Active specialties that have someone to receive the patient.
  const departments = await bookableSpecialties(doctors);
  // Not a consultant in a deactivated specialty (registerCasualtyArrival refuses them too).
  const byId = doctors.find((c) => String(c.id) === (sp.consultantId ?? "") && departments.includes(c.department));
  const dept = byId
    ? byId.department
    : (departments.find((d) => d === sp.department) ?? departments[0]);
  const inDept = doctors.filter((c) => c.department === dept);
  const chosen = byId ?? inDept[0];
  if (!chosen) {
    return (
      <>
        <PageHeader title="Casualty Arrival" />
        <Panel>
          <EmptyState
            icon={<Siren strokeWidth={1.5} />}
            title="No consultant to receive the patient"
            message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
            action={
              <Link href="/emergency" className={buttonVariants({ variant: "secondary" })}>
                Back to casualty
              </Link>
            }
          />
        </Panel>
      </>
    );
  }

  const selectedPatient = await db
      .select()
      .from(patient)
      .where(eq(patient.id, parseId(sp.patientId) ?? 0)).then(first);

  const level = TRIAGE_LEVELS.find((l) => l.value === sp.level)?.value;

  const payers = await db.select().from(payer).orderBy(asc(payer.id));
  const defaultPayer = payers.find((p) => p.type === "cash") ?? payers[0];

  const carry = {
    consultantId: chosen.id,
    level,
    // Never the complaint itself. Back from a refusal with a complaint kept,
    // the links say so, and the page reads it again from the cookie (a
    // department or consultant chosen after the refusal keeps it, as before).
    refused: complaint ? 1 : undefined,
    patientId: selectedPatient?.id,
  };

  return (
    <>
      <PageHeader
        title="Casualty Arrival"
        subtitle={`Emergency department · triaged ${fmtDateTime(now)}`}
        breadcrumb={
          <>
            <Link href="/emergency" className="hover:text-accent hover:underline">
              Casualty
            </Link>
            <span className="mx-1.5">/</span>
            <span>Register Arrival</span>
          </>
        }
        actions={
          <Link
            href="/emergency"
            className={buttonVariants({ variant: "secondary", size: "md" })}
          >
            Back to board
          </Link>
        }
      />

      {!selectedPatient ? (
        <PatientPicker
          step={1}
          path="/emergency/new"
          carry={carry}
          q={q}
          note="· identify the arrival before triaging"
          canRegister={canRegister}
        />
      ) : (
        <form action={registerCasualtyArrival}>
          <SubmissionToken />
          <input type="hidden" name="consultantId" value={chosen.id} />

          <PatientPicker
            step={1}
            path="/emergency/new"
            carry={carry}
            q={q}
            selected={selectedPatient}
            canRegister={canRegister}
          />

          {/* An inpatient right now: warned, not refused (owner roadmap P0-13). */}
          <InpatientNotice
            patientId={selectedPatient.id}
            patientName={selectedPatient.name}
            consequence="Registering this arrival opens a separate casualty visit beside the inpatient stay. Check with the ward that this is a new presentation before triaging."
          />

          {/* ── 2 · Triage ─────────────────────────────────────────────── */}
          <Panel
            className="mb-4"
            bodyClassName="px-[20px] py-[16px]"
            title={<StepTitle n={2} label="Triage" note="· acuity decides the board order" />}
          >
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {TRIAGE_LEVELS.map((l) => {
                const chip = ACUITY_CHIP[l.tone];
                const [head, tail] = l.label.split(": ");
                return (
                  <label key={l.value} className="min-w-0">
                    <input
                      type="radio"
                      name="level"
                      value={l.value}
                      required
                      defaultChecked={l.value === level}
                      className="peer sr-only"
                    />
                    <span
                      className={cn(
                        "flex h-[54px] cursor-pointer flex-col justify-center rounded-[5px] border px-3",
                        chip.idle,
                        chip.checked,
                        "peer-checked:shadow-[var(--shadow-card)]",
                        "peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent"
                      )}
                    >
                      <span
                        className={cn(
                          "text-[13px] font-semibold leading-tight tracking-[-0.01em]",
                          ACUITY_TEXT[l.tone]
                        )}
                      >
                        {head}: {tail}
                      </span>
                      <span className="mt-0.5 truncate text-[11px] leading-tight text-ink-2">
                        {ACUITY_NOTE[l.value]}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            <FieldGrid className="mt-4">
              <Field
                label="Presenting complaint"
                required
                span={8}
                hint="In the words the patient or the ambulance crew used. This is what the board shows the receiving doctor."
              >
                <Input
                  name="complaint"
                  required
                  maxLength={120}
                  defaultValue={complaint}
                  placeholder="The main complaint, and when it started"
                  className={PROMPT_PLACEHOLDER}
                />
              </Field>
              <Field label="Arrival mode" required span={4}>
                <Select name="arrivalMode" required defaultValue={ARRIVAL_MODES[0]}>
                  {ARRIVAL_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
          </Panel>

          {/* ── 3 · Receiving consultant ───────────────────────────────── */}
          <Panel
            className="mb-4"
            bodyClassName="p-[16px]"
            title={<StepTitle n={3} label="Receiving Consultant" />}
            actions={<span className="text-[11px] text-ink-3">{dept}</span>}
          >
            <div className="mb-2 flex flex-wrap gap-1.5">
              {departments.map((d) => (
                <Link
                  key={d}
                  href={withParams("/emergency/new", {
                    ...carry,
                    consultantId: undefined,
                    department: d,
                    q,
                  })}
                  aria-current={d === dept ? "true" : undefined}
                  className={cn(
                    "inline-flex h-8 items-center rounded-[5px] border px-2.5 text-[12px] leading-none",
                    d === dept
                      ? "border-accent bg-accent-soft font-semibold text-accent"
                      : "border-line-2 bg-white text-ink-2 shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                  )}
                >
                  {d}
                </Link>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {inDept.map((c) => {
                const active = c.id === chosen.id;
                return (
                  <Link
                    key={c.id}
                    href={withParams("/emergency/new", { ...carry, consultantId: c.id, q })}
                    aria-current={active ? "true" : undefined}
                    className={cn(
                      "flex min-w-0 flex-col justify-center rounded-[5px] border px-2.5 py-1.5",
                      active
                        ? "border-accent bg-accent-soft"
                        : "border-line-2 bg-white shadow-[var(--shadow-card)] hover:border-ink-3/40 hover:bg-surface-3"
                    )}
                  >
                    <span
                      className={cn(
                        "truncate text-[12.5px] font-semibold leading-tight tracking-[-0.01em]",
                        active ? "text-accent" : "text-ink"
                      )}
                    >
                      {c.name}
                    </span>
                    <span className="truncate text-[10.5px] leading-tight text-ink-3">
                      {c.qualification}
                    </span>
                  </Link>
                );
              })}
            </div>
          </Panel>

          {/* ── 4 · Payer ──────────────────────────────────────────────── */}
          <Panel
            className="mb-4"
            bodyClassName="px-[20px] py-[16px]"
            title={<StepTitle n={4} label="Payer" />}
          >
            <FieldGrid>
              <Field
                label="Billed to"
                required
                span={6}
                // Promises no payer change: none exists yet (GAP-011, owner
                // decision D-15; the change itself is a later migration batch).
                hint="Casualty charges split against this payer from the first minute. The payer cannot be changed after arrival."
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
            </FieldGrid>
          </Panel>

          <div className="flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3.5 py-2.5 shadow-[var(--shadow-card)]">
            <p className="text-[11.5px] text-ink-3">
              Registering the arrival opens an OPD encounter for{" "}
              <span className="font-semibold text-ink">{selectedPatient.name}</span> under{" "}
              <span className="font-semibold text-ink">{chosen.name}</span> at{" "}
              <span className="font-semibold text-ink">
                {ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
              </span>
              , and places them on the casualty board by acuity.
            </p>
            <SubmitButton size="lg">
              <Siren size={15} strokeWidth={2} />
              Register Arrival
            </SubmitButton>
          </div>
        </form>
      )}
    </>
  );
}
