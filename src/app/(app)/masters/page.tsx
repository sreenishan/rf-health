import { Save } from "lucide-react";
import { db, hospitalProfile } from "@/lib/db";
import { HOSPITAL } from "@/lib/constants";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveHospitalProfile } from "@/app/actions/masters";
import { MastersNav } from "./_lib/nav";
import { FormFooter } from "./_lib/section";
import { requirePageAccess } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The hospital profile — the eight values every printed document renders
 * through. This is the most consequential form in the module: saving it
 * re-brands the prescription, the discharge summary and the final bill at
 * once, screens included.
 */
export default async function MastersProfilePage() {
  await requirePageAccess();
  const [profile] = await db.select().from(hospitalProfile).limit(1);
  const p = profile ?? {
    name: HOSPITAL.name,
    address: HOSPITAL.address,
    phone: HOSPITAL.phone,
    email: HOSPITAL.email,
    logoUrl: HOSPITAL.logoUrl,
    regNo: HOSPITAL.regNo,
    gstin: HOSPITAL.gstin,
  };

  return (
    <>
      <PageHeader title="Masters & Administration" subtitle="Reference data the system runs on" />
      <MastersNav active="/masters" />

      <Panel title="Hospital Profile (the letterhead)" className="max-w-[880px]">
        <form action={saveHospitalProfile}>
          <FieldGrid>
            <Field label="Hospital Name" required span={8}>
              <Input name="name" defaultValue={p.name} required />
            </Field>
            <Field label="Registration No." required span={4}>
              <Input name="regNo" defaultValue={p.regNo} required />
            </Field>
            <Field label="Address" required span={12}>
              <Input name="address" defaultValue={p.address} required />
            </Field>
            <Field label="Phone" required span={4}>
              <Input name="phone" defaultValue={p.phone} required />
            </Field>
            <Field label="Email" required span={4}>
              <Input name="email" type="email" defaultValue={p.email} required />
            </Field>
            <Field label="GSTIN" required span={4}>
              <Input name="gstin" defaultValue={p.gstin} required />
            </Field>
            <Field
              label="Logo URL"
              span={12}
              hint="A file dropped at /public/logo.png needs no change here. This only matters if the logo moves."
            >
              <Input name="logoUrl" defaultValue={p.logoUrl ?? ""} placeholder="/logo.png" />
            </Field>
          </FieldGrid>
          <FormFooter>
            <SubmitButton>
              <Save size={15} strokeWidth={2} aria-hidden />
              Save Profile
            </SubmitButton>
          </FormFooter>
        </form>
      </Panel>
    </>
  );
}
