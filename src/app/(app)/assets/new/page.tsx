import { PageHeader } from "@/components/ui/panel";
import { BackLink } from "@/components/back-link";
import { requirePageAccess } from "@/lib/auth";
import { assetDepartments, nextTagNumber } from "@/lib/asset-data";
import { AssetForm, type AssetCarried } from "../_components/asset-form";

export const dynamic = "force-dynamic";

/** Add Asset (hospital feedback step 5b): the administrator's and Assets-granted logins' (requirePageAccess). */
export default async function NewAssetPage({ searchParams }: { searchParams: Promise<AssetCarried> }) {
  await requirePageAccess();
  const carried = await searchParams;
  const [depts, next] = await Promise.all([assetDepartments(), nextTagNumber()]);
  return (
    <>
      <PageHeader
        title="Add Asset"
        subtitle="An item of equipment, IT, furniture or a vehicle, in the department that holds it"
        actions={<BackLink href="/assets">Back to Assets</BackLink>}
      />
      <AssetForm departments={depts} carried={carried} exampleTag={`RFH-EQ-${next}`} />
    </>
  );
}
