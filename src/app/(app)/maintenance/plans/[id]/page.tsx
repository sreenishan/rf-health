import { notFound } from "next/navigation";
import { Ban, PowerOff } from "lucide-react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Notice } from "@/components/ui/notice";
import { BackLink } from "@/components/back-link";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveMaintenancePlan } from "@/app/actions/maintenance";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { planRecord } from "@/lib/maintenance-data";
import { PLAN_KIND_LABEL } from "@/lib/maintenance";
import { PlanForm } from "../../_components/plan-form";

export const dynamic = "force-dynamic";

/**
 * Edit Plan (owner decisions, 29 Nov 2026): how often, the next due date,
 * the vendor and the notes of an active plan, and Deactivate (refused while
 * the plan has an open job). A deactivated plan is shown read only.
 */
export default async function EditPlanPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const plan = await planRecord(n);
  if (!plan) notFound();
  const title = `${PLAN_KIND_LABEL[plan.kind]}: ${plan.assetName}`;

  if (!plan.active) {
    return (
      <>
        <PageHeader title={title} subtitle={`${plan.assetTag} · ${plan.department}`} actions={<BackLink href="/maintenance/plans">Back to Plans</BackLink>} />
        <Notice tone="info" icon={Ban} title="Deactivated">
          This plan was every {plan.intervalDays} days, last due {fmtIsoDate(plan.nextDue)}. It is kept with its history; no more jobs are raised from it. Add a new
          plan to start again.
        </Notice>
      </>
    );
  }

  return (
    <>
      <PageHeader title={title} subtitle={`${plan.assetTag} · ${plan.department}`} actions={<BackLink href="/maintenance/plans">Back to Plans</BackLink>} />
      <PlanForm record={plan} assets={[]} today={isoDate(new Date())} />
      <Panel title="Deactivate" className="mt-stack max-w-[720px]">
        {plan.openJobId ? (
          <p className="text-body-sm text-ink-3">This plan has an open job (ticket #{plan.openJobId}). Resolve or cancel it before deactivating the plan.</p>
        ) : (
          <form action={saveMaintenancePlan}>
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="id" value={plan.id} />
            <input type="hidden" name="intent" value="deactivate" />
            <p className="text-body-sm text-ink-2">No more jobs are raised from a deactivated plan. It is kept with its history, never deleted.</p>
            <div className="mt-[16px] flex justify-end">
              <ConfirmSubmit variant="danger-outline" prompt="Deactivate this plan?" confirmLabel="Deactivate">
                <PowerOff size={15} strokeWidth={2} aria-hidden />
                Deactivate Plan
              </ConfirmSubmit>
            </div>
          </form>
        )}
      </Panel>
    </>
  );
}
