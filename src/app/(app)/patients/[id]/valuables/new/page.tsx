import Link from "next/link";
import { notFound } from "next/navigation";
import { FileCheck2, ListPlus } from "lucide-react";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { admission, appUser, db, encounter, first, patient } from "@/lib/db";
import { recordValuables } from "@/app/actions/consents";
import { requirePageAccess } from "@/lib/auth";
import { VALUABLES_CUSTODIAN_ROLES } from "@/lib/access";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import {
  DISPOSITIONS,
  DISPOSITION_LABEL,
  GUARDIAN_AGE,
  GUARDIAN_REASONS,
  GUARDIAN_REASON_LABEL,
  ITEM_DESCRIPTION_MAX,
  ITEM_QUANTITY_MAX,
  NAME_MAX,
  PAPER_REF_MAX,
  PHONE_MAX,
  VALUABLES_ACK,
  VALUABLES_FORM_ROWS,
  VALUABLES_MAX_ITEMS,
  VALUABLES_SIGNER_LABEL,
  VALUABLES_SIGNER_TYPES,
  VALUABLE_TYPES,
  VALUABLE_TYPE_LABEL,
  signingTimeValue,
  valuablesRows,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { FormFooter } from "@/app/(app)/appointments/_lib/scheduling-ui";
import { DraftWordingBadge } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/** A tickable tile: the whole box is the label, as on the consent forms. */
const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

const SIGNER_HINT: Record<(typeof VALUABLES_SIGNER_TYPES)[number], string> = {
  patient: "The patient checked the list and signed.",
  guardian: `A parent, relative or legal guardian signed: a patient under ${GUARDIAN_AGE}, or one who cannot sign.`,
  staff_on_behalf: "The patient is unconscious or cannot sign, and no guardian is present. Two witnesses are required.",
};

/**
 * Record Valuables (Phase 4; B5: the front desk and nurses). The items are
 * listed one row each (type, description, quantity, who has it now; the
 * receiver for an item handed to a relative), the custodian named for items
 * the hospital keeps, then who signed the paper receipt, the witness (two
 * when staff sign on the patient's behalf), when, and the staff attestation.
 * Blank rows are ignored; ?rows= shows more (up to 30) before the form is
 * filled in. The patient's open admission, if any, is linked. Opened only by
 * the roles of recordValuables (ACTION_SCREENS in @/lib/access).
 */
export default async function NewValuablesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ rows?: string }>;
}) {
  const me = await requirePageAccess();
  const patientId = parseId((await params).id);
  if (!patientId) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
  if (!p) notFound();
  const rows = valuablesRows((await searchParams).rows);
  const now = new Date();

  const stay = await db
    .select({ id: admission.id, admittedAt: admission.admittedAt })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .where(and(eq(encounter.patientId, p.id), isNull(admission.dischargedAt)))
    .orderBy(desc(admission.admittedAt))
    .limit(1)
    .then(first);
  const custodians = await db
    .select({ id: appUser.id, name: appUser.name, role: appUser.role })
    .from(appUser)
    .where(and(eq(appUser.active, true), inArray(appUser.role, [...VALUABLES_CUSTODIAN_ROLES])))
    .orderBy(asc(appUser.name));
  const meCustodian = custodians.some((c) => c.id === me.id);
  const guardianNeeded = p.age < GUARDIAN_AGE;
  const back = `/patients/${p.id}?tab=consents`;
  const more = Math.min(rows + VALUABLES_FORM_ROWS, VALUABLES_MAX_ITEMS);

  return (
    <>
      <PageHeader
        title="Record Valuables"
        subtitle="List every item the patient has with them, who holds each one, and record the signed receipt."
        actions={<BackLink href={back}>Back to Patient Record</BackLink>}
      />
      <PatientHeader patient={p} />

      <form action={recordValuables} data-valuables-form className="mt-[16px] flex flex-col gap-[16px]">
        <NoImplicitSubmit />
        <SubmissionToken />
        <input type="hidden" name="patientId" value={p.id} />
        <input type="hidden" name="admissionId" value={stay?.id ?? ""} />
        <input type="hidden" name="version" value={VALUABLES_ACK.version} />

        <Panel
          title="Items"
          note={stay ? `For the current admission, admitted ${fmtDateTime(stay.admittedAt)}` : "Not linked to an admission"}
          actions={
            rows < VALUABLES_MAX_ITEMS ? (
              <Link
                href={`/patients/${p.id}/valuables/new?rows=${more}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
                data-more-rows
              >
                <ListPlus size={14} strokeWidth={2} aria-hidden />
                Add More Rows
              </Link>
            ) : undefined
          }
          bodyClassName="p-0"
        >
          <p className="border-b border-line px-gutter-sm py-[10px] text-caption text-ink-3 sm:px-gutter">
            One row for each item; leave the rest empty. Write a cash amount in the description. Add More Rows reloads an empty
            form with more rows, so use it before you start. At most {VALUABLES_MAX_ITEMS} items.
          </p>
          <ol className="divide-y divide-line">
            {Array.from({ length: rows }, (_, i) => (
              <li key={i} data-item-row={i + 1} className="px-gutter-sm py-[14px] sm:px-gutter">
                <fieldset>
                  <legend className="mb-[8px] text-label font-semibold text-ink-2">Item {i + 1}</legend>
                  <FieldGrid>
                    <Field label="Type" span={2}>
                      <Select name={`item[${i}].type`} defaultValue="">
                        <option value="">Choose</option>
                        {VALUABLE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {VALUABLE_TYPE_LABEL[t]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Description" span={5}>
                      <Input name={`item[${i}].description`} maxLength={ITEM_DESCRIPTION_MAX} autoComplete="off" />
                    </Field>
                    <Field label="Quantity" span={2}>
                      <Input
                        type="number"
                        name={`item[${i}].quantity`}
                        min={1}
                        max={ITEM_QUANTITY_MAX}
                        step={1}
                        defaultValue={1}
                        inputMode="numeric"
                        className="tnum"
                      />
                    </Field>
                    <Field label="Who has it now" span={3}>
                      <Select name={`item[${i}].disposition`} defaultValue="">
                        <option value="">Choose</option>
                        {DISPOSITIONS.map((d) => (
                          <option key={d} value={d}>
                            {DISPOSITION_LABEL[d]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Relative who received it" span={4} hint="Required when handed to a relative.">
                      <Input name={`item[${i}].receiverName`} maxLength={NAME_MAX} autoComplete="off" />
                    </Field>
                    <Field label="Relationship" span={4}>
                      <Input name={`item[${i}].receiverRelationship`} maxLength={NAME_MAX} autoComplete="off" />
                    </Field>
                    <Field label="Relative's phone" span={4}>
                      <Input type="tel" name={`item[${i}].receiverPhone`} maxLength={PHONE_MAX} autoComplete="off" inputMode="tel" />
                    </Field>
                  </FieldGrid>
                </fieldset>
              </li>
            ))}
          </ol>
        </Panel>

        <Panel title="Hospital custody" note="For items the hospital keeps">
          <FieldGrid>
            <Field label="Custodian" span={6} hint="The staff member who took the items into the hospital's custody. Required when any item is in custody.">
              <Select name="custodianUserId" defaultValue={meCustodian ? String(me.id) : ""}>
                <option value="">Choose</option>
                {custodians.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </FieldGrid>
        </Panel>

        <Panel title="Signatures" note="After the list was checked and the printed receipt signed">
          <div className="flex flex-col gap-[18px]">
            <fieldset>
              <legend className="mb-[8px] block text-label font-medium text-ink-2">
                Who signed
                <span className="ml-[2px] text-critical" aria-hidden>
                  *
                </span>
              </legend>
              <div className="grid grid-cols-1 gap-[8px] md:grid-cols-3">
                {VALUABLES_SIGNER_TYPES.map((t) => (
                  <label key={t} className={TICK_TILE}>
                    <input
                      type="radio"
                      name="signerType"
                      value={t}
                      required
                      defaultChecked={guardianNeeded ? t === "guardian" : t === "patient"}
                      className={TICK}
                    />
                    <span>
                      <span className="block text-body font-medium text-ink">{VALUABLES_SIGNER_LABEL[t]}</span>
                      <span className="mt-[2px] block text-caption text-ink-3">{SIGNER_HINT[t]}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>

            <FieldGrid>
              <Field label="Name of the person who signed" required span={6}>
                <Input name="signerName" required maxLength={NAME_MAX} autoComplete="off" defaultValue={guardianNeeded ? "" : p.name} />
              </Field>
              <Field label="Guardian's relationship to the patient" span={6} hint="Required when a guardian signed.">
                <Input name="guardianRelationship" maxLength={NAME_MAX} autoComplete="off" />
              </Field>
              <Field label="Why the patient did not sign" span={6} hint="Required when a guardian or staff signed.">
                <Select name="guardianReason" defaultValue={guardianNeeded ? "minor" : ""}>
                  <option value="">Not applicable</option>
                  {GUARDIAN_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {GUARDIAN_REASON_LABEL[r]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Witness" required span={6} hint="Someone other than the person who signed.">
                <Input name="witnessName" required maxLength={NAME_MAX} autoComplete="off" />
              </Field>
              <Field label="Second witness" span={6} hint="Required when staff signed on the patient's behalf.">
                <Input name="witness2Name" maxLength={NAME_MAX} autoComplete="off" />
              </Field>
              <Field label="Signed on" required span={6} hint="When the printed receipt was signed.">
                <Input
                  type="datetime-local"
                  name="signedAt"
                  required
                  defaultValue={signingTimeValue(now)}
                  max={signingTimeValue(now)}
                  className="tnum"
                />
              </Field>
              <Field label="Paper form reference" span={6} hint="The medical records file reference of the signed original, if it has one.">
                <Input name="paperFormRef" maxLength={PAPER_REF_MAX} autoComplete="off" />
              </Field>
            </FieldGrid>

            <div className="grid grid-cols-1 gap-[8px]">
              <label className={TICK_TILE}>
                <input type="checkbox" name="cannotConsent" className={TICK} />
                <span className="text-body text-ink">
                  The patient cannot sign for themselves (unconscious, or lacks capacity). A guardian, or staff with two witnesses, sign.
                </span>
              </label>
              <label className={TICK_TILE}>
                <input type="checkbox" name="attested" required className={TICK} />
                <span className="text-body text-ink">
                  I checked each item listed, and the receipt was signed in my presence by the person named above, with the witness.
                  <span className="ml-0.5 text-critical" aria-hidden>
                    *
                  </span>
                </span>
              </label>
            </div>
          </div>
        </Panel>

        <Panel title="Acknowledgement" actions={<DraftWordingBadge text={VALUABLES_ACK.text} />}>
          <p className="mb-[10px] text-caption text-ink-3">
            Version <span className="font-mono tnum">{VALUABLES_ACK.version}</span>. Saved word for word with the declaration; the
            printed receipt carries the same text.
          </p>
          <div data-valuables-wording className="whitespace-pre-line text-body text-ink">
            {VALUABLES_ACK.text}
          </div>
        </Panel>

        <FormFooter
          action={
            <SubmitButton className="max-sm:w-full">
              <FileCheck2 size={15} strokeWidth={2} aria-hidden />
              Record Declaration
            </SubmitButton>
          }
        >
          Recorded under your login as the attesting staff member. Items are not edited later: an item in custody is returned,
          and a wrong list is voided and recorded again.
        </FormFooter>
      </form>
    </>
  );
}
