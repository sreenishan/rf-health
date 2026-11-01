import Link from "next/link";
import { DateTimeUnits, HeldName } from "@/components/nowrap-units";
import { notFound } from "next/navigation";
import { CheckCircle2, ChevronRight, Printer } from "lucide-react";
import { addRadiologyAddendum, markStudyPerformed, saveRadiologyReport } from "@/app/actions/diagnostics";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { ADDENDUM_REASONS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { ADDENDUM_TEXT_MAX } from "@/lib/result-corrections";
import { cn, fmtDate, fmtDateTime, fmtTime } from "@/lib/utils";
import { BackLink } from "@/components/back-link";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { AddendaList } from "@/components/result-corrections";
import { StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Label, Select, Textarea } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { radiologyContext, reportingConsultants } from "../../_lib/queries";
import { defaultTechnique, findingsHint, IMPRESSION_HINT, TECHNIQUE_HINT } from "../../_lib/studies";
import { DefaultTextarea } from "@/components/default-textarea";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { ClinicalHistoryStrip, ModalityTag, StageBadge } from "../../_lib/ui";
import { ChosenSigner } from "../../_lib/chosen-signer";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { parseId } from "@/lib/ids";
import { deliveryMethodFor } from "@/app/(app)/consents/_lib/queries";
import { DeliveryMethodText } from "@/app/(app)/consents/_lib/ui";

export const dynamic = "force-dynamic";

/**
 * Reading a study.
 *
 * Findings are prose and can run to a page on a complex abdomen, so the box
 * they are written in is the tallest thing on the screen and everything factual
 * about the study sits in the rail beside it, out of the way. The clinical
 * question is the exception (UI-16): it is the reason for the study, so it sits
 * in the main column, directly above Technique while the report is written,
 * and is read before signing at every width.
 *
 * A report may only be written against a study that has actually been acquired,
 * and writing it is what marks the study reported — so nothing can read as
 * reported with no report behind it.
 *
 * A signed report's text never changes. Anything to add or correct goes in a
 * signed, dated addendum with a reason (GAP-008), shown beneath the original
 * here, on the print, on the patient record and on the doctor's screens.
 *
 * No page breadcrumb: the app header carries the one breadcrumb navigation,
 * and Back to Radiology Worklist (BackLink) is the way back.
 */

/** A form's footer band: the sentence that says what the button does, then the button. */
const FORM_FOOTER =
  "flex flex-col gap-[12px] border-t border-line bg-surface-3 px-gutter-sm py-[12px] sm:flex-row sm:items-center sm:justify-between sm:px-gutter";

/** The sentence in a footer band. */
const FOOTER_NOTE = "text-label text-ink-3";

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
  // How the patient receives this report (Phase 7, B5): the method only, never a name, number or signature.
  const delivery = await deliveryMethodFor(patient.id, "radiology");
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
  const writing = order.status === "performed" && !report && reports;

  return (
    <>
      <PageHeader
        title={order.studyName}
        subtitle={
          <>
            {/* Short facts as units: a line never breaks inside "Encounter #N" or the date and time, and never
                starts with a dot. */}
            {order.modality}
            {"\u00a0"}· {enc.type.toUpperCase()}
            {"\u00a0"}· {enc.department}
            {"\u00a0"}· <span className="whitespace-nowrap">Encounter #{enc.id}</span>
            {"\u00a0"}· <span className="whitespace-nowrap">Ordered {fmtDate(order.orderedAt)},</span>{" "}
            <span className="whitespace-nowrap">{fmtTime(order.orderedAt)}</span>
          </>
        }
        actions={
          <>
            {/* Where the page breadcrumb used to be: the way back to the worklist. */}
            <BackLink href="/radiology">Back to Radiology Worklist</BackLink>
            {report && (
              <Link
                href={`/print/radiology-report/${order.id}`}
                className={buttonVariants({ variant: "secondary" })}
              >
                <Printer size={14} strokeWidth={2} aria-hidden />
                Open Report
              </Link>
            )}
          </>
        }
      />

      <PatientHeader patient={patient} right={<StageBadge stage={order.status} />} />

      <ReadOnlyNotice show={!performs && !reports} />

      <div className="grid grid-cols-1 items-start gap-stack xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-stack">
          {/* ── The clinical question, first in the main column (UI-16). While
              the report is written it sits inside the form, above Technique. */}
          {!writing && <ClinicalHistoryStrip text={order.clinicalHistory} />}

          {/* ── Not acquired yet ───────────────────────────────────────────── */}
          {order.status === "ordered" && (
            <Panel title="Study Not Performed" bodyClassName="px-gutter-sm py-[14px] sm:px-gutter">
              <div className="flex flex-col gap-[12px] sm:flex-row sm:items-center sm:justify-between sm:gap-[16px]">
                <p className="text-body text-ink-2">
                  {performs
                    ? "This study has been ordered but not acquired. Mark it performed once the patient has been imaged. A report can only be written against a study that exists."
                    : "This study has been ordered but not acquired. Radiology marks it performed once the patient has been imaged, and reports it here."}
                </p>
                {performs && (
                  <form action={markStudyPerformed} className="shrink-0">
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
            <Panel title="Awaiting Report" bodyClassName="px-gutter-sm py-[14px] sm:px-gutter">
              <p className="text-body text-ink-2">
                This study has been performed and is waiting for a radiologist to report it on this
                screen. Nothing prints until it is reported.
              </p>
            </Panel>
          )}
          {writing && (
            <form action={saveRadiologyReport} data-report-form>
              <input type="hidden" name="orderId" value={order.id} />
              <Panel
                title="Report"
                note="signed once and never edited; it is the document the ward acts on"
                bodyClassName="p-0"
              >
                <div className="space-y-[16px] px-gutter-sm py-[16px] sm:px-gutter">
                  <ClinicalHistoryStrip text={order.clinicalHistory} />

                  <div>
                    <Label htmlFor="technique">Technique</Label>
                    <DefaultTextarea
                      id="technique"
                      name="technique"
                      rows={3}
                      className="min-h-[76px]"
                      aria-describedby="technique-hint"
                      defaultValue={defaultTechnique(order.studyName, order.modality)}
                    />
                    <p id="technique-hint" className="mt-[6px] text-caption text-ink-3">
                      {TECHNIQUE_HINT}
                    </p>
                  </div>

                  <div>
                    <Label htmlFor="findings" required>
                      Findings
                    </Label>
                    <Textarea
                      id="findings"
                      name="findings"
                      required
                      rows={14}
                      aria-describedby="findings-hint"
                      className={cn("min-h-[280px] leading-relaxed", PROMPT_PLACEHOLDER)}
                      placeholder={findingsHint(order.studyName, order.modality)}
                    />
                    <p id="findings-hint" className="mt-[6px] text-caption text-ink-3">
                      Describe each structure examined in turn. Long findings break cleanly across
                      pages on the printed report.
                    </p>
                  </div>

                  <div>
                    <Label htmlFor="impression" required>
                      Impression
                    </Label>
                    <Textarea
                      id="impression"
                      name="impression"
                      required
                      rows={3}
                      className={cn("min-h-[72px] leading-relaxed", PROMPT_PLACEHOLDER)}
                      placeholder={IMPRESSION_HINT}
                    />
                  </div>

                  <div className="max-w-full sm:w-[320px]">
                    <Label htmlFor="reportedBy" required>
                      Reporting Radiologist
                    </Label>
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
                <div className={FORM_FOOTER}>
                  <p className={cn(FOOTER_NOTE, "min-w-0 sm:flex-1")}>
                    Signing marks the study reported and opens the printed report on the hospital
                    letterhead.
                  </p>
                  {/* D-43 A: Sign & Report asks once, inline, naming the radiologist
                      chosen above; Confirm signs. Without script it signs at once. */}
                  <ConfirmSubmit
                    className="sm:max-w-[460px]"
                    buttonClassName="w-full sm:w-auto"
                    prompt={
                      <>
                        Sign this report as{" "}
                        <ChosenSigner field="reportedBy" fallback="the radiologist chosen" />? Once signed it
                        is never edited; anything to add goes in a signed addendum.
                      </>
                    }
                  >
                    Sign &amp; Report
                  </ConfirmSubmit>
                </div>
              </Panel>
            </form>
          )}

          {/* ── Signed ─────────────────────────────────────────────────────── */}
          {report && (
            <Panel
              title="Report"
              note={
                <>
                  reported <DateTimeUnits at={report.reportedAt} />
                  {reportedBy ? (
                    <>
                      {" "}by <HeldName name={reportedBy.name} />
                    </>
                  ) : null}
                </>
              }
              actions={
                <StatusPill tone="ok" icon={<CheckCircle2 strokeWidth={2.25} />}>
                  Signed
                </StatusPill>
              }
              bodyClassName="px-gutter-sm py-[16px] sm:px-gutter"
            >
              <dl className="space-y-[14px]">
                {report.technique && (
                  <div>
                    <dt className="microlabel mb-[4px]">Technique</dt>
                    <dd className="whitespace-pre-wrap text-body-sm leading-relaxed text-ink-2">
                      {report.technique}
                    </dd>
                  </div>
                )}
                <div>
                  <dt className="microlabel mb-[4px]">Findings</dt>
                  <dd className="whitespace-pre-wrap text-body leading-relaxed text-ink">
                    {report.findings}
                  </dd>
                </div>
                <div className="border-t border-line pt-[14px]">
                  <dt className="microlabel mb-[4px]">Impression</dt>
                  <dd className="whitespace-pre-wrap text-body font-medium leading-relaxed text-ink">
                    {report.impression}
                  </dd>
                </div>
              </dl>
            </Panel>
          )}

          {/* ── Addenda, beneath the original, oldest first ─────────────────── */}
          {report && addenda.length > 0 && (
            <Panel
              title={`Addenda (${addenda.length})`}
              note="signed after the report; the report above is unchanged"
              bodyClassName="px-gutter-sm py-[14px] sm:px-gutter"
            >
              <AddendaList addenda={addenda} />
            </Panel>
          )}

          {/* ── UI-30: the rare action recedes. An addendum is the exception on a
              signed report, so its form waits behind a closed disclosure under
              the report and its addenda; Open Report stays the page's action. */}
          {canAddAddendum && (
            <details
              data-addendum-disclosure
              className="group/addendum overflow-clip rounded-card border border-line bg-surface shadow-card"
            >
              <summary className="focus-inset flex min-h-[52px] cursor-pointer list-none items-center gap-[10px] px-gutter-sm py-[10px] hover:bg-surface-3 sm:px-gutter [&::-webkit-details-marker]:hidden">
                <ChevronRight
                  size={16}
                  strokeWidth={2}
                  aria-hidden
                  className="shrink-0 text-ink-3 transition-transform duration-150 group-open/addendum:rotate-90 motion-reduce:transition-none"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-[2px] sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-[8px]">
                  <span className="text-card-title font-semibold text-ink">Add Addendum</span>
                  <span className="text-label text-ink-3">
                    signed and dated; the report above never changes, and the referring doctor is alerted
                  </span>
                </span>
              </summary>
              <form action={addRadiologyAddendum} className="border-t border-line">
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="basis" value={addenda.length} />
                <div className="space-y-[16px] px-gutter-sm py-[16px] sm:px-gutter">
                  <div className="max-w-full sm:w-[320px]">
                    <Label htmlFor="addendum-reason" required>
                      Reason
                    </Label>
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
                    <Label htmlFor="addendum-text" required>
                      Addendum
                    </Label>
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
                  <div className="max-w-full sm:w-[320px]">
                    <Label htmlFor="addendum-signer" required>
                      Signing Radiologist
                    </Label>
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
                <div className={FORM_FOOTER}>
                  <p className={FOOTER_NOTE}>
                    Signed now, in the radiologist&apos;s name, and printed beneath the report.
                  </p>
                  <SubmitButton className="shrink-0 self-end sm:self-auto">Sign Addendum</SubmitButton>
                </div>
              </form>
            </details>
          )}
        </div>

        {/* ── The rail ─────────────────────────────────────────────────────── */}
        <aside className="min-w-0 space-y-stack">
          {report ? (
            <Panel title="Reported" bodyClassName="px-gutter-sm pb-[16px] pt-[14px] sm:px-gutter">
              <p className="text-body text-ink-2">
                Signed on <DateTimeUnits at={report.reportedAt} />
                {reportedBy ? (
                  <>
                    {" "}by <HeldName name={reportedBy.name} />
                  </>
                ) : null}
                . The report is final and stays
                re-printable; anything to add goes in a signed addendum beneath it.
              </p>
              {addenda.length > 0 && (
                <p className="mt-[8px] text-body text-ink-2">
                  {addenda.length} addend{addenda.length === 1 ? "um" : "a"}, the latest signed{" "}
                  <DateTimeUnits at={addenda[addenda.length - 1].signedAt} />.
                </p>
              )}
              <Link
                href={`/print/radiology-report/${order.id}`}
                className={cn(buttonVariants({ variant: "primary" }), "mt-[14px] w-full")}
              >
                <Printer size={14} strokeWidth={2} aria-hidden />
                Open Report
              </Link>
            </Panel>
          ) : null}

          <Panel title="Study" bodyClassName="px-gutter-sm py-[4px] sm:px-gutter">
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
              <RailRow label="Report delivery" value={<DeliveryMethodText method={delivery} />} />
            </RailList>
          </Panel>
        </aside>
      </div>
    </>
  );
}
