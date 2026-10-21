import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Printer } from "lucide-react";
import { addRadiologyAddendum, markStudyPerformed, saveRadiologyReport } from "@/app/actions/diagnostics";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ADDENDUM_REASONS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { ADDENDUM_TEXT_MAX } from "@/lib/result-corrections";
import { cn, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { AddendaList } from "@/components/result-corrections";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { radiologyContext, reportingConsultants } from "../../_lib/queries";
import { defaultTechnique, findingsHint, IMPRESSION_HINT, TECHNIQUE_HINT } from "../../_lib/studies";
import { DefaultTextarea } from "@/components/default-textarea";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { ModalityTag, RailList, RailRow, StageBadge } from "../../_lib/ui";
import { parseId } from "@/lib/ids";

export const dynamic = "force-dynamic";

/**
 * Reading a study.
 *
 * Findings are prose and can run to a page on a complex abdomen, so the box
 * they are written in is the tallest thing on the screen and everything factual
 * about the study sits in the rail beside it, out of the way.
 *
 * A report may only be written against a study that has actually been acquired,
 * and writing it is what marks the study reported — so nothing can read as
 * reported with no report behind it.
 *
 * A signed report's text never changes. Anything to add or correct goes in a
 * signed, dated addendum with a reason (GAP-008), shown beneath the original
 * here, on the print, on the patient record and on the doctor's screens.
 */
export default async function RadiologyReportPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  await requirePageAccess();
  const { orderId: raw } = await params;
  const orderId = parseId(raw);
  if (!orderId) notFound();

  const ctx = await radiologyContext(orderId);
  if (!ctx) notFound();

  const { order, patient, encounter: enc, orderedBy, report, reportedBy, addenda } = ctx;
  const consultants = await reportingConsultants();
  const user = await getCurrentUser();
  // A login linked to a listed consultant signs in its own name (the server
  // allows no other). Anyone else chooses the reporting radiologist: nobody is
  // pre-selected, so the report is never signed in a name nobody picked.
  const ownConsultant = consultants.find((c) => c.id === user?.consultantId)?.id;
  const canAddAddendum = !!report && order.status === "reported" && canAct(user?.role, "addRadiologyAddendum");
  // Performing and reporting the study are the radiology desk's; anyone else
  // (the administrator, D-09) reads the study with no form on it.
  const performs = canAct(user?.role, "markStudyPerformed");
  const reports = canAct(user?.role, "saveRadiologyReport");

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/radiology" className="hover:text-accent hover:underline">
            Radiology Worklist
          </Link>
        }
        title={order.studyName}
        subtitle={
          <>
            {order.modality} · {enc.type.toUpperCase()} · {enc.department} · Encounter #{enc.id} ·
            Ordered {fmtDateTime(order.orderedAt)}
          </>
        }
        actions={
          report ? (
            <Link
              href={`/print/radiology-report/${order.id}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              <Printer size={14} strokeWidth={2} />
              Open Report
            </Link>
          ) : undefined
        }
      />

      <PatientHeader patient={patient} right={<StageBadge stage={order.status} />} />

      <ReadOnlyNotice show={!performs && !reports} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        <div className="min-w-0 space-y-4">
          {/* ── Not acquired yet ───────────────────────────────────────────── */}
          {order.status === "ordered" && (
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Study Not Performed</h2>}
              bodyClassName="px-[20px] py-[14px]"
            >
              <div className="flex items-center justify-between gap-4">
                <p className="text-[12px] leading-relaxed text-ink-2">
                  {performs
                    ? "This study has been ordered but not acquired. Mark it performed once the patient has been imaged. A report can only be written against a study that exists."
                    : "This study has been ordered but not acquired. Radiology marks it performed once the patient has been imaged, and reports it here."}
                </p>
                {performs && (
                  <form action={markStudyPerformed}>
                    <input type="hidden" name="orderId" value={order.id} />
                    <input type="hidden" name="returnTo" value={`/radiology/report/${order.id}`} />
                    <SubmitButton>Mark Performed</SubmitButton>
                  </form>
                )}
              </div>
            </Panel>
          )}

          {/* ── The report form ────────────────────────────────────────────── */}
          {order.status === "performed" && !report && !reports && (
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Awaiting Report</h2>}
              bodyClassName="px-[20px] py-[14px]"
            >
              <p className="text-[12px] leading-relaxed text-ink-2">
                This study has been performed and is waiting for a radiologist to report it on this
                screen. Nothing prints until it is reported.
              </p>
            </Panel>
          )}
          {order.status === "performed" && !report && reports && (
            <form action={saveRadiologyReport}>
              <input type="hidden" name="orderId" value={order.id} />
              <Panel
                title={
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-[12px] font-semibold text-ink">Report</h2>
                    <span className="text-[11px] text-ink-3">
                      signed once and never edited; it is the document the ward acts on
                    </span>
                  </div>
                }
                bodyClassName="px-[20px] py-[16px]"
              >
                <div className="space-y-3.5">
                  <div>
                    <label className="microlabel mb-1 block" htmlFor="technique">
                      Technique
                    </label>
                    <DefaultTextarea
                      id="technique"
                      name="technique"
                      rows={2}
                      className="min-h-[52px]"
                      aria-describedby="technique-hint"
                      defaultValue={defaultTechnique(order.studyName, order.modality)}
                    />
                    <p id="technique-hint" className="mt-1 text-[11px] leading-snug text-ink-3">
                      {TECHNIQUE_HINT}
                    </p>
                  </div>

                  <div>
                    <label className="microlabel mb-1 block" htmlFor="findings">
                      Findings
                    </label>
                    <Textarea
                      id="findings"
                      name="findings"
                      required
                      rows={14}
                      className={cn("min-h-[280px] leading-relaxed", PROMPT_PLACEHOLDER)}
                      placeholder={findingsHint(order.studyName, order.modality)}
                    />
                    <p className="mt-1 text-[11px] leading-snug text-ink-3">
                      Describe each structure examined in turn. Long findings break cleanly across
                      pages on the printed report.
                    </p>
                  </div>

                  <div>
                    <label className="microlabel mb-1 block" htmlFor="impression">
                      Impression
                    </label>
                    <Textarea
                      id="impression"
                      name="impression"
                      required
                      rows={3}
                      className={cn("min-h-[72px] leading-relaxed", PROMPT_PLACEHOLDER)}
                      placeholder={IMPRESSION_HINT}
                    />
                  </div>

                  <div className="w-[320px]">
                    <label className="microlabel mb-1 block" htmlFor="reportedBy">
                      Reporting Radiologist
                    </label>
                    <Select
                      id="reportedBy"
                      name="reportedBy"
                      required
                      defaultValue={ownConsultant ? String(ownConsultant) : ""}
                    >
                      <option value="" disabled>
                        Select…
                      </option>
                      {consultants.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}, {c.qualification}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </Panel>
              <div className="mt-3 flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3 py-2.5 shadow-[var(--shadow-card)]">
                <p className="text-[11px] leading-snug text-ink-3">
                  Signing marks the study reported and opens the printed report on the hospital
                  letterhead.
                </p>
                <SubmitButton>Sign &amp; Report</SubmitButton>
              </div>
            </form>
          )}

          {/* ── Signed ─────────────────────────────────────────────────────── */}
          {report && (
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Report</h2>
                  <span className="text-[11px] text-ink-3">
                    reported {fmtDateTime(report.reportedAt)}
                    {reportedBy ? ` by ${reportedBy.name}` : ""}
                  </span>
                </div>
              }
              actions={
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-ok">
                  <CheckCircle2 size={13} strokeWidth={2.5} />
                  Signed
                </span>
              }
              bodyClassName="px-[20px] py-[16px]"
            >
              <dl className="space-y-3">
                {report.technique && (
                  <div>
                    <dt className="microlabel mb-1">Technique</dt>
                    <dd className="whitespace-pre-wrap text-[12.5px] leading-relaxed text-ink-2">
                      {report.technique}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="microlabel mb-1">Findings</dt>
                  <dd className="whitespace-pre-wrap text-[13px] leading-relaxed text-ink">
                    {report.findings}
                  </dd>
                </div>
                <div className="border-t border-line pt-3">
                  <dt className="microlabel mb-1">Impression</dt>
                  <dd className="whitespace-pre-wrap text-[13px] font-medium leading-relaxed text-ink">
                    {report.impression}
                  </dd>
                </div>
              </dl>
            </Panel>
          )}

          {/* ── Addenda, beneath the original, oldest first ─────────────────── */}
          {report && addenda.length > 0 && (
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Addenda ({addenda.length})</h2>
                  <span className="text-[11px] text-ink-3">signed after the report; the report above is unchanged</span>
                </div>
              }
              bodyClassName="px-[20px] py-[14px]"
            >
              <AddendaList addenda={addenda} />
            </Panel>
          )}

          {canAddAddendum && (
            <form action={addRadiologyAddendum}>
              <input type="hidden" name="orderId" value={order.id} />
              <input type="hidden" name="basis" value={addenda.length} />
              <Panel
                title={
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-[12px] font-semibold text-ink">Add Addendum</h2>
                    <span className="text-[11px] text-ink-3">
                      signed and dated; the report above never changes, and the referring doctor is alerted
                    </span>
                  </div>
                }
                bodyClassName="px-[20px] py-[16px]"
              >
                <div className="space-y-3.5">
                  <div className="w-[320px] max-w-full">
                    <label className="microlabel mb-1 block" htmlFor="addendum-reason">
                      Reason
                    </label>
                    <Select id="addendum-reason" name="reason" required defaultValue="">
                      <option value="" disabled>
                        Select…
                      </option>
                      {ADDENDUM_REASONS.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="microlabel mb-1 block" htmlFor="addendum-text">
                      Addendum
                    </label>
                    <Textarea
                      id="addendum-text"
                      name="text"
                      required
                      rows={4}
                      maxLength={ADDENDUM_TEXT_MAX}
                      className="min-h-[96px] leading-relaxed"
                      placeholder="What is added or corrected, read against the report above."
                    />
                  </div>
                  <div className="w-[320px] max-w-full">
                    <label className="microlabel mb-1 block" htmlFor="addendum-signer">
                      Signing Radiologist
                    </label>
                    <Select
                      id="addendum-signer"
                      name="signedBy"
                      required
                      defaultValue={ownConsultant ? String(ownConsultant) : ""}
                    >
                      <option value="" disabled>
                        Select…
                      </option>
                      {consultants.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}, {c.qualification}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
              </Panel>
              <div className="mt-3 flex items-center justify-between gap-4 rounded-md border border-line bg-white px-3 py-2.5 shadow-[var(--shadow-card)]">
                <p className="text-[11px] leading-snug text-ink-3">
                  Signed now, in the radiologist&apos;s name, and printed beneath the report.
                </p>
                <SubmitButton>Sign Addendum</SubmitButton>
              </div>
            </form>
          )}
        </div>

        {/* ── The rail ─────────────────────────────────────────────────────── */}
        <aside className="space-y-3">
          {report ? (
            <Panel
              title={<h2 className="text-[12px] font-semibold text-ink">Reported</h2>}
              bodyClassName="px-[20px] pb-[16px] pt-[14px]"
            >
              <p className="text-[12px] leading-relaxed text-ink-2">
                Signed on {fmtDateTime(report.reportedAt)}
                {reportedBy ? ` by ${reportedBy.name}` : ""}. The report is final and stays
                re-printable; anything to add goes in a signed addendum beneath it.
              </p>
              {addenda.length > 0 && (
                <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
                  {addenda.length} addend{addenda.length === 1 ? "um" : "a"}, the latest signed{" "}
                  {fmtDateTime(addenda[addenda.length - 1].signedAt)}.
                </p>
              )}
              <Link
                href={`/print/radiology-report/${order.id}`}
                className={cn(buttonVariants({ variant: "primary" }), "mt-3 w-full")}
              >
                <Printer size={14} strokeWidth={2} />
                Open Report
              </Link>
            </Panel>
          ) : null}

          <Panel title="Study" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Study" value={order.studyName} />
              <RailRow label="Modality" value={<ModalityTag modality={order.modality} />} />
              <RailRow label="Rate" value={inr(order.rate)} />
              <RailRow label="Ordered" value={fmtDateTime(order.orderedAt)} />
              <RailRow label="Consultant" value={orderedBy.name} />
              <RailRow
                label="Performed"
                value={order.performedAt ? fmtDateTime(order.performedAt) : "–"}
                tone={order.performedAt ? "default" : "muted"}
              />
              <RailRow label="Encounter" value={`${enc.type.toUpperCase()} · #${enc.id}`} />
            </RailList>
          </Panel>

          <Panel title="Clinical History" bodyClassName="px-[20px] py-[14px]">
            <p className="text-[12px] leading-relaxed text-ink-2">
              {order.clinicalHistory ?? "None recorded with the request."}
            </p>
          </Panel>
        </aside>
      </div>
    </>
  );
}
