import Link from "next/link";
import { AlertTriangle, UserPlus } from "lucide-react";
import { eq, sql } from "drizzle-orm";
import { db, patient, first } from "@/lib/db";
import { registerPatient } from "@/app/actions/patients";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Field, FieldGrid, FormSection, Input, Select, Textarea } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { BLOOD_GROUPS, SEXES } from "@/lib/constants";
import { formatUhid } from "@/lib/numbering";
import { SEX_LABEL, ageSex } from "@/lib/utils";
import { readRegistrationDraft } from "@/lib/registration-draft";
import { REGISTRATION_CONSENT } from "@/lib/consent";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";



/**
 * The number `registerPatient` will most likely allocate, read without taking
 * it: the patient id sequence's next value, skipping any UHID already in use
 * (as the action does). Another counter saving first can still take it, which
 * is why the panel calls it the expected number, not a reserved one. The year
 * is this year in India time, as the action takes it from the moment of saving
 * (a save after midnight on 31 December carries the new year).
 */
async function nextUhid(): Promise<string> {
  const { rows } = await db.execute<{ n: number }>(
    sql`select coalesce(pg_sequence_last_value(pg_get_serial_sequence('patient', 'id')::regclass), 0)::int + 1 as n`
  );
  let serial = Number(rows[0]?.n) || 1;
  const now = new Date();
  const format = (n: number) => formatUhid(n, now);
  while ((await db.select({ id: patient.id }).from(patient).where(eq(patient.uhid, format(serial))).then(first))) {
    serial += 1;
  }
  return format(serial);
}

/**
 * Step 2 — front-desk registration. Validation is the browser's `required` and
 * nothing else: a clerk with a queue at the counter does not want a form that
 * argues with them. Saving allocates the UHID and lands on the profile.
 *
 * The form is grouped the way the counter asks the questions — who they are,
 * how to reach them, what must be flagged on every clinical screen after this.
 */
export default async function NewPatientPage({
  searchParams,
}: {
  searchParams: Promise<{ duplicate?: string; consent?: string }>;
}) {
  await requirePageAccess();
  const uhid = await nextUhid();
  const sp = await searchParams;

  // Back from a save that stopped on a likely duplicate: show the match and put
  // what the clerk typed back into the form.
  const duplicateId = parseId(sp.duplicate);
  const match = duplicateId
    ? await db
        .select({ id: patient.id, uhid: patient.uhid, name: patient.name, age: patient.age, sex: patient.sex, phone: patient.phone })
        .from(patient)
        .where(eq(patient.id, duplicateId))
        .then(first)
    : undefined;
  // Back from a save refused because the consent box was not ticked: the same
  // values come back, the box stays unticked, and the reason is shown by it.
  const consentRefused = !match && sp.consent === "required";
  const draft = match || consentRefused ? await readRegistrationDraft() : null;
  // The box is never ticked for the clerk. The one exception is their own tick
  // on the submission the duplicate warning held back, which is put back so
  // "Register as a new patient" sends what they confirmed.
  const consentTicked = !!match && draft?.consent === true;

  return (
    <>
      <PageHeader
        title="Register Patient"
        subtitle="A UHID is allocated on save and stays with the patient for life"
        breadcrumb={
          <Link href="/patients" className="hover:text-accent hover:underline">
            Patients
          </Link>
        }
      />

      <form action={registerPatient}>
        {/* Sent twice (either button), the form registers one patient. */}
        <SubmissionToken />
        {/* Pressing Enter submits the form's first submit button. Keep that the
            plain save (which asks again about a likely duplicate), never the
            "Register as a new patient" confirmation in the warning below. */}
        <SubmitButton unstyled tabIndex={-1} aria-hidden="true" className="sr-only">
          Register Patient
        </SubmitButton>
        {match && (
          <div
            role="alert"
            className="mb-[16px] flex flex-col gap-[12px] rounded-[12px] border border-warn-border bg-warn-soft px-[16px] py-[14px] sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="flex min-w-0 items-start gap-[10px]">
              <AlertTriangle size={18} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0 text-warn" />
              <div className="min-w-0">
                <p className="text-[13.5px] font-semibold text-ink">This patient may already be registered</p>
                <p className="mt-[2px] text-[13px] leading-[19px] text-ink-2">
                  {match.name} ({match.uhid}), {ageSex(match.age, match.sex)}, mobile {match.phone}, has the same name
                  and mobile number. Open that record, or register a new patient if this is a different person.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-[8px]">
              <Link href={`/patients/${match.id}`} className={buttonVariants({ variant: "secondary" })}>
                Open {match.uhid}
              </Link>
              <SubmitButton name="confirmDuplicate" value="1">
                Register as a new patient
              </SubmitButton>
            </div>
          </div>
        )}
        <div className="grid grid-cols-12 items-start gap-4">
          <div className="col-span-12 xl:col-span-8">
            <Panel bodyClassName="p-[20px]">
              <FormSection title="Patient Identity">
                <FieldGrid>
                  <Field label="Full Name" required span={7}>
                    <Input
                      name="name"
                      required
                      autoFocus={!consentRefused}
                      defaultValue={draft?.name}
                      autoComplete="off"
                      placeholder="e.g. Lakshmi Narayana Reddy"
                    />
                  </Field>
                  <Field label="Age" required span={2}>
                    <Input
                      name="age"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      max={120}
                      required
                      defaultValue={draft?.age}
                      placeholder="Years"
                    />
                  </Field>
                  <Field label="Sex" required span={3}>
                    <Select name="sex" required defaultValue={draft?.sex ?? ""}>
                      <option value="" disabled>
                        Select
                      </option>
                      {SEXES.map((s) => (
                        <option key={s} value={s}>
                          {SEX_LABEL[s]}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </FieldGrid>
              </FormSection>

              <FormSection title="Contact">
                <FieldGrid>
                  <Field
                    label="Mobile Number"
                    required
                    span={4}
                    hint="Used to reach the patient about reports and follow-up."
                  >
                    <Input
                      name="phone"
                      type="tel"
                      inputMode="tel"
                      required
                      defaultValue={draft?.phone}
                      autoComplete="off"
                      placeholder="e.g. 98490 12345"
                    />
                  </Field>
                  <Field label="Address" required span={8}>
                    <Textarea
                      name="address"
                      required
                      defaultValue={draft?.address}
                      rows={2}
                      placeholder="e.g. Plot 42, Vivekananda Nagar, Mill Road, Pune 500072"
                    />
                  </Field>
                </FieldGrid>
              </FormSection>

              <FormSection title="Clinical Flags">
                <FieldGrid>
                  <Field label="Blood Group" span={3}>
                    <Select name="bloodGroup" defaultValue={draft?.bloodGroup ?? ""}>
                      <option value="">Not recorded</option>
                      {BLOOD_GROUPS.map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field
                    label="Known Allergies"
                    span={9}
                    hint="Shown in red on every clinical screen this patient appears on. Leave blank if none are known."
                  >
                    <Input
                      name="allergies"
                      autoComplete="off"
                      defaultValue={draft?.allergies}
                      placeholder="e.g. Penicillin, Sulpha drugs"
                    />
                  </Field>
                </FieldGrid>
              </FormSection>

              {/* Required and never pre-ticked: the clerk confirms it for each
                  registration. The value is the wording's version id, which
                  the server records with the wording itself. */}
              <FormSection title="Consent">
                {consentRefused && (
                  <p
                    id="consent-error"
                    role="alert"
                    className="mb-[12px] flex items-start gap-[8px] rounded-[8px] border border-critical-border bg-critical-soft px-[12px] py-[10px] text-[13px] leading-[19px] text-critical"
                  >
                    <AlertTriangle size={15} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0" />
                    The patient was not registered. Confirm the patient&rsquo;s consent by ticking the box below, then
                    register again.
                  </p>
                )}
                <label className="flex cursor-pointer items-start gap-[12px] rounded-[10px] border border-control-border bg-white p-[16px] hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft">
                  <input
                    type="checkbox"
                    name="consent"
                    value={REGISTRATION_CONSENT.version}
                    required
                    defaultChecked={consentTicked}
                    autoFocus={consentRefused}
                    // Remount on refusal so autoFocus runs: a redirect to ?consent=required
                    // re-renders this input in place, and React ignores a changed autoFocus.
                    key={consentRefused ? "consent-refused" : "consent"}
                    aria-invalid={consentRefused || undefined}
                    aria-describedby={consentRefused ? "consent-error" : undefined}
                    className="mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]"
                  />
                  <span className="text-[13.5px] leading-[20px] text-ink">
                    {REGISTRATION_CONSENT.text}
                    <span className="ml-0.5 text-critical" aria-hidden>
                      *
                    </span>
                  </span>
                </label>
              </FormSection>

              <div className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-3.5">
                <p className="text-[11px] text-ink-3">
                  <span className="text-critical">*</span> Required. Blood group and allergies are
                  optional, but they follow the patient onto every clinical screen.
                </p>
                <SubmitButton size="lg">
                  <UserPlus size={15} strokeWidth={2} />
                  Register Patient
                </SubmitButton>
              </div>
            </Panel>
          </div>

          {/* ── What the save actually does ───────────────────────────────
              The UHID is the one thing a clerk is asked for at every counter
              after this, so the number it is about to allocate is shown before
              they commit rather than discovered afterwards. */}
          <div className="col-span-12 flex flex-col gap-4 xl:col-span-4">
            <Panel title="UHID Allocation" bodyClassName="p-[20px]">
              <div className="microlabel">Expected next number</div>
              <p className="mt-1 text-[19px] font-semibold leading-none tracking-[-0.01em] text-ink tnum">
                {uhid}
              </p>
              <p className="mt-2.5 text-[11.5px] leading-snug text-ink-3">
                Allocated on save, inside the same transaction that writes the record, so two
                counters can never be handed the same number. If another counter saves first, this
                patient gets the next one. The year in the number is the year of registration.
              </p>
            </Panel>

            <Panel title="After Saving" bodyClassName="p-[20px]">
              <ol className="flex flex-col gap-2.5">
                {[
                  "The patient's record opens, with the new UHID and the consent you confirmed on it.",
                  "Book an OPD visit from that record: department, consultant, payer.",
                  "The visit joins today's OPD queue as Waiting.",
                ].map((step, i) => (
                  <li key={step} className="flex gap-2.5">
                    <span className="mt-px flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full bg-surface-2 text-[10px] font-semibold text-ink-2 tnum ring-1 ring-line-2">
                      {i + 1}
                    </span>
                    <span className="text-[11.5px] leading-snug text-ink-2">{step}</span>
                  </li>
                ))}
              </ol>
            </Panel>
          </div>
        </div>
      </form>
    </>
  );
}
