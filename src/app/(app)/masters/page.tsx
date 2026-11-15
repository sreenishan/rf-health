import { Save } from "lucide-react";
import { db, hospitalProfile } from "@/lib/db";
import { HOSPITAL } from "@/lib/constants";
import { Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Input } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { saveHospitalProfile } from "@/app/actions/masters";
import { MastersNav } from "./_lib/nav";
import { FormFooter, MastersHeader } from "./_lib/section";
import { requirePageAccess } from "@/lib/auth";
import { isPublicDemo } from "@/lib/deployment";
import { LockedFieldset, PublicDemoLockNotice } from "@/components/public-demo-lock";

export const dynamic = "force-dynamic";

/**
 * The hospital profile — the eight values every printed document renders
 * through. This is the most consequential form in the module: saving it
 * re-brands the prescription, the discharge summary and the final bill at
 * once, screens included.
 */
export default async function MastersProfilePage() {
  await requirePageAccess();
  // The public demo locks the letterhead (saveHospitalProfile refuses it there).
  const locked = isPublicDemo();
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
      <MastersHeader section="/masters" subtitle="The letterhead every printed document carries" />
      <MastersNav active="/masters" />

      <Panel title="Letterhead Details" className="max-w-[880px]">
        {locked && <PublicDemoLockNotice className="mb-[16px]" />}
        <form action={saveHospitalProfile}>
          <LockedFieldset locked={locked}>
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
            {/* Two to a row from a tablet: a third of the card (about 200px beside the settings rail) cut a
                hospital email address short. */}
            <Field label="Phone" required span={6}>
              <Input name="phone" defaultValue={p.phone} required />
            </Field>
            <Field label="Email" required span={6}>
              <Input name="email" type="email" defaultValue={p.email} required />
            </Field>
            <Field label="GSTIN" required span={6}>
              <Input name="gstin" defaultValue={p.gstin} required />
            </Field>
            <Field
              label="Logo URL"
              span={6}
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
          </LockedFieldset>
        </form>
      </Panel>
    </>
  );
}
