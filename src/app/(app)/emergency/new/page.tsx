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
import { fmtDateTime } from "@/lib/utils";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { InpatientNotice } from "@/components/inpatient-notice";
import { FormFooter, PatientPicker } from "@/components/scheduling-ui";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { aiOffered } from "@/lib/ai/server";
import { AiTriage } from "@/components/ai-assist";
import { readCasualtyComplaint } from "@/lib/casualty-draft";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { HeadingFacts } from "@/components/heading-facts";
import { BackLink } from "@/components/back-link";
import { AcuityChoice } from "../_components/intake-ui";
import {
  ArrivalSentence,
  ReceivingConsultantChoice,
  ReceivingConsultantPanel,
  type Receiver,
} from "../_components/receiving-consultant";

export const dynamic = "force-dynamic";

/**
 * Triage intake at the casualty door (§5.3). Identify the patient, set the
 * acuity, record what brought them in — and, in the same submit, open the OPD
 * encounter with its payer so the arrival is billable from the first minute.
 *
 * Acuity comes before everything a clerk would normally ask, because on a bad
 * afternoon it is the only field that will get filled properly.
 *
 * The receiving consultant is chosen on the page, without a reload (D-35,
 * owner decision C): every consultant who can receive the patient is a radio
 * input of this form, the department chips only narrow the list, so the acuity
 * and the complaint already entered are never lost and nothing typed goes into
 * an address. Nothing consequential is pre-selected: no acuity, no consultant
 * and no arrival mode until someone chooses (CR-P1; registerCasualtyArrival
 * refuses an arrival mode not on the list). Back from a refused arrival, the
 * acuity and the consultant it carried are chosen again. The payer default is
 * unchanged (the owner's choice is still open).
 *
 * Layout: the page header (no page breadcrumb: the app header carries the one
 * breadcrumb), the patient, then one panel per step titled with its basis
 * beside it (Triage, Receiving Consultant, Payer) and the footer with Register
 * Arrival.
 */

const PAYER_TYPE_LABEL: Record<string, string> = {
  cash: "Self-paying",
  tpa: "TPA",
  corporate: "Corporate",
};

/**
 * The casualty quick registration: the ordinary Register Patient form, which
 * here lets the Aadhaar number wait (emergency care is never held up for it,
 * owner 24 Nov 2026) and returns to this intake with the new patient chosen.
 */
const CASUALTY_REGISTER = "/patients/new?casualty=1";

export default async function CasualtyIntakePage({
  searchParams,
}: {
  searchParams: Promise<{
    patientId?: string;
    q?: string;
    consultantId?: string;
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
  // AI triage suggestion (nurse; a suggestion only, the nurse chooses the level).
  const aiTriage = await aiOffered(user.role, "triage");

  const now = new Date();
  const q = (sp.q ?? "").trim();
  // Back from a refused arrival: the complaint typed comes from a short-lived
  // cookie, never the URL (HMIS-106, D-21), and only for the same patient.
  const complaint = (sp.refused ? await readCasualtyComplaint(parseId(sp.patientId) ?? 0) : "").trim();

  // Active consultants only (0020): an inactive one receives no new arrival.
  const doctors = await db.select().from(consultant).where(eq(consultant.active, true)).orderBy(asc(consultant.name));
  // Active specialties that have someone to receive the patient.
  const departments = await bookableSpecialties(doctors);
  // Everyone who can receive the patient, by department in the master's order.
  // Not a consultant in a deactivated specialty (registerCasualtyArrival refuses them too).
  const receivers: Receiver[] = departments.flatMap((d) =>
    doctors
      .filter((c) => c.department === d)
      .map((c) => ({ id: c.id, name: c.name, qualification: c.qualification, department: c.department }))
  );
  // Nobody is chosen for the clerk (D-35): only a consultant the page was sent
  // back with (a refused arrival, or the picker's links carrying it) is chosen again.
  const byId = receivers.find((c) => String(c.id) === (sp.consultantId ?? ""));
  // The page's one way back (D20), the header's first action, the same element
  // whether the form or the no-consultant notice is shown.
  const back = (
    <BackLink href="/emergency" className="w-full sm:w-auto">
      Back to Board
    </BackLink>
  );
  if (receivers.length === 0) {
    return (
      <>
        {/* One way back, as on the form itself: the header's Back to Board, not a second button below. */}
        <PageHeader title="Casualty Arrival" actions={back} />
        <Panel>
          <EmptyState
            icon={<Siren strokeWidth={1.5} />}
            title="No consultant to receive the patient"
            message="No active specialty has a consultant yet. An administrator adds them in Masters, under Specialties and Consultants."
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
    consultantId: byId?.id,
    level,
    // Never the complaint itself. Back from a refusal with a complaint kept,
    // the picker's links say so, and the page reads it again from the cookie
    // (a department or consultant chosen after the refusal never reloads the
    // page, D-35, so the complaint stays in its box).
    refused: complaint ? 1 : undefined,
    patientId: selectedPatient?.id,
  };

  return (
    <>
      <PageHeader
        title="Casualty Arrival"
        subtitle={<HeadingFacts facts={["Emergency department", `triaged ${fmtDateTime(now)}`]} />}
        actions={back}
      />

      {!selectedPatient ? (
        <PatientPicker
          step={1}
          path="/emergency/new"
          carry={carry}
          q={q}
          note="· identify the arrival before triaging"
          canRegister={canRegister}
          registerHref={CASUALTY_REGISTER}
        />
      ) : (
        <form action={registerCasualtyArrival}>
          <SubmissionToken />

          <PatientPicker
            step={1}
            path="/emergency/new"
            carry={carry}
            q={q}
            selected={selectedPatient}
            canRegister={canRegister}
          registerHref={CASUALTY_REGISTER}
          />

          {/* An inpatient right now: warned, not refused (owner roadmap P0-13). */}
          <InpatientNotice
            patientId={selectedPatient.id}
            patientName={selectedPatient.name}
            className="mb-[20px]"
            consequence="Registering this arrival opens a separate casualty visit beside the inpatient stay. Check with the ward that this is a new presentation before triaging."
          />

          {/* ── Triage ──────────────────────────────────────────────────── */}
          <Panel className="mb-[20px]" title="Triage" note="acuity decides the board order">
            <AcuityChoice chosen={level} />

            <FieldGrid className="mt-[20px]">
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
                {/* No default (CR-P1): a clerk who skips it is asked, never recorded as a walk-in. */}
                <Select name="arrivalMode" required defaultValue="">
                  <option value="" disabled>
                    Choose how the patient arrived…
                  </option>
                  {ARRIVAL_MODES.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
            {aiTriage && <AiTriage />}
          </Panel>

          {/* The consultant is chosen on the page (D-35): the panel and the closing
              sentence share the choice; the payer step stays between them. */}
          <ReceivingConsultantChoice receivers={receivers} initialId={byId?.id}>
            {/* ── Receiving consultant ───────────────────────────────────── */}
            <ReceivingConsultantPanel departments={departments} receivers={receivers} />

            {/* ── Payer ──────────────────────────────────────────────────── */}
            <Panel className="mb-[20px]" title="Payer">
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

            <FormFooter
              action={
                <SubmitButton size="lg" className="w-full sm:w-auto">
                  <Siren size={15} strokeWidth={2} />
                  Register Arrival
                </SubmitButton>
              }
            >
              <ArrivalSentence
                patientName={selectedPatient.name}
                status={ENCOUNTER_STATUS[ENCOUNTER_STATUS_ORDER[0]]}
              />
            </FormFooter>
          </ReceivingConsultantChoice>
        </form>
      )}
    </>
  );
}
