import Link from "next/link";
import { AlertTriangle, FilePlus2, FileSignature, Gem, Printer, Send } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { TextLink } from "@/components/ui/card";
import { EmptyState, Panel } from "@/components/ui/panel";
import { STACK_660 } from "@/components/ui/stacked-table";
import { Table, TBody, TH, THead, TR } from "@/components/ui/table";
import {
  DRAFT_MARK,
  PROCEDURE_MESSAGES,
  PROCEDURE_STATUS_LABEL,
  PROCEDURE_STATUS_TONE,
  SIGNER_LABEL,
  STATUS_LABEL,
  STATUS_TONE,
  generalConsentNo,
  isDraftWording,
  procedureConsentNo,
  procedureReplaceable,
  surgeryOpenForConsent,
  DISPOSITION_LABEL,
  VALUABLES_SIGNER_LABEL,
  VALUABLES_STATUS_LABEL,
  VALUABLES_STATUS_TONE,
  valuablesNo,
  DELIVERY_METHOD_LABEL,
  DELIVERY_RECORDED_LINE,
  DELIVERY_SCOPE_LABEL,
  DELIVERY_STATUS_LABEL,
  DELIVERY_STATUS_TONE,
  freeScopes,
  reportDeliveryNo,
  type DeliveryMethod,
  type DeliveryStatus,
  type EffectiveStatus,
  type ProcedureShown,
  type ValuablesStatus,
} from "@/lib/consents";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import type { GeneralConsentView, ProcedureConsentView, ReportDeliveryView, ValuablesItemView, ValuablesView } from "./queries";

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

/* ── Procedure consents (Phase 3) ───────────────────────────────────────── */

export function ProcedureStatusBadge({ status }: { status: ProcedureShown }) {
  return (
    <span data-procedure-consent-status={status} className="inline-flex">
      <Badge tone={PROCEDURE_STATUS_TONE[status]} dot>
        {PROCEDURE_STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

/** What a procedure consent's status means for its surgery, in one line. */
export function procedureStatusLine(c: ProcedureConsentView): string {
  switch (c.shown) {
    case "pending":
      return c.doctorSignedAt
        ? "Signed by the doctor, waiting for the patient's signed form. Not valid until the decision is recorded."
        : "Written, waiting for the doctor's signature. Not valid until the decision is recorded.";
    case "accepted":
      return `Valid for this surgery until ${fmtDate(c.validUntil)}, unless revoked.`;
    case "used":
      return `Used for the surgery on ${fmtDate(c.surgery.scheduledAt ?? c.surgery.statusAt)}.`;
    case "used_changed":
      return `Not valid for the surgery performed on ${fmtDate(c.surgery.scheduledAt ?? c.surgery.statusAt)}: the procedure was changed after this consent was written.`;
    case "surgery_cancelled":
      return "The surgery was cancelled. This consent covers no other surgery.";
    case "expired":
      return `Expired on ${fmtDate(c.validUntil)}. A new consent is needed before the surgery.`;
    case "declined":
      return "Declined by the patient or guardian. Not valid.";
    case "revoked":
      return `Revoked on ${fmtDate(c.revokedAt)}. It no longer applies from then; care already given and the records are unchanged.`;
    case "superseded":
      return "Replaced by a newer consent.";
  }
}

/** "Procedure changed since consent – new consent needed", where it still matters (pending, accepted, expired, or a completed surgery it did not cover). */
export function ProcedureChangedNote({ c }: { c: ProcedureConsentView }) {
  if (!c.changed || (c.shown !== "pending" && c.shown !== "accepted" && c.shown !== "expired" && c.shown !== "used_changed")) return null;
  return (
    <p data-procedure-changed className="mt-[6px] flex items-start gap-[6px] text-label font-medium text-warn">
      <AlertTriangle size={14} strokeWidth={2.25} aria-hidden className="mt-[2px] shrink-0" />
      <span>
        {PROCEDURE_MESSAGES.procedureChanged}. Written for {c.procedureName}; the surgery is now {c.surgery.procedureName}.
      </span>
    </p>
  );
}

/** The record's Procedure Consents section: every one, newest first, with its surgery. */
export function ProcedureConsentSection({ rows, canOpenSurgery }: { rows: ProcedureConsentView[]; canOpenSurgery: boolean }) {
  return (
    <Panel title="Procedure Consents" note="One for each surgery, written and signed by the doctor" bodyClassName="p-0">
      {rows.length === 0 ? (
        <EmptyState
          icon={<FileSignature strokeWidth={1.5} />}
          title="No procedure consent on record"
          message="A doctor writes one from the surgery's record, for that surgery only. A general consent never covers a procedure."
        />
      ) : (
        <div className="@container">
          <Table role="table" className={STACK_660.table} data-procedure-consents>
            <THead role="rowgroup" className={STACK_660.head}>
              <tr role="row">
                <TH role="columnheader">Consent</TH>
                <TH role="columnheader">Procedure</TH>
                <TH role="columnheader">Status</TH>
                <TH role="columnheader">Doctor</TH>
                <TH role="columnheader">Created</TH>
                <TH role="columnheader">
                  <span className="sr-only">Open</span>
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={STACK_660.body}>
              {rows.map((c) => {
                const S = STACK_660;
                return (
                  <TR key={c.id} role="row" className={S.row} data-procedure-consent-row={c.id}>
                    <td role="cell" className={cn(S.cell, S.full, "font-mono text-body-sm font-semibold tnum")}>
                      {procedureConsentNo(c.id)}
                    </td>
                    <td role="cell" data-label="Procedure" className={cn(S.cell, S.labelled, "text-body-sm text-ink")}>
                      <span className="break-words">{c.procedureName}</span>
                      <span className="mt-[2px] block text-caption text-ink-3">
                        {canOpenSurgery ? <TextLink href={`/surgeries/${c.surgeryId}`}>Surgery #{c.surgeryId}</TextLink> : `Surgery #${c.surgeryId}`}
                      </span>
                      <ProcedureChangedNote c={c} />
                    </td>
                    <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                      <ProcedureStatusBadge status={c.shown} />
                    </td>
                    <td role="cell" data-label="Doctor" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      {c.doctorName ?? "–"}
                    </td>
                    <td role="cell" data-label="Created" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                      {fmtDateTime(c.createdAt)}
                    </td>
                    <td role="cell" className={cn(S.cell, S.end)}>
                      <TextLink href={`/consents/procedure/${c.id}`}>View</TextLink>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/**
 * The surgery record's Consent panel (OD-10: informational only; it blocks
 * nothing): the surgery's latest procedure consent, its status and what it
 * means, a warning when the procedure changed since it was written, and Write
 * Procedure Consent for a doctor while the surgery is open and nothing valid
 * covers it.
 */
export function SurgeryConsentPanel({
  patientId,
  surgery,
  rows,
  canWrite,
}: {
  patientId: number;
  surgery: { id: number; status: string; procedureName: string };
  rows: ProcedureConsentView[];
  canWrite: boolean;
}) {
  const latest = rows[0];
  const open = surgeryOpenForConsent(surgery);
  const writable = canWrite && open && (!latest || procedureReplaceable(latest, surgery));
  const covered = !!latest && (latest.shown === "accepted" || latest.shown === "used") && !latest.changed;
  return (
    <div data-surgery-consent={latest?.id ?? "none"}>
      <Panel title="Consent" bodyClassName="px-gutter-sm py-[14px] sm:px-gutter">
        {latest ? (
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-[8px] text-body font-semibold text-ink">
              <span className="font-mono text-body-sm tnum">{procedureConsentNo(latest.id)}</span>
              <ProcedureStatusBadge status={latest.shown} />
            </p>
            <p className="mt-[4px] text-label text-ink-3">{procedureStatusLine(latest)}</p>
            <ProcedureChangedNote c={latest} />
          </div>
        ) : (
          <p className="text-body-sm text-ink-2">No procedure consent on record for this surgery.</p>
        )}
        {!covered && open && (
          <p className="mt-[8px] text-caption text-ink-3" data-consent-informational>
            For information: this does not stop the surgery being scheduled or completed.
          </p>
        )}
        {(latest || writable) && (
          <div className="mt-[12px] flex flex-wrap items-center gap-[8px]">
            {latest && (
              <Link href={`/consents/procedure/${latest.id}`} className={buttonVariants({ variant: "secondary", size: "sm" })}>
                Open Consent
              </Link>
            )}
            {writable && (
              <Link
                href={`/patients/${patientId}/consents/procedure/new?surgery=${surgery.id}`}
                className={buttonVariants({ variant: "secondary", size: "sm" })}
              >
                <FilePlus2 size={14} strokeWidth={2} aria-hidden />
                {latest ? "Write New Consent" : "Write Procedure Consent"}
              </Link>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}

/* ── Valuables declarations (Phase 4) ───────────────────────────────────── */

export function ValuablesStatusBadge({ status }: { status: ValuablesStatus }) {
  return (
    <span data-valuables-status={status} className="inline-flex">
      <Badge tone={VALUABLES_STATUS_TONE[status]} dot>
        {VALUABLES_STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

/** Where an item is now, in one line. */
export function itemWhere(i: ValuablesItemView): string {
  switch (i.disposition) {
    case "retained_by_patient":
      return DISPOSITION_LABEL.retained_by_patient;
    case "handed_to_relative":
      return `Handed to ${i.receiverName ?? "a relative"}${i.receiverRelationship ? ` (${i.receiverRelationship})` : ""}`;
    case "hospital_custody":
      return i.returnedAt
        ? `Returned to ${i.returnedTo ?? ""} on ${fmtDateTime(i.returnedAt)}`
        : `In hospital custody${i.custodianName ? `, received by ${i.custodianName}` : ""}`;
  }
}

/** "4 items: 2 in custody, 1 returned": what a declaration holds, in one line. */
export function valuablesSummary(v: ValuablesView): string {
  const n = v.items.length;
  const custody = v.items.filter((i) => i.disposition === "hospital_custody");
  const held = custody.filter((i) => !i.returnedAt).length;
  const back = custody.length - held;
  const parts = [`${n} item${n === 1 ? "" : "s"}`];
  const detail = [held ? `${held} in custody` : "", back ? `${back} returned` : ""].filter(Boolean);
  return detail.length ? `${parts[0]}: ${detail.join(", ")}` : parts[0];
}

/** The record's Valuables section: every declaration, newest first, with Record Valuables for the roles that record one. */
export function ValuablesSection({ patientId, rows, canCreate }: { patientId: number; rows: ValuablesView[]; canCreate: boolean }) {
  const createLink = (
    <Link href={`/patients/${patientId}/valuables/new`} className={buttonVariants({ variant: "secondary" })}>
      <FilePlus2 size={14} strokeWidth={2} aria-hidden />
      Record Valuables
    </Link>
  );
  return (
    <Panel
      title="Valuables"
      note="Jewellery, cash and other belongings declared, and who holds each item"
      bodyClassName="p-0"
      actions={canCreate && rows.length > 0 ? createLink : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Gem strokeWidth={1.5} />}
          title="No valuables declared"
          message={
            canCreate
              ? "Record the patient's jewellery, cash and other belongings, then print the receipt for signing."
              : "The front desk or a nurse records a valuables declaration."
          }
          action={canCreate ? createLink : undefined}
        />
      ) : (
        <div className="@container">
          <Table role="table" className={STACK_660.table} data-valuables-declarations>
            <THead role="rowgroup" className={STACK_660.head}>
              <tr role="row">
                <TH role="columnheader">Declaration</TH>
                <TH role="columnheader">Status</TH>
                <TH role="columnheader">Items</TH>
                <TH role="columnheader">Signed by</TH>
                <TH role="columnheader">Recorded</TH>
                <TH role="columnheader">
                  <span className="sr-only">Open</span>
                </TH>
              </tr>
            </THead>
            <TBody role="rowgroup" className={STACK_660.body}>
              {rows.map((v) => {
                const S = STACK_660;
                return (
                  <TR key={v.id} role="row" className={S.row} data-valuables-row={v.id}>
                    <td role="cell" className={cn(S.cell, S.full, "font-mono text-body-sm font-semibold tnum")}>
                      {valuablesNo(v.id)}
                    </td>
                    <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                      <ValuablesStatusBadge status={v.status} />
                    </td>
                    <td role="cell" data-label="Items" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      {valuablesSummary(v)}
                    </td>
                    <td role="cell" data-label="Signed by" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                      {v.signerName} ({VALUABLES_SIGNER_LABEL[v.signerType]})
                    </td>
                    <td role="cell" data-label="Recorded" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                      {fmtDateTime(v.createdAt)}
                    </td>
                    <td role="cell" className={cn(S.cell, S.end)}>
                      <TextLink href={`/valuables/${v.id}`}>View</TextLink>
                    </td>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}

/* ── Report delivery consents (Phase 7) ─────────────────────────────────── */

export function DeliveryStatusBadge({ status }: { status: DeliveryStatus }) {
  return (
    <span data-report-delivery-status={status} className="inline-flex">
      <Badge tone={DELIVERY_STATUS_TONE[status]} dot>
        {DELIVERY_STATUS_LABEL[status]}
      </Badge>
    </span>
  );
}

/** "Preference recorded – reports are handed over in person" (B9): nothing is sent while no channel is enabled. */
export function DeliveryRecordedLine({ className }: { className?: string }) {
  return (
    <p data-delivery-recorded-line className={cn("text-label text-ink-2", className)}>
      {DELIVERY_RECORDED_LINE}.
    </p>
  );
}

/**
 * The method on record for one laboratory or imaging order, as the order's
 * screen shows it (B5: the method only, no name, number or signature).
 */
export function DeliveryMethodText({ method }: { method: DeliveryMethod | null }) {
  return (
    <span data-report-delivery={method ?? "none"}>
      {method ? DELIVERY_METHOD_LABEL[method] : "No preference recorded: hand over in person"}
    </span>
  );
}

/**
 * The record's Report Delivery section: every report delivery consent, newest
 * first, with Record Preference for the roles that record one while some kind
 * of report is not yet covered by an active consent.
 */
export function ReportDeliverySection({
  patientId,
  rows,
  canCreate,
}: {
  patientId: number;
  rows: ReportDeliveryView[];
  canCreate: boolean;
}) {
  const active = rows.filter((r) => r.status === "active");
  const open = canCreate && freeScopes(active.map((r) => r.scope)).length > 0;
  const createLink = (
    <Link href={`/patients/${patientId}/report-delivery/new`} className={buttonVariants({ variant: "secondary" })}>
      <FilePlus2 size={14} strokeWidth={2} aria-hidden />
      Record Preference
    </Link>
  );
  return (
    <Panel
      title="Report Delivery"
      note="How the patient receives laboratory and imaging reports"
      bodyClassName="p-0"
      actions={open && rows.length > 0 ? createLink : undefined}
    >
      {rows.length === 0 ? (
        <EmptyState
          icon={<Send strokeWidth={1.5} />}
          title="No report delivery preference recorded"
          message={
            canCreate
              ? "Record how the patient will receive laboratory and imaging reports. Reports are handed over in person; nothing is sent."
              : "The front desk or a doctor records it. Until then, reports are handed over in person."
          }
          action={open ? createLink : undefined}
        />
      ) : (
        <>
          {active.length > 0 && <DeliveryRecordedLine className="border-b border-line px-gutter-sm py-[10px] sm:px-gutter" />}
          <div className="@container">
            <Table role="table" className={STACK_660.table} data-report-deliveries>
              <THead role="rowgroup" className={STACK_660.head}>
                <tr role="row">
                  <TH role="columnheader">Consent</TH>
                  <TH role="columnheader">Reports</TH>
                  <TH role="columnheader">Method</TH>
                  <TH role="columnheader">Status</TH>
                  <TH role="columnheader">Recorded</TH>
                  <TH role="columnheader">
                    <span className="sr-only">Open</span>
                  </TH>
                </tr>
              </THead>
              <TBody role="rowgroup" className={STACK_660.body}>
                {rows.map((r) => {
                  const S = STACK_660;
                  return (
                    <TR key={r.id} role="row" className={S.row} data-report-delivery-row={r.id}>
                      <td role="cell" className={cn(S.cell, S.full, "font-mono text-body-sm font-semibold tnum")}>
                        {reportDeliveryNo(r.id)}
                      </td>
                      <td role="cell" data-label="Reports" className={cn(S.cell, S.labelled, "text-body-sm text-ink")}>
                        {DELIVERY_SCOPE_LABEL[r.scope]}
                      </td>
                      <td role="cell" data-label="Method" className={cn(S.cell, S.labelled, "text-body-sm text-ink-2")}>
                        {DELIVERY_METHOD_LABEL[r.method]}
                      </td>
                      <td role="cell" data-label="Status" className={cn(S.cell, S.labelled)}>
                        <DeliveryStatusBadge status={r.status} />
                      </td>
                      <td role="cell" data-label="Recorded" className={cn(S.cell, S.labelled, "whitespace-nowrap text-body-sm tnum text-ink-2")}>
                        {fmtDateTime(r.createdAt)}
                      </td>
                      <td role="cell" className={cn(S.cell, S.end)}>
                        <TextLink href={`/report-delivery/${r.id}`}>View</TextLink>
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
