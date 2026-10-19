import Link from "next/link";
import { notFound } from "next/navigation";
import { Save } from "lucide-react";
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

export const dynamic = "force-dynamic";

/**
 * Correct a patient's registration details. The UHID is permanent and is not
 * on the form. A reason is required, and every changed field is written to the
 * record's history.
 */
export default async function EditPatientPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const { id } = await params;
  const patientId = parseId(id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();

  return (
    <>
      <PageHeader
        title="Edit Patient Details"
        subtitle={`${p.name} · ${p.uhid}. The UHID stays the same; every change is recorded with a reason.`}
        breadcrumb={
          <>
            <Link href="/patients" className="hover:text-accent hover:underline">
              Patients
            </Link>
            <span className="mx-1.5">/</span>
            <Link href={`/patients/${p.id}`} className="font-mono hover:text-accent hover:underline">
              {p.uhid}
            </Link>
          </>
        }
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
        <Panel>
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
                  <option value="" disabled>
                    Select a reason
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
              <Save size={15} strokeWidth={2} />
              Save Changes
            </SubmitButton>
          </div>
        </Panel>
      </form>
    </>
  );
}
