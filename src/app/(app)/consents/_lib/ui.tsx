import Link from "next/link";
import { FilePlus2, FileSignature, Printer } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { EmptyState, Panel } from "@/components/ui/panel";
import { STACK_660 } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import { DRAFT_MARK, SIGNER_LABEL, STATUS_LABEL, STATUS_TONE, generalConsentNo, isDraftWording, type EffectiveStatus } from "@/lib/consents";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import type { GeneralConsentView } from "./queries";

/**
 * The consent screens' shared pieces, on the design-system tokens and the
 * shared set (Badge, Panel, Table with STACK_660, EmptyState). Presentation
 * only: each caller has decided who may see and do what.
 */

export function ConsentStatusBadge({ status }: { status: EffectiveStatus }) {
  return (
    <span data-general-consent-status={status} className="inline-flex">
      <Badge tone={STATUS_TONE[status]} dot>
        {STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

/** The draft wording mark (OD-19), beside a title or above the text. */
export function DraftWordingBadge({ text }: { text: string }) {
  if (!isDraftWording(text)) return null;
  return (
    <span data-draft-wording className="inline-flex">
      <Badge tone="warn">{DRAFT_MARK}</Badge>
    </span>
  );
}

/** What a consent's status means for the patient, in one line. */
export function statusLine(c: GeneralConsentView): string {
  switch (c.effective) {
    case "pending":
      return "Created, waiting for the signed form. Not valid until the decision is recorded.";
    case "accepted":
      return `Valid until ${fmtDate(c.validUntil)}, unless revoked.`;
    case "expired":
      return `Expired on ${fmtDate(c.validUntil)}. A new consent is needed.`;
    case "declined":
      return "Declined by the patient or guardian. Not valid.";
    case "revoked":
      return `Revoked on ${fmtDate(c.revokedAt)}. It no longer applies from then; care already given and the records are unchanged.`;
    case "superseded":
      return "Replaced by a newer consent.";
  }
}

/**
 * The record's General Consent section: the patient's current consent (the
 * newest) with its status and next step, then every consent on record.
 */
export function GeneralConsentSection({
  patientId,
  rows,
  canCreate,
  canPrint,
}: {
  patientId: number;
  rows: GeneralConsentView[];
  canCreate: boolean;
  canPrint: boolean;
}) {
  const current = rows[0];
  const createLink = (
    <Link href={`/patients/${patientId}/consents/general/new`} className={buttonVariants({ variant: "secondary" })}>
      <FilePlus2 size={14} strokeWidth={2} aria-hidden />
      Create General Consent
    </Link>
  );
  return (
    <Panel
      title="General Consent"
      note="Consultation, examination, routine treatment and storage of information"
      bodyClassName="p-0"
      actions={canCreate && !current ? createLink : undefined}
    >
      {!current ? (
        <EmptyState
          icon={<FileSignature strokeWidth={1.5} />}
          title="No general consent on record"
          message={
            canCreate
              ? "Create one, print the form for the patient or guardian to sign, then record the decision."
              : "The front desk, a doctor or a nurse records the general consent."
          }
          action={canCreate ? createLink : undefined}
        />
      ) : (
        <>
          <div data-current-consent={current.id} className="flex flex-wrap items-start justify-between gap-[12px] border-b border-line px-gutter-sm py-[14px] sm:px-gutter">
            <div className="min-w-0">
              <p className="flex flex-wrap items-center gap-[8px] text-body font-semibold text-ink">
                <span className="font-mono text-body-sm tnum">{generalConsentNo(current.id)}</span>
                <ConsentStatusBadge status={current.effective} />
              </p>
              <p className="mt-[4px] text-label text-ink-3">{statusLine(current)}</p>
            </div>
            <div className="flex flex-wrap items-center gap-[8px]">
              <Link href={`/consents/general/${current.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Open Consent
              </Link>
              {canPrint && (
                <Link href={`/print/consent-general/${current.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                  <Printer size={14} strokeWidth={2} aria-hidden />
                  Print Form
                </Link>
              )}
            </div>
          </div>
          <div className="@container">
            <Table role="table" className={STACK_660.table} data-general-consents>
              <THead role="rowgroup" className={STACK_660.head}>
                <tr role="row">
                  <TH role="columnheader">Consent</TH>
                  <TH role="columnheader">Status</TH>
                  <TH role="columnheader">Signed by</TH>
                  <TH role="columnheader">Created</TH>
                  <TH role="columnheader">Valid until</TH>
                  <TH role="columnheader">
                    <span className="sr-only">Open</span>
                  </TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={STACK_660.body}>
                {rows.map((c) => {
                  const S = STACK_660;
                  return (
                    <TR key={c.id} role="row" className={S.row} data-consent-row={c.id}>
                      <td role="cell" className={cn(S.cell, S.full, "font-mono text-body-sm font-semibold tnum")}>
                        {generalConsentNo(c.id)}
                      </td>
                      <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                        <ConsentStatusBadge status={c.effective} />
                      </td>
                      <td role="cell" data-label="Signed by" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                        {c.signerName ? `${c.signerName}${c.signerType ? ` (${SIGNER_LABEL[c.signerType]})` : ""}` : "–"}
                      </td>
                      <td role="cell" data-label="Created" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                        {fmtDateTime(c.createdAt)}
                      </td>
                      <td role="cell" data-label="Valid until" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                        {fmtDate(c.validUntil)}
                      </td>
                      <td role="cell" className={cn(S.cell, S.end)}>
                        <TextLink href={`/consents/general/${c.id}`}>View</TextLink>
                      </td>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          </div>
        </>
      )}
    </Panel>
  );
}
