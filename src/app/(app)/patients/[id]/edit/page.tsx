import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Save } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, patient, first } from "@/lib/db";
import { updatePatient } from "@/app/actions/patients";
import { BLOOD_GROUPS, EDIT_REASONS, SEXES } from "@/lib/constants";
import { SEX_LABEL } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { AllergyInput } from "@/components/allergy-input";
import { Field, FieldGrid, FormSection, Input, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { AADHAAR_DEMO_WARNING, AADHAAR_MESSAGES, AADHAAR_NOT_RECORDED, aadhaarRefusal } from "@/lib/aadhaar";
import { maskedAadhaarOf } from "@/lib/patient-identity";
import { isPublicDemo } from "@/lib/deployment";

export const dynamic = "force-dynamic";

/**
 * Correct a patient's registration details. The UHID is permanent and is not
 * on the form. A reason is required, and every changed field is written to the
 * record's history.
 */
export default async function EditPatientPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ aadhaar?: string; holder?: string }>;
}) {
  await requirePageAccess();
  const { id } = await params;
  const sp = await searchParams;
  const patientId = parseId(id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();
  // The Aadhaar number on record, masked; and why a save was refused over it
  // (a code, never the number), with the patient already holding it.
  const aadhaarMasked = await maskedAadhaarOf(p.id);
  const aadhaarError = aadhaarRefusal(sp.aadhaar);
  const holderId = aadhaarError === "duplicate" ? parseId(sp.holder) : null;
  const holder = holderId
    ? await db.select({ id: patient.id, uhid: patient.uhid }).from(patient).where(eq(patient.id, holderId)).then(first)
    : undefined;

  return (
    <>
      {/* No page breadcrumb: the app header carries the one breadcrumb trail,
          and Cancel below goes back to the record. */}
      <PageHeader
        title="Edit Patient Details"
        subtitle={`${p.name} · ${p.uhid}. The UHID stays the same; every change is recorded with a reason.`}
      />

      <form action={updatePatient} className="max-w-[960px]">
        <input type="hidden" name="id" value={p.id} />
        {/* What this form was loaded with. The action writes only the fields
            changed here, and refuses if the record moved on since it loaded. */}
        <input type="hidden" name="orig_name" value={p.name} />
        <input type="hidden" name="orig_age" value={p.age} />
        <input type="hidden" name="orig_sex" value={p.sex} />
        <input type="hidden" name="orig_phone" value={p.phone} />
        <input type="hidden" name="orig_address" value={p.address} />
        <input type="hidden" name="orig_bloodGroup" value={p.bloodGroup ?? ""} />
        <input type="hidden" name="orig_allergies" value={p.allergies ?? ""} />
        <Panel bodyClassName="p-gutter-sm sm:p-gutter">
          <FormSection title="Patient Identity">
            <FieldGrid>
              <Field label="Full Name" required span={7}>
                <Input name="name" required defaultValue={p.name} autoComplete="off" />
              </Field>
              <Field label="Age" required span={2}>
                <Input name="age" type="number" min={0} max={120} required defaultValue={p.age} className="tnum" />
              </Field>
              <Field label="Sex" required span={3}>
                <Select name="sex" required defaultValue={p.sex}>
                  {SEXES.map((s) => (
                    <option key={s} value={s}>
                      {SEX_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
            {aadhaarError && (
              <p
                id="aadhaar-error"
                role="alert"
                data-aadhaar-error={aadhaarError}
                className="mt-[12px] flex items-start gap-[8px] rounded-control border border-critical-border bg-critical-soft px-[12px] py-[10px] text-label font-medium text-critical"
              >
                <AlertTriangle size={15} strokeWidth={2} aria-hidden className="mt-[1px] shrink-0" />
                <span>
                  Nothing was saved.{" "}
                  {aadhaarError === "duplicate" ? (
                    <>
                      {AADHAAR_MESSAGES.duplicate}
                      {holder ? (
                        <>
                          :{" "}
                          <Link href={`/patients/${holder.id}`} className="underline underline-offset-2">
                            {holder.uhid}
                          </Link>
                          .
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
            {/* Optional here (existing patients are never forced). Never filled in:
                what is on record shows masked beside it, and a number typed adds
                one or corrects it. Blank keeps what is on record. */}
            <FieldGrid className="mt-[16px]">
              <Field
                label="Aadhaar Number"
                span={5}
                hint={isPublicDemo() ? AADHAAR_DEMO_WARNING : "Leave blank to keep what is on record. Type a number to add or correct it."}
              >
                <Input
                  name="aadhaar"
                  inputMode="numeric"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={20}
                  autoFocus={!!aadhaarError}
                  aria-invalid={aadhaarError ? true : undefined}
                  aria-describedby={aadhaarError ? "aadhaar-error" : undefined}
                  placeholder="XXXX XXXX XXXX"
                  className="font-mono tnum"
                />
              </Field>
              <div className="col-span-12 self-end pb-[10px] text-label text-ink-2 sm:col-span-7" data-aadhaar-status>
                {aadhaarMasked ? `Aadhaar: ${aadhaarMasked}` : AADHAAR_NOT_RECORDED}
              </div>
            </FieldGrid>
          </FormSection>

          <FormSection title="Contact">
            <FieldGrid>
              <Field label="Mobile Number" required span={5}>
                <Input name="phone" type="tel" inputMode="numeric" required defaultValue={p.phone} className="tnum" />
              </Field>
              <Field label="Address" required span={7}>
                <Textarea name="address" required rows={2} defaultValue={p.address} />
              </Field>
            </FieldGrid>
          </FormSection>

          <FormSection title="Clinical Flags">
            <FieldGrid>
              <Field label="Blood Group" span={3}>
                <Select name="bloodGroup" defaultValue={p.bloodGroup ?? ""}>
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
                hint="Type NKDA if the patient has none. Leave blank only if not asked."
              >
                <AllergyInput defaultValue={p.allergies ?? ""} />
              </Field>
            </FieldGrid>
          </FormSection>

          <FormSection title="Reason for the Change">
            <FieldGrid>
              <Field label="Reason" required span={12} hint="Recorded on the patient's history with your name and the time.">
                <Select name="reason" required defaultValue="">
                  {/* D7 A: an empty choice says what to pick, as the appointment's reasons do. */}
                  <option value="" disabled>
                    Choose a reason…
                  </option>
                  {EDIT_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </Select>
              </Field>
            </FieldGrid>
          </FormSection>

          <div className="mt-[24px] flex flex-wrap items-center justify-end gap-[8px] border-t border-line pt-[16px]">
            <Link href={`/patients/${p.id}`} className={buttonVariants({ variant: "secondary" })}>
              Cancel
            </Link>
            <SubmitButton>
              <Save size={15} strokeWidth={2} aria-hidden />
              Save Changes
            </SubmitButton>
          </div>
        </Panel>
      </form>
    </>
  );
}
