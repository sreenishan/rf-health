import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui/panel";
import { BackLink } from "@/components/back-link";
import { requirePageAccess } from "@/lib/auth";
import { assetDepartments, assetRecord, assetTransfers } from "@/lib/asset-data";
import { isOpenTransfer } from "@/lib/assets";
import { AssetForm, type AssetCarried } from "../../_components/asset-form";

export const dynamic = "force-dynamic";

/**
 * Edit Asset (hospital feedback step 5b): correct an asset's details. Every
 * change is on its history with the old and new values. A disposed asset is
 * kept as it was, so it opens its own page instead.
 */
export default async function EditAssetPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<AssetCarried>;
}) {
  await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const found = await assetRecord(n);
  if (!found) notFound();
  const record = found.asset;
  // A page cannot set the flash cookie; the asset page says it was disposed.
  if (record.status === "disposed") redirect(`/assets/${record.id}`);
  const carried = await searchParams;
  const [depts, transfers] = await Promise.all([assetDepartments(), assetTransfers(record.id)]);
  return (
    <>
      <PageHeader
        title={`Edit ${record.name}`}
        subtitle={record.assetTag}
        actions={<BackLink href={`/assets/${record.id}`}>Back to Asset</BackLink>}
      />
      <AssetForm
        record={record}
        departments={depts}
        carried={carried}
        exampleTag={record.assetTag}
        openTransfer={transfers.some((t) => isOpenTransfer(t.status))}
      />
    </>
  );
}
