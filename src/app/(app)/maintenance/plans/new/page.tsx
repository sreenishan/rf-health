import { PageHeader } from "@/components/ui/panel";
import { BackLink } from "@/components/back-link";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { plannableAssets } from "@/lib/maintenance-data";
import { PlanForm } from "../../_components/plan-form";

export const dynamic = "force-dynamic";

/** Add Plan (owner decisions, 29 Nov 2026): a preventive maintenance or calibration plan on one asset. */
export default async function NewPlanPage({ searchParams }: { searchParams: Promise<{ assetId?: string }> }) {
  await requirePageAccess();
  const sp = await searchParams;
  const assets = await plannableAssets();
  const assetId = assets.find((a) => String(a.id) === sp.assetId)?.id;
  return (
    <>
      <PageHeader title="Add Plan" subtitle="Preventive maintenance or calibration, every so many days" actions={<BackLink href="/maintenance/plans">Back to Plans</BackLink>} />
      <PlanForm assets={assets} today={isoDate(new Date())} assetId={assetId} />
    </>
  );
}
