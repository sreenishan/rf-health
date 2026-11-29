import Link from "next/link";
import { CalendarPlus, Save } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveMaintenancePlan } from "@/app/actions/maintenance";
import type { PlanRow } from "@/lib/maintenance-data";
import { INTERVAL_MAX, INTERVAL_MIN, MAINTENANCE_PLAN_KINDS, PLAN_KIND_LABEL, PLAN_NOTES_MAX, VENDOR_MAX } from "@/lib/maintenance";

/**
 * Add Plan and Edit Plan: one form (saveMaintenancePlan). A new plan picks
 * the equipment (any asset still held) and the kind; afterwards both are
 * fixed, and only how often, the next due date, the vendor and the notes
 * change. The action checks every rule again under its locks.
 */
export function PlanForm({
  record,
  assets,
  today,
  assetId,
}: {
  record?: PlanRow;
  assets: { id: number; assetTag: string; name: string; department: string }[];
  today: string;
  /** The equipment chosen already (from an asset's page). */
  assetId?: number;
}) {
  return (
    <form action={saveMaintenancePlan}>
      {/* Enter never saves the plan: only a click does. */}
      <NoImplicitSubmit />
      <SubmissionToken />
      {record && <input type="hidden" name="id" value={record.id} />}
      {record && <input type="hidden" name="kind" value={record.kind} />}
      <Panel title="Plan" className="mb-[20px]">
        <FieldGrid>
          {record ? (
            <div className="col-span-12">
              <p className="text-label text-ink-3">Equipment</p>
              <p className="break-words text-body text-ink">
                {record.assetTag} {record.assetName} · {record.department} · {PLAN_KIND_LABEL[record.kind]}
              </p>
            </div>
          ) : (
            <>
              <Field label="Equipment" required span={8}>
                <Select name="assetId" required defaultValue={assetId ? String(assetId) : ""}>
                  <option value="" disabled>
                    Choose the equipment…
                  </option>
                  {assets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.assetTag} {a.name} ({a.department})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Kind" required span={4}>
                <Select name="kind" required defaultValue="">
                  <option value="" disabled>
                    Choose…
                  </option>
                  {MAINTENANCE_PLAN_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {PLAN_KIND_LABEL[k]}
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field label="Every (Days)" required span={4} hint={`From ${INTERVAL_MIN} to ${INTERVAL_MAX}, e.g. 90 for every three months.`}>
            <Input
              name="intervalDays"
              type="number"
              required
              min={INTERVAL_MIN}
              max={INTERVAL_MAX}
              step={1}
              inputMode="numeric"
              defaultValue={record?.intervalDays}
              autoComplete="off"
            />
          </Field>
          <Field label="Next Due" required span={4} hint="When the next job is due.">
            <Input name="nextDue" type="date" required defaultValue={record?.nextDue ?? today} />
          </Field>
          <Field label="Vendor" span={4} hint="Optional: who usually does it.">
            <Input name="vendor" maxLength={VENDOR_MAX} defaultValue={record?.vendor ?? ""} autoComplete="off" />
          </Field>
          <Field label="Notes" span={12} hint="Optional, e.g. the checklist or the AMC terms.">
            <Textarea name="notes" maxLength={PLAN_NOTES_MAX} rows={2} defaultValue={record?.notes ?? ""} />
          </Field>
        </FieldGrid>
      </Panel>
      <div className="flex flex-wrap justify-end gap-[8px]">
        <Link href="/maintenance/plans" className={buttonVariants({ variant: "secondary" })}>
          Cancel
        </Link>
        <SubmitButton>
          {record ? <Save size={15} strokeWidth={2} aria-hidden /> : <CalendarPlus size={15} strokeWidth={2} aria-hidden />}
          {record ? "Save Plan" : "Add Plan"}
        </SubmitButton>
      </div>
    </form>
  );
}
