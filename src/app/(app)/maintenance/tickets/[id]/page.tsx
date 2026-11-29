import Link from "next/link";
import { notFound } from "next/navigation";
import { Ban, CheckCircle2, History, MessageSquarePlus, Pause, Play, UserCheck, Wrench, X } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Badge } from "@/components/ui/badge";
import { Notice } from "@/components/ui/notice";
import { Field, FieldGrid, Input, Select, Textarea } from "@/components/ui/field";
import { SubmitButton } from "@/components/ui/submit-button";
import { buttonVariants } from "@/components/ui/button";
import { BackLink } from "@/components/back-link";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { SubmissionToken } from "@/components/submission-token";
import { resolveMaintenanceTicket, updateMaintenanceTicket } from "@/app/actions/maintenance";
import { requirePageAccess } from "@/lib/auth";
import { hasModule } from "@/lib/modules";
import { fmtIsoDate } from "@/lib/staff";
import { fmtDateTime } from "@/lib/utils";
import { assetRecord } from "@/lib/asset-data";
import { assetTickets, maintenanceTeam, planRecord, ticketEvents, ticketRecord } from "@/lib/maintenance-data";
import { ASSET_CONDITION_LABEL, ASSET_CONDITION_TONE, ASSET_STATUS_LABEL } from "@/lib/assets";
import {
  EVENT_ACTION_LABEL,
  NOTE_MAX,
  PLAN_KIND_LABEL,
  PRIORITY_LABEL,
  PRIORITY_TONE,
  PROBLEM_MAX,
  RESOLVE_OUTCOMES,
  RESOLVE_OUTCOME_LABEL,
  TICKET_KIND_LABEL,
  TICKET_STATUS_LABEL,
  TICKET_STATUS_TONE,
  VENDOR_MAX,
  canResolve,
  fmtCost,
  isOpenTicket,
  stepsFor,
} from "@/lib/maintenance";
import { TicketTable } from "../../_components/ticket-table";

export const dynamic = "force-dynamic";

const NOTE = "mt-[12px] text-caption text-ink-3";
const FORM_FOOT = "mt-[16px] flex flex-wrap justify-end gap-[8px] border-t border-line pt-[16px]";

/**
 * A maintenance ticket (owner decisions, 29 Nov 2026): what is wrong with
 * which equipment, who reported it and who has it; once resolved, what was
 * done, the cost and the vendor; every step in order; the other jobs on the
 * same equipment; and the steps its status allows (STEP_RULES): assign,
 * start, put on hold with a reason, resume, add a note, cancel with a reason,
 * and resolve. The administrator and logins granted Maintenance.
 */
export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requirePageAccess();
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) notFound();
  const t = await ticketRecord(n);
  if (!t) notFound();
  const [events, found, history, team, plan, seesAssets] = await Promise.all([
    ticketEvents(t.id),
    assetRecord(t.assetId),
    assetTickets(t.assetId),
    maintenanceTeam(),
    t.planId ? planRecord(t.planId) : Promise.resolve(undefined),
    hasModule(me, "assets"),
  ]);
  const a = found?.asset;
  const open = isOpenTicket(t.status);
  const steps = stepsFor(t.status);
  const others = history.filter((h) => h.id !== t.id);
  const condemned = t.status === "resolved" && a?.condition === "condemned";

  const facts: [string, ReactNode][] = [
    ["Equipment", seesAssets ? <Link href={`/assets/${t.assetId}`} className="font-medium text-accent hover:underline">{`${t.assetTag} ${t.assetName}`}</Link> : `${t.assetTag} ${t.assetName}`],
    ["Department", t.department],
    ["Location", t.location ?? <span className="text-ink-3">Not recorded</span>],
    [
      "Condition now",
      a ? (
        <span className="inline-flex flex-wrap items-center gap-[6px]">
          <Badge tone={ASSET_CONDITION_TONE[a.condition]} dot>
            {ASSET_CONDITION_LABEL[a.condition]}
          </Badge>
          {a.status === "disposed" && <span className="text-caption text-ink-3">({ASSET_STATUS_LABEL.disposed})</span>}
        </span>
      ) : (
        "Unknown"
      ),
    ],
    ["Kind", TICKET_KIND_LABEL[t.kind]],
    ...(plan ? ([["Plan", `${PLAN_KIND_LABEL[plan.kind]} every ${plan.intervalDays} days, next due ${fmtIsoDate(plan.nextDue)}${plan.active ? "" : " (deactivated)"}`]] as [string, ReactNode][]) : []),
    ["Reported", `${fmtDateTime(t.reportedAt)} by ${t.reportedByName ?? "unknown"}`],
    ["With", t.assignedToName ?? <span className="text-ink-3">Not assigned yet</span>],
  ];

  return (
    <>
      <PageHeader
        title={`Ticket #${t.id}: ${t.assetName}`}
        subtitle={
          <span className="inline-flex flex-wrap items-center gap-[8px]">
            <span>
              {TICKET_KIND_LABEL[t.kind]} · {t.assetTag} · {t.department}
            </span>
            <Badge tone={TICKET_STATUS_TONE[t.status]} dot>
              {TICKET_STATUS_LABEL[t.status]}
            </Badge>
            <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY_LABEL[t.priority]}</Badge>
          </span>
        }
        actions={<BackLink href="/maintenance">Back to Maintenance</BackLink>}
      />

      {condemned && (
        <Notice tone="warn" icon={Ban} title="Beyond repair" className="mb-[20px]">
          The equipment is recorded as Condemned. Its department&apos;s head can raise a replacement request on{" "}
          <Link href="/dept-requests" className="font-medium text-accent hover:underline">
            Department Requests
          </Link>
          .
        </Notice>
      )}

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
              <dt className="text-label text-ink-3">Problem</dt>
              <dd className="min-w-0 whitespace-pre-line break-words text-body text-ink">{t.problem}</dd>
            </dl>
          </Panel>

          {t.status === "resolved" && (
            <Panel title="Resolution" className="mt-stack">
              <dl className="grid gap-x-[16px] gap-y-[10px] sm:grid-cols-[140px_1fr]">
                <dt className="text-label text-ink-3">What was done</dt>
                <dd className="min-w-0 whitespace-pre-line break-words text-body text-ink">{t.resolution}</dd>
                <dt className="text-label text-ink-3">Cost</dt>
                <dd className="text-body text-ink tnum">{fmtCost(t.cost)}</dd>
                <dt className="text-label text-ink-3">Vendor</dt>
                <dd className="min-w-0 break-words text-body text-ink">{t.vendor ?? <span className="text-ink-3">In house</span>}</dd>
                <dt className="text-label text-ink-3">Resolved</dt>
                <dd className="text-body text-ink">
                  {fmtDateTime(t.resolvedAt)} by {t.resolvedByName ?? "unknown"}
                </dd>
              </dl>
            </Panel>
          )}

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
            <ol className="divide-y divide-line" aria-label="Ticket history">
              {events.map((e) => (
                <li key={e.id} data-event={e.action} className="px-gutter py-[12px]">
                  <div className="flex flex-wrap items-center gap-[8px]">
                    <span className="font-medium text-ink">{EVENT_ACTION_LABEL[e.action]}</span>
                    <span className="text-caption text-ink-3">
                      {fmtDateTime(e.at)} · {e.byName ?? "Unknown user"}
                    </span>
                  </div>
                  {e.note && <p className="mt-[4px] whitespace-pre-line break-words text-body-sm text-ink-2">{e.note}</p>}
                </li>
              ))}
            </ol>
          </Panel>

          <Panel title={`Other Jobs on This Equipment (${others.length})`} className="mt-stack" bodyClassName={others.length ? "p-0" : undefined}>
            {others.length === 0 ? (
              <p className="text-body-sm text-ink-3">No other maintenance has been recorded on this equipment.</p>
            ) : (
              <TicketTable rows={others} label="Other jobs on this equipment" showEquipment={false} />
            )}
          </Panel>
        </div>

        <div className="col-span-12 flex min-w-0 max-w-[720px] flex-col gap-stack 2xl:col-span-4 2xl:max-w-none 2xl:self-start">
          {!open ? (
            <Panel title="Closed">
              <p className="text-body-sm text-ink-3">
                This ticket is {TICKET_STATUS_LABEL[t.status].toLowerCase()}. Nothing more is recorded on it. A new fault is reported as a new ticket.
              </p>
            </Panel>
          ) : (
            <>
              {(steps.includes("start") || steps.includes("resume")) && (
                <Panel title={steps.includes("start") ? "Start Work" : "Resume Work"}>
                  <form action={updateMaintenanceTicket}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="ticketId" value={t.id} />
                    <input type="hidden" name="step" value={steps.includes("start") ? "start" : "resume"} />
                    <FieldGrid>
                      <Field label="Note" span={12} hint="Optional, e.g. who is on it.">
                        <Textarea name="note" maxLength={NOTE_MAX} rows={2} />
                      </Field>
                    </FieldGrid>
                    {t.kind === "breakdown" && <p className={NOTE}>The equipment is marked Under repair.</p>}
                    <div className={FORM_FOOT}>
                      <SubmitButton>
                        <Play size={15} strokeWidth={2} aria-hidden />
                        {steps.includes("start") ? "Start Work" : "Resume Work"}
                      </SubmitButton>
                    </div>
                  </form>
                </Panel>
              )}

              {canResolve(t.status) && (
                <Panel title="Resolve">
                  <form action={resolveMaintenanceTicket}>
                    {/* Enter never resolves the ticket: only a click does. */}
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="ticketId" value={t.id} />
                    <FieldGrid>
                      <Field label="What Was Done" required span={12}>
                        <Textarea name="resolution" required minLength={3} maxLength={PROBLEM_MAX} rows={3} />
                      </Field>
                      <Field label="Cost (₹)" required span={6} hint="Whole rupees. 0 under warranty or AMC.">
                        <Input name="cost" required inputMode="numeric" pattern="[0-9,]*" maxLength={13} autoComplete="off" />
                      </Field>
                      <Field label="Vendor" span={6} hint="Leave blank if done in house.">
                        <Input name="vendor" maxLength={VENDOR_MAX} autoComplete="off" />
                      </Field>
                      <Field label="Equipment Now" required span={12}>
                        <Select name="outcome" required defaultValue="working">
                          {RESOLVE_OUTCOMES.map((o) => (
                            <option key={o} value={o}>
                              {RESOLVE_OUTCOME_LABEL[o]}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    </FieldGrid>
                    <p className={NOTE}>
                      {t.kind === "breakdown"
                        ? "Working again marks the equipment Good; beyond repair marks it Condemned."
                        : "Beyond repair marks the equipment Condemned. The plan's next due date moves on from today."}
                    </p>
                    <div className={FORM_FOOT}>
                      <SubmitButton>
                        <CheckCircle2 size={15} strokeWidth={2} aria-hidden />
                        Resolve Ticket
                      </SubmitButton>
                    </div>
                  </form>
                </Panel>
              )}

              {steps.includes("assign") && (
                <Panel title="Assign">
                  {team.length === 0 ? (
                    <p className="text-body-sm text-ink-3">Nobody holds the Maintenance module yet. The administrator grants it on Module Access.</p>
                  ) : (
                    <form action={updateMaintenanceTicket}>
                      <NoImplicitSubmit />
                      <SubmissionToken />
                      <input type="hidden" name="ticketId" value={t.id} />
                      <input type="hidden" name="step" value="assign" />
                      <FieldGrid>
                        <Field label="Assign To" required span={12}>
                          <Select name="assignedTo" required defaultValue={t.assignedTo ? String(t.assignedTo) : ""}>
                            <option value="" disabled>
                              Choose someone…
                            </option>
                            {team.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                                {m.id === me.id ? " (you)" : ""}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Note" span={12} hint="Optional.">
                          <Textarea name="note" maxLength={NOTE_MAX} rows={2} />
                        </Field>
                      </FieldGrid>
                      <div className={FORM_FOOT}>
                        <SubmitButton variant="secondary">
                          <UserCheck size={15} strokeWidth={2} aria-hidden />
                          Assign
                        </SubmitButton>
                      </div>
                    </form>
                  )}
                </Panel>
              )}

              {steps.includes("hold") && (
                <Panel title="Put on Hold">
                  <form action={updateMaintenanceTicket}>
                    <NoImplicitSubmit />
                    <SubmissionToken />
                    <input type="hidden" name="ticketId" value={t.id} />
                    <input type="hidden" name="step" value="hold" />
                    <FieldGrid>
                      <Field label="Reason" required span={12} hint="e.g. Waiting for the vendor's engineer, or for a part.">
                        <Textarea name="note" required maxLength={NOTE_MAX} rows={2} />
                      </Field>
                    </FieldGrid>
                    <div className={FORM_FOOT}>
                      <SubmitButton variant="secondary">
                        <Pause size={15} strokeWidth={2} aria-hidden />
                        Put on Hold
                      </SubmitButton>
                    </div>
                  </form>
                </Panel>
              )}

              <Panel title="Add a Note">
                <form action={updateMaintenanceTicket}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="ticketId" value={t.id} />
                  <input type="hidden" name="step" value="note" />
                  <FieldGrid>
                    <Field label="Note" required span={12}>
                      <Textarea name="note" required maxLength={NOTE_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  <div className={FORM_FOOT}>
                    <SubmitButton variant="secondary">
                      <MessageSquarePlus size={15} strokeWidth={2} aria-hidden />
                      Add Note
                    </SubmitButton>
                  </div>
                </form>
              </Panel>

              <Panel title="Cancel Ticket">
                <form action={updateMaintenanceTicket}>
                  <NoImplicitSubmit />
                  <SubmissionToken />
                  <input type="hidden" name="ticketId" value={t.id} />
                  <input type="hidden" name="step" value="cancel" />
                  <FieldGrid>
                    <Field label="Reason" required span={12} hint="e.g. Reported in error: the equipment works.">
                      <Textarea name="note" required maxLength={NOTE_MAX} rows={2} />
                    </Field>
                  </FieldGrid>
                  <p className={NOTE}>The equipment&apos;s condition is left as it is.</p>
                  <div className={FORM_FOOT}>
                    <ConfirmSubmit variant="danger-outline" prompt={`Cancel ticket #${t.id}? This cannot be undone.`} confirmLabel="Cancel Ticket" backLabel="Keep It">
                      <X size={15} strokeWidth={2} aria-hidden />
                      Cancel Ticket
                    </ConfirmSubmit>
                  </div>
                </form>
              </Panel>
            </>
          )}
          {seesAssets && (
            <Link href={`/assets/${t.assetId}`} className={buttonVariants({ variant: "secondary" })}>
              <Wrench size={15} strokeWidth={2} aria-hidden />
              Open the Equipment&apos;s Asset Record
            </Link>
          )}
        </div>
      </div>
    </>
  );
}
