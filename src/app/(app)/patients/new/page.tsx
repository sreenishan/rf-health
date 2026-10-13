import Link from "next/link";
import { UserPlus } from "lucide-react";
import { eq, sql } from "drizzle-orm";
import { db, patient, first } from "@/lib/db";
import { registerPatient } from "@/app/actions/patients";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Field, FieldGrid, FormSection, Input, Select, Textarea } from "@/components/ui/field";
import { Button } from "@/components/ui/button";
import { BLOOD_GROUPS, SEXES, UHID_PREFIX, UHID_YEAR } from "@/lib/constants";
import { SEX_LABEL } from "@/lib/utils";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";



/** Mirrors the allocation in `registerPatient` — read-only, for the preview. */
async function nextUhid(): Promise<string> {
  const top = await db.select({ maxId: sql<number | null>`max(${patient.id})` }).from(patient).then(first);
  let serial = (top?.maxId ?? 0) + 1;
  const format = (n: number) => `${UHID_PREFIX}/${UHID_YEAR}/${String(n).padStart(5, "0")}`;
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
export default async function NewPatientPage() {
  await requirePageAccess();
  const uhid = await nextUhid();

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
        <div className="grid grid-cols-12 items-start gap-4">
          <div className="col-span-12 xl:col-span-8">
            <Panel bodyClassName="p-[20px]">
              <FormSection title="Patient Identity">
                <FieldGrid>
                  <Field label="Full Name" required span={7}>
                    <Input
                      name="name"
                      required
                      autoFocus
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
                      placeholder="Years"
                    />
                  </Field>
                  <Field label="Sex" required span={3}>
                    <Select name="sex" required defaultValue="">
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
                      autoComplete="off"
                      placeholder="e.g. 98490 12345"
                    />
                  </Field>
                  <Field label="Address" required span={8}>
                    <Textarea
                      name="address"
                      required
                      rows={2}
                      placeholder="e.g. Plot 42, Vivekananda Nagar, Mill Road, Pune 500072"
                    />
                  </Field>
                </FieldGrid>
              </FormSection>

              <FormSection title="Clinical Flags">
                <FieldGrid>
                  <Field label="Blood Group" span={3}>
                    <Select name="bloodGroup" defaultValue="">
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
                      placeholder="e.g. Penicillin, Sulpha drugs"
                    />
                  </Field>
                </FieldGrid>
              </FormSection>

              <div className="mt-5 flex items-center justify-between gap-4 border-t border-line pt-3.5">
                <p className="text-[11px] text-ink-3">
                  <span className="text-critical">*</span> Required. Blood group and allergies are
                  optional, but they follow the patient onto every clinical screen.
                </p>
                <Button type="submit" size="lg">
                  <UserPlus size={15} strokeWidth={2} />
                  Register Patient
                </Button>
              </div>
            </Panel>
          </div>

          {/* ── What the save actually does ───────────────────────────────
              The UHID is the one thing a clerk is asked for at every counter
              after this, so the number it is about to allocate is shown before
              they commit rather than discovered afterwards. */}
          <div className="col-span-12 flex flex-col gap-4 xl:col-span-4">
            <Panel title="UHID Allocation" bodyClassName="p-[20px]">
              <div className="microlabel">Next in sequence</div>
              <p className="mt-1 text-[19px] font-semibold leading-none tracking-[-0.01em] text-ink tnum">
                {uhid}
              </p>
              <p className="mt-2.5 text-[11.5px] leading-snug text-ink-3">
                Allocated on save, inside the same transaction that writes the record, so two
                counters registering at the same instant can never be handed the same number.
              </p>
            </Panel>

            <Panel title="After Saving" bodyClassName="p-[20px]">
              <ol className="flex flex-col gap-2.5">
                {[
                  "The patient's record opens, with the new UHID on it.",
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
