import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Printer } from "lucide-react";
import { markStudyPerformed, saveRadiologyReport } from "@/app/actions/diagnostics";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { inr } from "@/lib/money";
import { cn, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { radiologyContext, reportingConsultants } from "../../_lib/queries";
import { defaultTechnique, findingsHint, IMPRESSION_HINT } from "../../_lib/studies";
import { ModalityTag, RailList, RailRow, StageBadge } from "../../_lib/ui";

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
 */
export default async function RadiologyReportPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  await requirePageAccess();
  const { orderId: raw } = await params;
  const orderId = Number(raw);
  if (!Number.isInteger(orderId)) notFound();

  const ctx = await radiologyContext(orderId);
  if (!ctx) notFound();

  const { order, patient, encounter: enc, orderedBy, report, reportedBy } = ctx;
  const consultants = await reportingConsultants();
  const user = await getCurrentUser();
  // A login linked to a listed consultant signs in its own name (the server
  // allows no other). Anyone else chooses the reporting radiologist: nobody is
  // pre-selected, so the report is never signed in a name nobody picked.
  const ownConsultant = consultants.find((c) => c.id === user?.consultantId)?.id;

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
                  This study has been ordered but not acquired. Mark it performed once the patient
                  has been imaged. A report can only be written against a study that exists.
                </p>
                <form action={markStudyPerformed}>
                  <input type="hidden" name="orderId" value={order.id} />
                  <input type="hidden" name="returnTo" value={`/radiology/report/${order.id}`} />
                  <SubmitButton>Mark Performed</SubmitButton>
                </form>
              </div>
            </Panel>
          )}

          {/* ── The report form ────────────────────────────────────────────── */}
          {order.status === "performed" && !report && (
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
                    <Textarea
                      id="technique"
                      name="technique"
                      rows={2}
                      className="min-h-[52px]"
                      defaultValue={defaultTechnique(order.studyName, order.modality)}
                    />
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
                      className="min-h-[280px] leading-relaxed"
                      placeholder={findingsHint(order.modality)}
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
                      className="min-h-[72px] leading-relaxed"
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
                re-printable.
              </p>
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
