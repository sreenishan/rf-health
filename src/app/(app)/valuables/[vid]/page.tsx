import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, FilePlus2, PackageCheck, Printer } from "lucide-react";
import { eq } from "drizzle-orm";
import { db, first, patient } from "@/lib/db";
import { returnValuablesItem, voidValuables } from "@/app/actions/consents";
import { canAccess, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { auditEntries } from "@/lib/audit";
import { parseId } from "@/lib/ids";
import { cn, fmtDateTime } from "@/lib/utils";
import {
  GUARDIAN_REASON_LABEL,
  NAME_MAX,
  REASON_MAX,
  VALUABLES_SIGNER_LABEL,
  VALUABLE_TYPE_LABEL,
  canReturnItem,
  canVoidValuables,
  itemLine,
  valuablesNo,
  type GuardianReason,
} from "@/lib/consents";
import { PatientHeader } from "@/components/patient-header";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { SubmissionToken } from "@/components/submission-token";
import { Field, FieldGrid, Input, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { STACK_660 } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { valuablesById } from "../../consents/_lib/queries";
import { DraftWordingBadge, ValuablesStatusBadge, itemWhere, valuablesSummary } from "../../consents/_lib/ui";

export const dynamic = "force-dynamic";

const TICK_TILE =
  "flex cursor-pointer items-start gap-[12px] rounded-control border border-control-border bg-surface p-[12px] shadow-field hover:border-control-border-hover has-[:checked]:border-accent has-[:checked]:bg-accent-soft has-[:focus-visible]:border-accent";
const TICK = "mt-[2px] h-[16px] w-[16px] shrink-0 accent-[var(--color-accent)]";

/**
 * One valuables declaration (Phase 4, B5): its facts and status, every item
 * and where it is now, Return Item for each item still in the hospital's
 * custody (the front desk and nurses), Void Declaration (a nurse; before any
 * return), the acknowledgement as given, and its history (the audit log).
 * Opened by VALUABLES_VIEW_ROLES (NARROWER in @/lib/access); a doctor,
 * medical records and the administrator read it only.
 */
export default async function ValuablesPage({ params }: { params: Promise<{ vid: string }> }) {
  const me = await requirePageAccess();
  const id = parseId((await params).vid);
  if (!id) notFound();
  const v = await valuablesById(id);
  if (!v) notFound();
  const p = await db.select().from(patient).where(eq(patient.id, v.patientId)).then(first);
  if (!p) notFound();
  const history = await auditEntries({ entity: "valuables_declaration", entityId: v.id });

  const record = `/patients/${p.id}?tab=consents`;
  const canPrint = canAccess(me.role, `/print/valuables-receipt/${v.id}`);
  const returns = canAct(me.role, "returnValuablesItem") ? v.items.filter((i) => canReturnItem(v, i)) : [];
  const voids = canAct(me.role, "voidValuables") && canVoidValuables(v, v.items);
  const canRecordNew = canAct(me.role, "recordValuables") && canAccess(me.role, `/patients/${p.id}/valuables/new`);
  const readOnly = !canAct(me.role, "returnValuablesItem");

  const ids = (
    <>
      <input type="hidden" name="declarationId" value={v.id} />
      <input type="hidden" name="patientId" value={p.id} />
    </>
  );
  const S = STACK_660;

  return (
    <>
      <PageHeader
        title={`Valuables Declaration ${valuablesNo(v.id)}`}
        subtitle={valuablesSummary(v)}
        actions={
          <>
            <BackLink href={record}>Back to Patient Record</BackLink>
            {canPrint && (
              <Link href={`/print/valuables-receipt/${v.id}`} className={buttonVariants({ variant: "secondary", size: "md" })}>
                <Printer size={15} strokeWidth={2} aria-hidden />
                Print Receipt
              </Link>
            )}
          </>
        }
      />
      <PatientHeader patient={p} />

      <div className="mt-[16px] flex flex-col gap-[16px]">
        <ReadOnlyNotice show={readOnly} className="mb-0">
          Read only. The front desk and nurses record valuables and return items; your role views them.
        </ReadOnlyNotice>

        <Panel title="Status" actions={<ValuablesStatusBadge status={v.status} />} bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
          <RailList data-valuables-facts>
            <RailRow label="Declaration" value={valuablesNo(v.id)} />
            <RailRow label="Recorded" value={`${fmtDateTime(v.createdAt)}${v.createdByName ? `, by ${v.createdByName}` : ""}`} />
            <RailRow label="Signed by" value={`${v.signerName} (${VALUABLES_SIGNER_LABEL[v.signerType]})`} />
            {v.guardianRelationship && <RailRow label="Relationship" value={v.guardianRelationship} />}
            {v.guardianReason && (
              <RailRow label="Why the patient did not sign" value={GUARDIAN_REASON_LABEL[v.guardianReason as GuardianReason] ?? v.guardianReason} />
            )}
            {v.witnessName && <RailRow label="Witness" value={v.witnessName} />}
            {v.witness2Name && <RailRow label="Second witness" value={v.witness2Name} />}
            <RailRow label="Signed on paper" value={fmtDateTime(v.signedAt)} />
            {v.attestedByName && <RailRow label="Checked and signed in the presence of" value={v.attestedByName} />}
            {v.paperFormRef && <RailRow label="Paper form reference" value={v.paperFormRef} />}
            {v.admissionId && <RailRow label="Admission" value={`#${v.admissionId}`} />}
            {v.voidedAt && (
              <RailRow label="Voided" value={`${fmtDateTime(v.voidedAt)}${v.voidedByName ? `, by ${v.voidedByName}` : ""}`} tone="critical" />
            )}
            {v.voidReason && <RailRow label="Reason voided" value={v.voidReason} />}
          </RailList>
        </Panel>

        <Panel title="Items" note="As declared; an item in custody shows when it was returned" bodyClassName="p-0">
          <div className="@container">
            <Table role="table" className={S.table} data-valuables-items>
              <THead role="rowgroup" className={S.head}>
                <tr role="row">
                  <TH role="columnheader">Item</TH>
                  <TH role="columnheader">Type</TH>
                  <TH role="columnheader">Quantity</TH>
                  <TH role="columnheader">Where it is now</TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={S.body}>
                {v.items.map((i, n) => (
                  <TR key={i.id} role="row" className={S.row} data-valuables-item={i.id} data-item-state={i.returnedAt ? "returned" : i.disposition}>
                    <td role="cell" className={cn(S.cell, S.full, "text-body-sm font-medium text-ink")}>
                      <span className="mr-[6px] text-ink-3 tnum">{n + 1}.</span>
                      <span className="break-words">{i.description}</span>
                    </td>
                    <td role="cell" data-label="Type" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      {VALUABLE_TYPE_LABEL[i.itemType]}
                    </td>
                    <td role="cell" data-label="Quantity" className={cn(S.cell, S.labelled, "text-body-sm tnum text-ink-2")}>
                      {i.quantity}
                    </td>
                    <td role="cell" data-label="Where it is now" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      <span className="break-words">{itemWhere(i)}</span>
                      {i.receiverPhone && <span className="mt-[2px] block text-caption tnum text-ink-3">{i.receiverPhone}</span>}
                    </td>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        </Panel>

        {returns.length > 0 && (
          <Panel title="Return an Item" note="Hand an item in the hospital's custody back, against a signature on the receipt" bodyClassName="p-0">
            <ul className="divide-y divide-line">
              {returns.map((i) => (
                <li key={i.id} className="px-gutter-sm py-[14px] sm:px-gutter">
                  <form action={returnValuablesItem} data-return-form={i.id}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    {ids}
                    <input type="hidden" name="itemId" value={i.id} />
                    <p className="mb-[10px] text-body font-medium text-ink">
                      {itemLine(i)} <span className="text-caption font-normal text-ink-3">({VALUABLE_TYPE_LABEL[i.itemType]})</span>
                    </p>
                    <FieldGrid>
                      <Field label="Returned to" required span={6} hint="The patient, or the relative who collected it.">
                        <Input name="returnedTo" required maxLength={NAME_MAX} autoComplete="off" />
                      </Field>
                    </FieldGrid>
                    <div className="mt-[12px] flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between">
                      <label className={cn(TICK_TILE, "sm:flex-1")}>
                        <input type="checkbox" name="attested" required className={TICK} />
                        <span className="text-body text-ink">
                          Handed back and signed for in my presence.
                          <span className="ml-0.5 text-critical" aria-hidden>
                            *
                          </span>
                        </span>
                      </label>
                      <SubmitButton className="shrink-0 max-sm:w-full">
                        <PackageCheck size={15} strokeWidth={2} aria-hidden />
                        Return Item
                      </SubmitButton>
                    </div>
                  </form>
                </li>
              ))}
            </ul>
          </Panel>
        )}

        {voids && (
          <Panel title="Void Declaration" note="Recorded in error: the list stays on record, marked voided">
            <form action={voidValuables} data-void-form>
              <SubmissionToken />
              {ids}
              <p className="mb-[12px] text-caption text-ink-3">
                Items are never edited. Void a wrong list with the reason, then record the correct one as a new declaration.
              </p>
              <FieldGrid>
                <Field label="Reason" required span={12}>
                  <Textarea name="voidReason" required maxLength={REASON_MAX} rows={2} />
                </Field>
              </FieldGrid>
              <div className="mt-[14px] flex justify-end">
                <SubmitButton variant="danger" className="max-sm:w-full">
                  <Ban size={15} strokeWidth={2} aria-hidden />
                  Void Declaration
                </SubmitButton>
              </div>
            </form>
          </Panel>
        )}

        {v.status === "voided" && canRecordNew && (
          <div className="flex justify-end">
            <Link href={`/patients/${p.id}/valuables/new`} className={buttonVariants({ variant: "secondary" })}>
              <FilePlus2 size={14} strokeWidth={2} aria-hidden />
              Record New Declaration
            </Link>
          </div>
        )}

        <Panel title="Acknowledgement" actions={<DraftWordingBadge text={v.acknowledgementText} />}>
          <p className="mb-[10px] text-caption text-ink-3">
            As given, version <span className="font-mono tnum">{v.acknowledgementVersion}</span>.
          </p>
          <div data-valuables-wording className="whitespace-pre-line text-body text-ink">
            {v.acknowledgementText}
          </div>
        </Panel>

        {/* The dashboard's History link lands here (Phase 8). */}
        <div id="consent-history" className="scroll-mt-[84px]">
        <Panel title="Declaration history" note="Newest first" bodyClassName="p-0">
          <div data-valuables-history>
            <AuditTrail entries={history} showEntity={false} empty="No history yet." />
          </div>
        </Panel>
        </div>
      </div>
    </>
  );
}
