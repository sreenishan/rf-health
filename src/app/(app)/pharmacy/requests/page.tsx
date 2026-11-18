import Link from "next/link";
import { ClipboardList, PackageCheck, PackageX, Siren } from "lucide-react";
import { ensureSeeded } from "@/lib/db/bootstrap";
import {
  issueMedicineRequest,
  markMedicineRequestNotAvailable,
  markMedicineRequestReady,
} from "@/app/actions/medicine-requests";
import { pharmacyWorklist, requestsOpenOrSince, type RequestRow } from "@/lib/medicine-request-data";
import { NOT_AVAILABLE_REASONS, REASON_MAX, SOURCE_LABEL, isOpenRequest } from "@/lib/medicine-request";
import { drugLabel, unitNoun } from "@/lib/drug-identity";
import { inr } from "@/lib/money";
import { cn, fmtDate, fmtDateTime } from "@/lib/utils";
import { StatusPill } from "@/components/ui/badge";
import { SubmitButton } from "@/components/ui/submit-button";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { Input, Select } from "@/components/ui/field";
import { EmptyState, PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { FigureCard, type FigureCardItem } from "@/components/figure-card";
import { RequestStatusPill, UrgencyPill } from "@/components/medicine-request-ui";
import { requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";

export const dynamic = "force-dynamic";

const NOTE = "text-caption text-ink-3";

/**
 * Medicine Requests: Pharmacy's worklist of the ward and casualty medicine
 * requests (hospital feedback step 4, owner decisions of 18 Nov 2026). The
 * open requests, STAT first, then Urgent, then Routine, oldest first; for
 * each, the batch it would be issued from (first expiry first, one batch
 * holding the whole quantity: no partial issue) and Pharmacy's three moves:
 * Mark Ready, Issue (charged to the patient's bill as a counter issue is) and
 * Not available (with the reason, which closes the request; nothing charged).
 * Under it, the requests closed in the last day. The administrator reads it
 * (the three actions are refused to it).
 */
export default async function PharmacyRequestsPage() {
  const user = await requirePageAccess();
  await ensureSeeded();
  const now = new Date();
  const open = await pharmacyWorklist(now);
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const closed = (await requestsOpenOrSince(since)).filter((r) => !isOpenRequest(r.request.status));

  const canReady = canAct(user.role, "markMedicineRequestReady");
  const canIssue = canAct(user.role, "issueMedicineRequest");
  const canClose = canAct(user.role, "markMedicineRequestNotAvailable");

  const stat = open.filter((r) => r.request.urgency === "stat").length;
  const ready = open.filter((r) => r.request.status === "ready").length;
  const blocked = open.filter((r) => !r.batch).length;
  const figures: FigureCardItem[] = [
    { label: "Open requests", value: open.length, icon: ClipboardList, tone: open.length ? "warn" : "ok" },
    { label: "STAT", value: stat, icon: Siren, tone: stat ? "critical" : "ok" },
    { label: "Ready to collect", value: ready, icon: PackageCheck },
    {
      label: "Nothing issuable",
      value: blocked,
      icon: PackageX,
      tone: blocked ? "critical" : "ok",
      note: blocked ? "no single batch holds the quantity" : "all coverable",
    },
  ];

  return (
    <>
      <PageHeader
        title="Medicine Requests"
        subtitle={
          open.length
            ? "Requests from the wards and Casualty, STAT first, then Urgent, then Routine, oldest first"
            : "No ward or casualty request is waiting on Pharmacy"
        }
      />

      <FigureCard label="Request summary" figures={figures} size="md" />

      <Panel
        className={cn("mb-stack min-w-0", open.length ? "border-warn-border" : undefined)}
        title="Open Requests"
        note={open.length ? "issued in full from one batch, first expiry first, and charged to the patient" : "nothing requested"}
        bodyClassName="p-0"
      >
        {open.length === 0 ? (
          <EmptyState
            icon={<PackageCheck strokeWidth={1.75} />}
            title="No request is open"
            message="A nurse or doctor raises a medicine request from the ward or Casualty. It appears here at once."
          />
        ) : (
          <Table aria-label="Open medicine requests">
            <THead>
              <tr>
                <TH>Urgency</TH>
                <TH>Patient / From</TH>
                <TH>Medicine</TH>
                <TH numeric>Qty</TH>
                <TH>Ordered By / Raised</TH>
                <TH>Issue From</TH>
                <TH>Status</TH>
                <TH srLabel="Actions" />
              </tr>
            </THead>
            <TBody>
              {open.map((r) => {
                const label = drugLabel(r.drug);
                const amount = r.request.qty * r.drug.unitRate;
                return (
                  <TR key={r.request.id} data-request-id={r.request.id} className="align-top">
                    <TD className="align-top">
                      <UrgencyPill urgency={r.request.urgency} />
                    </TD>
                    <TD className="align-top">
                      <Link href={`/patients/${r.patientId}`} className="font-medium text-ink hover:text-accent">
                        {r.patientName}
                      </Link>
                      <span className={cn("block tnum", NOTE)}>{r.uhid}</span>
                      <span className={cn("block", NOTE)}>
                        {r.request.source === "ward" ? (r.wardName ?? SOURCE_LABEL.ward) : SOURCE_LABEL.casualty}
                      </span>
                    </TD>
                    <TD className="align-top">
                      <span className="block font-medium text-ink">{label}</span>
                      <span className={cn("block", NOTE)}>
                        {r.drug.form} · {inr(r.drug.unitRate)} / {unitNoun(r.drug.form, 1)}
                      </span>
                      {r.request.notes && <span className="mt-[2px] block text-label text-ink-2">{r.request.notes}</span>}
                    </TD>
                    <TD numeric className="align-top font-semibold">
                      {r.request.qty}
                    </TD>
                    <TD className="align-top">
                      <span className="block text-ink-2">{r.orderingDoctor}</span>
                      <span className={cn("block tnum", NOTE)}>
                        {fmtDateTime(r.request.requestedAt)} · {r.requestedByName}
                      </span>
                    </TD>
                    <TD className="align-top">
                      {r.batch ? (
                        <span className={NOTE}>
                          <span className="block font-medium tnum text-ink">{r.batch.batchNo}</span>
                          exp {fmtDate(r.batch.expiryAt)} · {r.batch.qtyOnHand} on shelf
                        </span>
                      ) : (
                        <>
                          <StatusPill tone="critical">Nothing issuable</StatusPill>
                          <span className={cn("mt-[2px] block", NOTE)}>{r.onHand} in date in the store</span>
                        </>
                      )}
                    </TD>
                    <TD className="align-top">
                      <RequestStatusPill status={r.request.status} />
                      {r.request.readyAt && (
                        <span className={cn("block tnum", NOTE)}>since {fmtDateTime(r.request.readyAt)}</span>
                      )}
                    </TD>
                    <TD className="min-w-[220px] align-top">
                      {!canReady && !canIssue && !canClose ? (
                        <span className={NOTE}>Awaiting Pharmacy</span>
                      ) : (
                        <div className="flex flex-col items-start gap-[8px]">
                          <div className="flex flex-wrap items-center gap-[8px]">
                            {canReady && r.request.status === "requested" && (
                              <form action={markMedicineRequestReady}>
                                <NoImplicitSubmit />
                                <SubmissionToken />
                                <input type="hidden" name="requestId" value={r.request.id} />
                                <SubmitButton size="sm" variant="secondary" aria-label={`Mark ${label} for ${r.patientName} ready`}>
                                  Mark Ready
                                </SubmitButton>
                              </form>
                            )}
                            {canIssue && r.batch && (
                              <form action={issueMedicineRequest}>
                                <NoImplicitSubmit />
                                <SubmissionToken />
                                <input type="hidden" name="requestId" value={r.request.id} />
                                <ConfirmSubmit
                                  size="sm"
                                  prompt={`Issue ${label} × ${r.request.qty} from batch ${r.batch.batchNo} and charge ${inr(amount)} to ${r.patientName}'s bill?`}
                                  confirmLabel="Issue and Charge"
                                >
                                  Issue
                                </ConfirmSubmit>
                              </form>
                            )}
                          </div>
                          {canClose && (
                            <details className="w-full">
                              <summary className="cursor-pointer text-label font-medium text-critical">Not available…</summary>
                              <form action={markMedicineRequestNotAvailable} className="mt-[8px] space-y-[6px]">
                                <NoImplicitSubmit />
                                <SubmissionToken />
                                <input type="hidden" name="requestId" value={r.request.id} />
                                <Select name="reason" required defaultValue="" aria-label={`Why ${label} is not available`}>
                                  <option value="" disabled>
                                    Choose why…
                                  </option>
                                  {NOT_AVAILABLE_REASONS.map((reason) => (
                                    <option key={reason} value={reason}>
                                      {reason}
                                    </option>
                                  ))}
                                </Select>
                                <Input
                                  name="detail"
                                  maxLength={REASON_MAX}
                                  placeholder="Details (needed for Other)"
                                  aria-label="Details of why it is not available"
                                />
                                <SubmitButton size="sm" variant="danger-outline">
                                  Close as Not Available
                                </SubmitButton>
                              </form>
                            </details>
                          )}
                        </div>
                      )}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        )}
      </Panel>

      <Panel
        className="min-w-0"
        title="Closed in the Last Day"
        note={closed.length ? "issued, or closed as not available" : "nothing closed"}
        bodyClassName="p-0"
      >
        {closed.length === 0 ? (
          <EmptyState variant="line" title="No request has been issued or closed in the last day." />
        ) : (
          <ClosedTable rows={closed} />
        )}
      </Panel>
    </>
  );
}

function ClosedTable({ rows }: { rows: RequestRow[] }) {
  return (
    <Table aria-label="Closed medicine requests">
      <THead>
        <tr>
          <TH>Patient</TH>
          <TH>Medicine</TH>
          <TH numeric>Qty</TH>
          <TH>Status</TH>
          <TH>Closed</TH>
        </tr>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.request.id} data-request-id={r.request.id}>
            <TD>
              <Link href={`/patients/${r.patientId}`} className="font-medium text-ink hover:text-accent">
                {r.patientName}
              </Link>
              <span className={cn("block tnum", NOTE)}>{r.uhid}</span>
            </TD>
            <TD>{drugLabel(r.drug)}</TD>
            <TD numeric>{r.request.qty}</TD>
            <TD>
              <RequestStatusPill status={r.request.status} />
              {r.request.notAvailableReason && (
                <span className={cn("block", NOTE)}>{r.request.notAvailableReason}</span>
              )}
            </TD>
            <TD className="tnum text-label text-ink-2">
              {fmtDateTime(r.request.issuedAt ?? r.request.notAvailableAt)}
              <span className={cn("block", NOTE)}>{r.issuedByName ?? r.notAvailableByName}</span>
            </TD>
          </TR>
        ))}
      </TBody>
    </Table>
  );
}
