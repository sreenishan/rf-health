import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeftRight, ArrowRight, Ban, Check, History, PackageCheck, Pencil, Send, Trash2, Wrench, X } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, THead, TBody, TR, TH } from "@/components/ui/table";
import { STACK_600, stackCell } from "@/components/ui/stacked-table";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { AuditTrail } from "@/components/audit-trail";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { changeAssetCondition, decideAssetTransfer, disposeAsset, receiveAssetTransfer, requestAssetTransfer } from "@/app/actions/assets";
import { requirePageAccess } from "@/lib/auth";
import { isoDate } from "@/lib/scheduling";
import { fmtIsoDate } from "@/lib/staff";
import { fmtDateTime } from "@/lib/utils";
import { assetAudit, assetDepartments, assetRecord, assetTransfers, conditionHistory, headsOf, worksIn, type TransferRow } from "@/lib/asset-data";
import { hasModule } from "@/lib/modules";
import { assetPlans, assetTickets } from "@/lib/maintenance-data";
import { DUE_STATUS_TONE, PLAN_KIND_LABEL, dueStatus, dueText } from "@/lib/maintenance";
import { TicketTable } from "../../maintenance/_components/ticket-table";
import {
  ASSET_CATEGORY_LABEL,
  ASSET_CONDITIONS,
  ASSET_CONDITION_LABEL,
  ASSET_CONDITION_TONE,
  ASSET_STATUS_LABEL,
  ASSET_STATUS_TONE,
  EDITABLE_STATUSES,
  TRANSFER_STATUS_LABEL,
  TRANSFER_STATUS_TONE,
  assetFlags,
  canDecideTransfer,
  canReceiveTransfer,
  daysUntil,
  fmtRupees,
  isOpenTransfer,
} from "@/lib/assets";

export const dynamic = "force-dynamic";

const S = STACK_600;
const NOTE = "mt-[12px] text-caption text-ink-3";
const FORM_FOOT = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";

/** "12 Mar 2027 (in 20 days)", "3 Jan 2026 (ended)": a warranty or AMC date with how far off it is. */
function endDate(date: string | null, today: string): ReactNode {
  if (!date) return <span className="text-ink-3">Not recorded</span>;
  const d = daysUntil(date, today);
  const when = d === null ? "" : d < 0 ? "ended" : d === 0 ? "ends today" : d === 1 ? "ends tomorrow" : `in ${d} days`;
  return (
    <>
      {fmtIsoDate(date)}
      {when && <span className="text-ink-3"> ({when})</span>}
    </>
  );
}

/**
 * An asset (hospital feedback step 5b, owner approval 18 Nov 2026): its
 * details and flags; its open transfer with the step this login may take
 * (approve or reject; receive); its transfers, condition changes and the
 * whole history (every edit with old and new values, condition changes,
 * disposal and each transfer step); and the forms to record a condition,
 * request a transfer and dispose of it. A disposed asset is read only.
 */
export default async function AssetPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const found = await assetRecord(n);
  if (!found) notFound();
  const a = found.asset;
  const today = isoDate(new Date());
  const [transfers, conditions, depts, tickets, plans, maintenanceTeam] = await Promise.all([
    assetTransfers(a.id),
    conditionHistory(a.id),
    assetDepartments(),
    assetTickets(a.id),
    assetPlans(a.id),
    hasModule(me, "maintenance"),
  ]);
  const activePlans = plans.filter((p) => p.active);
  const history = await assetAudit(
    a.id,
    transfers.map((t) => t.id)
  );
  const open = transfers.find((t) => isOpenTransfer(t.status));
  const disposed = a.status === "disposed";
  const flags = assetFlags(a, today);
  const destinations = depts.filter((d) => d.active && d.id !== a.departmentId);

  const facts: [string, ReactNode][] = [
    ["Asset tag", a.assetTag],
    ["Category", ASSET_CATEGORY_LABEL[a.category]],
    ["Serial number", a.serialNo ?? <span className="text-ink-3">Not recorded</span>],
    ["Department", found.department],
    ["Location", a.location ?? <span className="text-ink-3">Not recorded</span>],
    ["Purchase date", a.purchaseDate ? fmtIsoDate(a.purchaseDate) : <span className="text-ink-3">Not recorded</span>],
    ["Cost", a.cost === null ? <span className="text-ink-3">Not recorded</span> : fmtRupees(a.cost)],
    ["Vendor", a.vendor ?? <span className="text-ink-3">Not recorded</span>],
    ["Warranty ends", endDate(a.warrantyEnd, today)],
    ["AMC ends", endDate(a.amcEnd, today)],
    ["Added", `${fmtDateTime(a.createdAt)}${found.createdByName ? ` by ${found.createdByName}` : ""}`],
  ];

  return (
    <>
      <PageHeader
        title={a.name}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              {a.assetTag} · {found.department}
            </span>
            <Badge tone={ASSET_STATUS_TONE[a.status]} dot>
              {ASSET_STATUS_LABEL[a.status]}
            </Badge>
            <Badge tone={ASSET_CONDITION_TONE[a.condition]} dot>
              {ASSET_CONDITION_LABEL[a.condition]}
            </Badge>
          </span>
        }
        actions={
          <>
            <BackLink href="/assets">Back to Assets</BackLink>
            {!disposed && (
              <Link href={`/assets/${a.id}/edit`} className={buttonVariants({ variant: "secondary" })}>
                <Pencil size={14} strokeWidth={2} aria-hidden />
                Edit
              </Link>
            )}
          </>
        }
      />

      {disposed && (
        <Notice tone="info" icon={Ban} title="Disposed" className="mb-[20px]">
          {fmtDateTime(a.disposedAt)}
          {found.disposedByName ? ` by ${found.disposedByName}` : ""}. Reason: {a.disposalReason}. The record and its history are kept; it
          cannot be edited or transferred.
        </Notice>
      )}
      {flags.length > 0 && (
        <Notice tone={flags.some((f) => f.tone === "critical") ? "critical" : "warn"} title="Needs attention" className="mb-[20px]">
          {flags.map((f) => f.text).join(" · ")}
        </Notice>
      )}

      {open && <OpenTransfer transfer={open} me={me} assetId={a.id} />}

      <div className="grid grid-cols-12 gap-stack">
        <div className="col-span-12 min-w-0 2xl:col-span-8">
          <Panel title="Details">
            <dl className="grid gap-x-[16px] gap-y-[10px] sm:grid-cols-[140px_1fr]">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-label text-ink-3">{k}</dt>
                  <dd className="min-w-0 break-words text-body text-ink">{v}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          <Panel title={`Transfers (${transfers.length})`} className="mt-stack" bodyClassName={transfers.length ? "p-0" : undefined}>
            {transfers.length === 0 ? (
              <p className="text-body-sm text-ink-3">This asset has never been transferred.</p>
            ) : (
              <div className="@container">
                <Table role="table" className={S.table}>
                  <THead role="rowgroup" className={S.head}>
                    <TR role="row">
                      <TH role="columnheader">Move</TH>
                      <TH role="columnheader">Requested</TH>
                      <TH role="columnheader">Status</TH>
                    </TR>
                  </THead>
                  <TBody role="rowgroup" className={S.body}>
                    {transfers.map((t) => (
                      <TR key={t.id} role="row" className={S.row}>
                        <td role="cell" className={stackCell(S, { full: true })}>
                          <span className="flex flex-wrap items-center gap-[6px] font-medium text-ink">
                            {t.fromDepartment}
                            <ArrowRight size={13} strokeWidth={2} aria-label="to" />
                            {t.toDepartment}
                          </span>
                          <span className="block break-words text-caption text-ink-3">{t.reason}</span>
                        </td>
                        <td role="cell" data-label="Requested" className={stackCell(S, { label: true }, "text-ink-2")}>
                          {fmtDateTime(t.requestedAt)}
                          <span className="block text-caption text-ink-3">by {t.requestedByName ?? "unknown"}</span>
                        </td>
                        <td role="cell" data-label="Status" className={stackCell(S, { label: true })}>
                          <Badge tone={TRANSFER_STATUS_TONE[t.status]} dot>
                            {TRANSFER_STATUS_LABEL[t.status]}
                          </Badge>
                          <TransferSteps t={t} />
                        </td>
                      </TR>
                    ))}
                  </TBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel
            title={`Maintenance (${tickets.length})`}
            className="mt-stack"
            bodyClassName={tickets.length ? "p-0" : undefined}
            actions={
              maintenanceTeam ? (
                <Link href="/maintenance" className="text-label font-medium text-accent hover:underline">
                  Open Maintenance
                </Link>
              ) : undefined
            }
          >
            {activePlans.length > 0 && (
              <ul className={tickets.length ? "flex flex-wrap gap-[8px] border-b border-line px-gutter py-[12px]" : "mb-[12px] flex flex-wrap gap-[8px]"} aria-label="Maintenance plans">
                {activePlans.map((p) => (
                  <li key={p.id}>
                    <Badge tone={DUE_STATUS_TONE[dueStatus(p.nextDue, today) ?? "ok"]} dot>
                      {PLAN_KIND_LABEL[p.kind]} every {p.intervalDays} days: {dueText(p.nextDue, today).toLowerCase()}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
            {tickets.length === 0 ? (
              <p className="text-body-sm text-ink-3">No breakdown or service has been recorded on this asset.</p>
            ) : (
              <TicketTable rows={tickets} label="Maintenance history" linked={maintenanceTeam} showEquipment={false} />
            )}
          </Panel>

          <Panel title="Condition history" className="mt-stack" bodyClassName={conditions.length ? "p-0" : undefined}>
            {conditions.length === 0 ? (
              <p className="text-body-sm text-ink-3">
                No change recorded. Recorded as {ASSET_CONDITION_LABEL[a.condition]} since it was added.
              </p>
            ) : (
              <ol className="divide-y divide-line">
                {conditions.map((c) => (
                  <li key={c.id} className="px-gutter py-[12px]">
                    <div className="flex flex-wrap items-center gap-[8px]">
                      <Badge tone="neutral">{ASSET_CONDITION_LABEL[c.fromCondition]}</Badge>
                      <ArrowRight size={13} strokeWidth={2} aria-label="to" className="text-ink-3" />
                      <Badge tone={ASSET_CONDITION_TONE[c.toCondition]} dot>
                        {ASSET_CONDITION_LABEL[c.toCondition]}
                      </Badge>
                      <span className="text-caption text-ink-3">
                        {fmtDateTime(c.changedAt)} · {c.changedByName ?? "Unknown user"}
                      </span>
                    </div>
                    {c.note && <p className="mt-[4px] break-words text-body-sm text-ink-2">{c.note}</p>}
                  </li>
                ))}
              </ol>
            )}
          </Panel>

          <Panel
            title={
              <h2 className="flex items-center gap-[8px] text-card-title font-semibold text-ink">
                <History size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
                History
              </h2>
            }
            className="mt-stack"
            bodyClassName="p-0"
          >
            <AuditTrail entries={history} empty="Nothing has been recorded for this asset yet." />
          </Panel>
        </div>

        <div className="col-span-12 min-w-0 max-w-[720px] 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {disposed ? (
            <Panel title="Read only">
              <p className="text-body-sm text-ink-3">A disposed asset keeps its record and history. Nothing more is recorded on it.</p>
            </Panel>
          ) : (
            <>
              <Panel title="Record Condition">
                <form action={changeAssetCondition}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="assetId" value={a.id} />
                  <FieldGrid>
                    <Field label="New Condition" required span={12}>
                      <Select name="condition" required defaultValue="">
                        <option value="" disabled>
                          Choose a condition…
                        </option>
                        {ASSET_CONDITIONS.filter((c) => c !== a.condition).map((c) => (
                          <option key={c} value={c}>
                            {ASSET_CONDITION_LABEL[c]}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Note" span={12} hint="Optional, e.g. the fault or the service visit.">
                      <Textarea name="note" maxLength={500} rows={2} />
                    </Field>
                  </FieldGrid>
                  <div className={FORM_FOOT}>
                    <SubmitButton>
                      <Wrench size={15} strokeWidth={2} aria-hidden />
                      Record Condition
                    </SubmitButton>
                  </div>
                </form>
              </Panel>

              <Panel title="Request Transfer" className="mt-stack">
                {open ? (
                  <p className="text-body-sm text-ink-3">This asset has an open transfer. It can have only one at a time.</p>
                ) : destinations.length === 0 ? (
                  <p className="text-body-sm text-ink-3">There is no other active department to transfer it to. Departments are kept in Masters.</p>
                ) : (
                  <form action={requestAssetTransfer}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="assetId" value={a.id} />
                    <FieldGrid>
                      <Field label="To Department" required span={12}>
                        <Select name="toDepartmentId" required defaultValue="">
                          <option value="" disabled>
                            Choose a department…
                          </option>
                          {destinations.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                            </option>
                          ))}
                        </Select>
                      </Field>
                      <Field label="Reason" required span={12}>
                        <Textarea name="reason" required maxLength={500} rows={2} />
                      </Field>
                    </FieldGrid>
                    <p className={NOTE}>
                      From {found.department}. The administrator or the head of the receiving department approves it; the receiving
                      department then records it as received, which moves the asset.
                    </p>
                    <div className={FORM_FOOT}>
                      <SubmitButton>
                        <Send size={15} strokeWidth={2} aria-hidden />
                        Request Transfer
                      </SubmitButton>
                    </div>
                  </form>
                )}
              </Panel>

              <Panel title="Dispose" className="mt-stack">
                {open ? (
                  <p className="text-body-sm text-ink-3">Have the open transfer rejected or received before disposing of the asset.</p>
                ) : (
                  <form action={disposeAsset}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="assetId" value={a.id} />
                    <FieldGrid>
                      <Field label="Reason" required span={12} hint="e.g. Condemned by the biomedical engineer, beyond repair.">
                        <Textarea name="reason" required maxLength={500} rows={2} />
                      </Field>
                    </FieldGrid>
                    <p className={NOTE}>Disposal is final. The asset is never deleted: its record and history are kept.</p>
                    <div className={FORM_FOOT}>
                      <ConfirmSubmit variant="danger" prompt={`Dispose of ${a.assetTag} ${a.name}? This cannot be undone.`} confirmLabel="Dispose">
                        <Trash2 size={15} strokeWidth={2} aria-hidden />
                        Dispose
                      </ConfirmSubmit>
                    </div>
                  </form>
                )}
              </Panel>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Who decided and who received a transfer, and the decision's comment, under its status. */
function TransferSteps({ t }: { t: TransferRow }) {
  return (
    <>
      {t.decidedAt && (
        <span className="mt-[4px] block text-caption text-ink-3">
          {t.status === "rejected" ? "Rejected" : "Approved"} {fmtDateTime(t.decidedAt)} by {t.decidedByName ?? "unknown"}
        </span>
      )}
      {t.decisionComment && <span className="block break-words text-caption text-ink-3">“{t.decisionComment}”</span>}
      {t.receivedAt && (
        <span className="block text-caption text-ink-3">
          Received {fmtDateTime(t.receivedAt)} by {t.receivedByName ?? "unknown"}
        </span>
      )}
    </>
  );
}

/**
 * The open transfer, with the step this login may take: approve or reject
 * (the administrator or the head of the receiving department, not the one
 * who requested it), or record it as received (the administrator or the
 * receiving department's staff). Anyone else is told who takes the step.
 */
async function OpenTransfer({
  transfer: t,
  me,
  assetId,
}: {
  transfer: TransferRow;
  me: { id: number; role: string };
  assetId: number;
}) {
  const heads = t.status === "requested" ? await headsOf(t.toDepartmentId) : [];
  const headUserIds = heads.flatMap((h) => (h.userId === null ? [] : [h.userId]));
  const decides = canDecideTransfer(me, t, headUserIds);
  const receives = t.status === "approved" && canReceiveTransfer(me, t, await worksIn(me.id, t.toDepartmentId));
  const withLogin = heads.filter((h) => h.userId !== null);

  return (
    <Panel
      title={
        <h2 id="transfer" className="flex flex-wrap items-center gap-[8px] text-card-title font-semibold text-ink">
          <ArrowLeftRight size={16} strokeWidth={2} aria-hidden className="text-ink-3" />
          Open transfer
          <Badge tone={TRANSFER_STATUS_TONE[t.status]} dot>
            {TRANSFER_STATUS_LABEL[t.status]}
          </Badge>
        </h2>
      }
      className="mb-[20px] border-warn-border"
    >
      <dl className="grid gap-x-[16px] gap-y-[8px] sm:grid-cols-[140px_1fr]">
        <dt className="text-label text-ink-3">Move</dt>
        <dd className="flex flex-wrap items-center gap-[6px] text-body font-medium text-ink">
          {t.fromDepartment}
          <ArrowRight size={13} strokeWidth={2} aria-label="to" />
          {t.toDepartment}
        </dd>
        <dt className="text-label text-ink-3">Reason</dt>
        <dd className="min-w-0 break-words text-body text-ink">{t.reason}</dd>
        <dt className="text-label text-ink-3">Requested</dt>
        <dd className="text-body text-ink">
          {fmtDateTime(t.requestedAt)} by {t.requestedByName ?? "unknown"}
        </dd>
        {t.decidedAt && (
          <>
            <dt className="text-label text-ink-3">Approved</dt>
            <dd className="min-w-0 break-words text-body text-ink">
              {fmtDateTime(t.decidedAt)} by {t.decidedByName ?? "unknown"}
              {t.decisionComment && <span className="block text-body-sm text-ink-2">“{t.decisionComment}”</span>}
            </dd>
          </>
        )}
      </dl>

      {t.status === "requested" &&
        (decides ? (
          <form action={decideAssetTransfer} className="mt-[16px] border-t border-line pt-[16px]">
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="transferId" value={t.id} />
            <input type="hidden" name="assetId" value={assetId} />
            <FieldGrid>
              <Field label="Comment" span={12} hint="Required to reject: the requester sees why.">
                <Textarea name="comment" maxLength={500} rows={2} />
              </Field>
            </FieldGrid>
            <div className="mt-[16px] flex flex-wrap justify-end gap-[8px]">
              <SubmitButton name="decision" value="reject" variant="danger-outline">
                <X size={15} strokeWidth={2} aria-hidden />
                Reject
              </SubmitButton>
              <SubmitButton name="decision" value="approve">
                <Check size={15} strokeWidth={2} aria-hidden />
                Approve
              </SubmitButton>
            </div>
          </form>
        ) : (
          <p className={NOTE}>
            Waiting for a decision by the administrator
            {withLogin.length > 0
              ? ` or the head of ${t.toDepartment} (${withLogin.map((h) => h.name).join(", ")})`
              : `. ${t.toDepartment} has no head with a login, so the administrator decides`}
            .{t.requestedBy === me.id && me.role !== "admin" ? " You requested it, so someone else decides." : ""}
          </p>
        ))}

      {t.status === "approved" &&
        (receives ? (
          <form action={receiveAssetTransfer} className="mt-[16px] border-t border-line pt-[16px]">
            <NoImplicitSubmit />
            <SubmissionToken />
            <input type="hidden" name="transferId" value={t.id} />
            <input type="hidden" name="assetId" value={assetId} />
            <FieldGrid>
              <Field label="Status on Arrival" required span={4}>
                <Select name="status" required defaultValue="in_use">
                  {EDITABLE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {ASSET_STATUS_LABEL[s]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="New Location" span={8} hint={`Where in ${t.toDepartment}. Leave blank if it is not placed yet.`}>
                <Input name="location" maxLength={120} autoComplete="off" />
              </Field>
            </FieldGrid>
            <div className="mt-[16px] flex flex-wrap justify-end gap-[8px]">
              <SubmitButton>
                <PackageCheck size={15} strokeWidth={2} aria-hidden />
                Mark Received in {t.toDepartment}
              </SubmitButton>
            </div>
          </form>
        ) : (
          <p className={NOTE}>
            On its way. The administrator or {t.toDepartment}&apos;s staff with Assets access record it as received when it arrives.
          </p>
        ))}
    </Panel>
  );
}

