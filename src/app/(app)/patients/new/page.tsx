import Link from "next/link";
import { AlertTriangle, UserPlus } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, patient, first } from "@/lib/db";
import { registerPatient } from "@/app/actions/patients";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { StatValue } from "@/components/ui/stat";
import { Field, FieldGrid, FormSection, Input, Select, Textarea } from "@/components/ui/field";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { SubmissionToken } from "@/components/submission-token";
import { AllergyInput } from "@/components/allergy-input";
import { BLOOD_GROUPS, SEXES } from "@/lib/constants";
import { expectedUhid } from "@/lib/uhid-allocation";
import { SEX_LABEL, ageSex } from "@/lib/utils";
import { readRegistrationDraft } from "@/lib/registration-draft";
import { REGISTRATION_CONSENT } from "@/lib/consent";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { BackLink } from "@/components/back-link";
import { canAct } from "@/lib/action-roles";
import { AADHAAR_DEMO_WARNING, AADHAAR_MESSAGES, aadhaarRefusal } from "@/lib/aadhaar";
import { isPublicDemo } from "@/lib/deployment";

export const dynamic = "force-dynamic";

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
  searchParams: Promise<{ duplicate?: string; consent?: string; aadhaar?: string; holder?: string; casualty?: string }>;
}) {
  const user = await requirePageAccess();
  const sp = await searchParams;

  // Back from a save that stopped on a likely duplicate: show the match and put
  // what the clerk typed back into the form. Read at the same time as the
  // expected number: one statement each (@/lib/uhid-allocation). The year in
  // the number is this year in India time, as the action takes it from the
  // moment of saving (a save after midnight on 31 December carries the new year).
  const duplicateId = parseId(sp.duplicate);
  // The casualty quick registration (from the casualty intake): the Aadhaar
  // number may be left for later. Only for a role that registers casualty
  // arrivals, as registerPatient checks too.
  const casualty = sp.casualty === "1" && canAct(user.role, "registerCasualtyArrival");
  // Back from a save refused over the Aadhaar number: the reason (a code, never
  // the number) and, for a number already on another patient, that patient.
  const aadhaarError = aadhaarRefusal(sp.aadhaar);
  const holderId = aadhaarError === "duplicate" ? parseId(sp.holder) : null;
  const holder = holderId
    ? await db.select({ id: patient.id, uhid: patient.uhid }).from(patient).where(eq(patient.id, holderId)).then(first)
    : undefined;
  const [uhid, match] = await Promise.all([
    expectedUhid(db, new Date()),
    duplicateId
      ? db
          .select({ id: patient.id, uhid: patient.uhid, name: patient.name, age: patient.age, sex: patient.sex, phone: patient.phone })
          .from(patient)
          .where(eq(patient.id, duplicateId))
          .then(first)
      : undefined,
  ]);
  // Back from a save refused because the consent box was not ticked: the same
  // values come back, the box stays unticked, and the reason is shown by it.
  const consentRefused = !match && sp.consent === "required";
  const draft = match || consentRefused || aadhaarError ? await readRegistrationDraft() : null;
  // The box is never ticked for the clerk. The one exception is their own tick
  // on the submission the duplicate warning held back, which is put back so
  // "Register as a New Patient" sends what they confirmed.
  // The same holds for a save refused over the Aadhaar number: the clerk ticked it on that submission.
  const consentTicked = (!!match || (!!aadhaarError && !consentRefused)) && draft?.consent === true;

  return (
    <>
      {/* No page breadcrumb: the app header carries the one breadcrumb trail,
          and Back to Patients is the way back, as on the booking screens. */}
      <PageHeader
        title="Register Patient"
        subtitle={
          casualty
            ? "Casualty registration: the Aadhaar number may be added later from Edit Details. Saving returns to the casualty arrival."
            : "A UHID is allocated on save and stays with the patient for life"
        }
        actions={
          canAccess(user.role, "/patients") ? (
            <BackLink href="/patients">Back to Patients</BackLink>
          ) : undefined
        }
      />

      <form action={registerPatient}>
        {/* Sent twice (either button), the form registers one patient. */}
        <SubmissionToken />
        {casualty && <input type="hidden" name="casualty" value="1" />}
        {/* Pressing Enter submits the form's first submit button. Keep that the
            plain save (which asks again about a likely duplicate), never the
            "Register as a New Patient" confirmation in the warning below. */}
        <SubmitButton unstyled tabIndex={-1} aria-hidden="true" className="sr-only">
          Register Patient
        </SubmitButton>
        {match && (
          // The shared Notice: the same held-back warning as the booking
          // screens' "already has an open visit today".
          <Notice
            tone="warn"
            role="alert"
            className="mb-[20px]"
            title="This patient may already be registered"
            actions={
              <>
                <Link href={`/patients/${match.id}`} className={buttonVariants({ variant: "secondary" })}>
                  Open {match.uhid}
                </Link>
                <SubmitButton name="confirmDuplicate" value="1">
                  Register as a New Patient
                </SubmitButton>
              </>
            }
          >
            <p className="mt-[2px]">
              {match.name} ({match.uhid}), {ageSex(match.age, match.sex)}, mobile {match.phone}, has the same name and
              mobile number. Open that record, or register a new patient if this is a different person.
            </p>
            <p className="mt-[4px]">
              To register a new patient, type the Aadhaar number again below: it is never kept between saves.
            </p>
          </Notice>
        )}
        <div className="grid grid-cols-12 items-start gap-stack">
          <div className="col-span-12 min-w-0 xl:col-span-8">
            <Panel bodyClassName="p-gutter-sm sm:p-gutter">
              <FormSection title="Patient Identity">
                <FieldGrid>
                  <Field label="Full Name" required span={7}>
                    <Input
                      name="name"
                      required
                      autoFocus={!consentRefused && !aadhaarError}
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
                {/* The Aadhaar number (owner decisions, 24 Nov 2026): required except on the
                    casualty quick registration. Never filled in by the page: a refused save
                    comes back without it, and the clerk types it again. Stored encrypted,
                    shown masked (XXXX XXXX 1234) everywhere after this. */}
                {aadhaarError && (
                  <p
                    id="aadhaar-error"
                    role="alert"
                    data-aadhaar-error={aadhaarError}
                    className="mb-[12px] mt-[12px] flex items-start gap-[8px] rounded-control border border-critical-border bg-critical-soft px-[12px] py-[10px] text-label font-medium text-critical"
                  >
                    <AlertTriangle size={15} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                    <span>
                      The patient was not registered.{" "}
                      {aadhaarError === "duplicate" ? (
                        <>
                          {AADHAAR_MESSAGES.duplicate}
                          {holder ? (
                            <>
                              :{" "}
                              <Link href={`/patients/${holder.id}`} className="underline underline-offset-2">
                                {holder.uhid}
                              </Link>
                              . Open that record instead.
                            </>
                          ) : (
                            "."
                          )}
                        </>
                      ) : (
                        AADHAAR_MESSAGES[aadhaarError]
                      )}
                    </span>
                  </p>
                )}
                <FieldGrid className="mt-[16px]">
                  <Field
                    label="Aadhaar Number"
                    required={!casualty}
                    span={5}
                    hint={
                      isPublicDemo()
                        ? AADHAAR_DEMO_WARNING
                        : casualty
                          ? "Optional at casualty. 12 digits, as on the card."
                          : "12 digits, as on the card. Stored encrypted and shown masked."
                    }
                  >
                    <Input
                      name="aadhaar"
                      required={!casualty}
                      inputMode="numeric"
                      autoComplete="off"
                      spellCheck={false}
                      maxLength={20}
                      autoFocus={!!aadhaarError}
                      key={aadhaarError ? `aadhaar-${aadhaarError}` : "aadhaar"}
                      aria-invalid={aadhaarError ? true : undefined}
                      aria-describedby={aadhaarError ? "aadhaar-error" : undefined}
                      placeholder="XXXX XXXX XXXX"
                      className="font-mono tnum"
                    />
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
                  {/* The empty box shows a prompt, never an example allergy (UI-B2-PREFILL): it must not
                      read as an allergy already recorded. AllergyInput sets it italic (PROMPT_PLACEHOLDER). */}
                  <Field
                    label="Known Allergies"
                    span={9}
                    hint="Type NKDA if the patient has none. Leave blank only if not asked."
                  >
                    <AllergyInput defaultValue={draft?.allergies} placeholder="The allergies the patient reports" />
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
                    className="mb-[12px] flex items-start gap-[8px] rounded-control border border-critical-border bg-critical-soft px-[12px] py-[10px] text-label font-medium text-critical"
                  >
                    <AlertTriangle size={15} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                    The patient was not registered. Confirm the patient&rsquo;s consent by ticking the box below, then
                    register again.
                  </p>
                )}
                {/* The whole tile is the box's label: one tap anywhere ticks it. Ticked, it takes the
                    selection ground (accent soft) and a teal edge; the tick itself says it too. */}
                <label className="flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[16px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent">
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
                  <span className="text-body text-ink">
                    {REGISTRATION_CONSENT.text}
                    <span className="ml-0.5 text-critical" aria-hidden>
                      *
                    </span>
                  </span>
                </label>
              </FormSection>

              <div className="mt-[24px] flex flex-col gap-[12px] border-t border-line pt-[16px] sm:flex-row sm:items-center sm:justify-between">
                <p className="max-w-[460px] text-caption text-ink-3">
                  <span className="text-critical">*</span> Required. Blood group and allergies are
                  optional, but they follow the patient onto every clinical screen.
                </p>
                <SubmitButton size="lg" className="shrink-0 max-sm:w-full">
                  <UserPlus size={15} strokeWidth={2} aria-hidden />
                  Register Patient
                </SubmitButton>
              </div>
            </Panel>
          </div>

          {/* ── What the save actually does ───────────────────────────────
              The UHID is the one thing a clerk is asked for at every counter
              after this, so the number it is about to allocate is shown before
              they commit rather than discovered afterwards (D-47 A: the
              expected number stays, read in one statement since G-04). */}
          <div className="col-span-12 flex min-w-0 flex-col gap-stack xl:col-span-4">
            <Panel title="UHID Allocation" bodyClassName="p-gutter-sm sm:p-gutter">
              <StatValue label="Expected next number" value={uhid} size="sm" />
              <p className="mt-[10px] text-caption text-ink-3">
                Allocated on save, inside the same transaction that writes the record, so two
                counters can never be handed the same number. If another counter saves first, this
                patient gets the next one. The year in the number is the year of registration.
              </p>
            </Panel>

            <Panel title="After Saving" bodyClassName="p-gutter-sm sm:p-gutter">
              <ol className="flex flex-col gap-[12px]">
                {[
                  "The patient's record opens, with the new UHID and the consent you confirmed on it.",
                  "Book an OPD visit from that record: department, consultant, payer.",
                  "The visit joins today's OPD queue as Waiting.",
                ].map((step, i) => (
                  <li key={step} className="flex gap-[10px]">
                    <span
                      aria-hidden
                      className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full border border-line-2 bg-surface-3 text-micro font-semibold text-ink-2 tnum"
                    >
                      {i + 1}
                    </span>
                    <span className="pt-[1px] text-label text-ink-2">{step}</span>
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
