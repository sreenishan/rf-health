import Link from "next/link";
import { PackagePlus, Save } from "lucide-react";
import { Panel } from "@/components/ui/panel";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { saveAsset } from "@/app/actions/assets";
import {
  ASSET_CATEGORIES,
  ASSET_CATEGORY_LABEL,
  ASSET_CONDITIONS,
  ASSET_CONDITION_LABEL,
  ASSET_STATUS_LABEL,
  EDITABLE_STATUSES,
} from "@/lib/assets";
import type { Asset, Department } from "@/lib/db";

/** What a refused form sent back (saveAsset's `carried`): its choices and dates, never free text. */
export type AssetCarried = {
  category?: string;
  departmentId?: string;
  purchaseDate?: string;
  warrantyEnd?: string;
  amcEnd?: string;
  status?: string;
  condition?: string;
};

/**
 * Add Asset and Edit Asset: one form (saveAsset). Departments: the active
 * ones, and the asset's own if it is inactive. The department is fixed while
 * a transfer is open (the receipt moves it). The condition is chosen when the
 * asset is added; afterwards it changes on the asset page, with its history.
 * The status is In use or In store; an asset on its way (Transferred) keeps
 * that until it is received. The action checks every one of these again
 * under the asset's lock.
 */
export function AssetForm({
  record,
  departments,
  carried = {},
  exampleTag,
  openTransfer = false,
}: {
  record?: Asset;
  departments: Department[];
  carried?: AssetCarried;
  /** An example tag for the hint, with the next free number. */
  exampleTag: string;
  openTransfer?: boolean;
}) {
  const offered = departments.filter((d) => d.active || d.id === record?.departmentId);
  const pick = (c: string | undefined, own: string | number | null | undefined) => c ?? (own === null || own === undefined ? "" : String(own));
  const cancel = record ? `/assets/${record.id}` : "/assets";
  const inTransit = record?.status === "transferred";
  const lockedDept = openTransfer ? departments.find((d) => d.id === record?.departmentId) : undefined;

  return (
    <form action={saveAsset}>
      {/* Enter never saves the asset: only a click does. */}
      <NoImplicitSubmit />
      <SubmissionToken />
      {record && <input type="hidden" name="id" value={record.id} />}
      <Panel title="Asset" className="mb-[20px]">
        <FieldGrid>
          <Field label="Name" required span={6}>
            <Input name="name" defaultValue={record?.name} required maxLength={120} autoComplete="off" placeholder="e.g. Multipara patient monitor" />
          </Field>
          <Field label="Asset Tag" required span={3} hint={`Unique, e.g. ${exampleTag}`}>
            <Input name="assetTag" defaultValue={record?.assetTag} required maxLength={40} autoComplete="off" className="uppercase" />
          </Field>
          <Field label="Category" required span={3}>
            <Select name="category" required defaultValue={pick(carried.category, record?.category)}>
              <option value="" disabled>
                Choose a category…
              </option>
              {ASSET_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {ASSET_CATEGORY_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Serial Number" span={4}>
            <Input name="serialNo" defaultValue={record?.serialNo ?? ""} maxLength={80} autoComplete="off" />
          </Field>
          {lockedDept ? (
            <Field label="Department" span={4} htmlFor="asset-department-fixed" hint="Fixed while a transfer is open: receiving it moves the asset.">
              <>
                <input type="hidden" name="departmentId" value={lockedDept.id} />
                <Input id="asset-department-fixed" value={lockedDept.name} readOnly aria-readonly className="bg-surface-2" />
              </>
            </Field>
          ) : (
            <Field label="Department" required span={4}>
              <Select name="departmentId" required defaultValue={pick(carried.departmentId, record?.departmentId)}>
                <option value="" disabled>
                  Choose a department…
                </option>
                {offered.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                    {d.active ? "" : " (inactive)"}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Field label="Location" span={4} hint="Where in the department, e.g. ICU bed 3">
            <Input name="location" defaultValue={record?.location ?? ""} maxLength={120} autoComplete="off" />
          </Field>
        </FieldGrid>
      </Panel>

      <Panel title="Purchase, warranty and AMC" className="mb-[20px]">
        <FieldGrid>
          <Field label="Purchase Date" span={3}>
            <Input name="purchaseDate" type="date" defaultValue={pick(carried.purchaseDate, record?.purchaseDate)} />
          </Field>
          <Field label="Cost (₹)" span={3} hint="Whole rupees">
            <Input name="cost" inputMode="numeric" pattern="[0-9,]*" defaultValue={record?.cost ?? ""} maxLength={13} autoComplete="off" />
          </Field>
          <Field label="Vendor" span={6}>
            <Input name="vendor" defaultValue={record?.vendor ?? ""} maxLength={120} autoComplete="off" />
          </Field>
          <Field label="Warranty Ends" span={3}>
            <Input name="warrantyEnd" type="date" defaultValue={pick(carried.warrantyEnd, record?.warrantyEnd)} />
          </Field>
          <Field label="AMC Ends" span={3} hint="Annual maintenance contract">
            <Input name="amcEnd" type="date" defaultValue={pick(carried.amcEnd, record?.amcEnd)} />
          </Field>
        </FieldGrid>
      </Panel>

      <Panel title="Condition and status" className="mb-[20px]">
        <FieldGrid>
          {record ? (
            <Field label="Condition" span={4} hint="Changed on the asset page, where each change is kept.">
              <Input value={ASSET_CONDITION_LABEL[record.condition]} readOnly aria-readonly className="bg-surface-2" />
            </Field>
          ) : (
            <Field label="Condition" required span={4}>
              <Select name="condition" required defaultValue={carried.condition ?? "good"}>
                {ASSET_CONDITIONS.map((c) => (
                  <option key={c} value={c}>
                    {ASSET_CONDITION_LABEL[c]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {inTransit ? (
            <Field label="Status" span={4} htmlFor="asset-status-fixed" hint="On its way to the receiving department until it is received.">
              <>
                <input type="hidden" name="status" value="in_use" />
                <Input id="asset-status-fixed" value={ASSET_STATUS_LABEL.transferred} readOnly aria-readonly className="bg-surface-2" />
              </>
            </Field>
          ) : (
            <Field label="Status" required span={4}>
              <Select name="status" required defaultValue={pick(carried.status, record?.status ?? "in_use")}>
                {EDITABLE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {ASSET_STATUS_LABEL[s]}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </FieldGrid>
      </Panel>

      <div className="flex flex-wrap items-center justify-end gap-[8px]">
        <Link href={cancel} className={buttonVariants({ variant: "secondary", size: "lg" })}>
          Cancel
        </Link>
        <SubmitButton size="lg">
          {record ? <Save size={15} strokeWidth={2} aria-hidden /> : <PackagePlus size={15} strokeWidth={2} aria-hidden />}
          {record ? "Save Changes" : "Add Asset"}
        </SubmitButton>
      </div>
    </form>
  );
}
