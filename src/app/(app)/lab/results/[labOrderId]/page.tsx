import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Printer, ShieldCheck } from "lucide-react";
import {
  amendLabResult,
  collectSample,
  correctLabResult,
  enterResults,
  releaseLabReport,
} from "@/app/actions/diagnostics";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { canAct } from "@/lib/action-roles";
import { LAB_CORRECTION_REASONS, SPECIMENS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { cn, ageSex, fmtDateTime } from "@/lib/utils";
import {
  AFTER_RELEASE,
  CORRECTION_NOTE_MAX,
  STAGE_LABEL,
  historyByResult,
  type RevisionStage,
} from "@/lib/result-corrections";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { AmendedBadge, OriginalValue } from "@/components/result-corrections";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { Input, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { refText, templateFor, type LabTest } from "../../_lib/analytes";
import { labContext, type LabContext } from "../../_lib/queries";
import { FlagMark, RailList, RailRow, StageBadge } from "../../_lib/ui";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { ENTERED_BY, enterersName } from "@/lib/lab-attribution";

export const dynamic = "force-dynamic";

/**
 * One order, from tube to signature.
 *
 * The screen has exactly three states and shows one of them: a sample not yet
 * drawn, an empty analyte grid waiting for numbers, or numbers waiting for a
 * pathologist. The rail carries the facts that never change — what was ordered,
 * what was drawn, and who released it — so the work surface only ever holds the
 * one thing that is actually to be done.
 *
 * The flag against a value is derived when the grid is saved, against the
 * reference range for this patient's sex, and again for a value corrected or
 * amended. Nothing on this screen recomputes it, and neither does the printed
 * report: both read the flag stored on the row.
 *
 * Once entered, a value is changed only with a reason (GAP-008): corrected
 * before release, amended after it. Every change is listed with who made it,
 * when and why; an amended value says "Amended" and shows the value first
 * released.
 */
export default async function LabOrderPage({
  params,
}: {
  params: Promise<{ labOrderId: string }>;
}) {
  await requirePageAccess();
  const { labOrderId: raw } = await params;
  const labOrderId = parseId(raw);
  if (!labOrderId) notFound();

  const ctx = await labContext(labOrderId);
  if (!ctx) notFound();

  const { order, patient, encounter: enc, consultant, sample, results, stage } = ctx;
  const test = templateFor(order.testName);
  const user = await getCurrentUser();
  const abnormal = results.filter((r) => r.flag !== "normal").length;
  const history = historyByResult(ctx.revisions);
  // Before release a value is corrected; after release, amended.
  const revising: RevisionStage | null =
    stage === "resulted" ? "before_release" : stage === "validated" ? "after_release" : null;
  const canRevise =
    revising !== null && canAct(user?.role, revising === AFTER_RELEASE ? "amendLabResult" : "correctLabResult");
  // Collection, entry and release are the laboratory's; anyone else (the
  // administrator, D-09) reads the order with no form on it.
  const collects = canAct(user?.role, "collectSample");
  const enters = canAct(user?.role, "enterResults");
  const releases = canAct(user?.role, "releaseLabReport");

  return (
    <>
      <PageHeader
        breadcrumb={
          <Link href="/lab/results" className="hover:text-accent hover:underline">
            Result Entry
          </Link>
        }
        title={order.testName}
        subtitle={
          <>
            {sample ? `Sample ${sample.sampleNo} · ${sample.specimen}` : "Sample not collected"} ·{" "}
            {enc.type.toUpperCase()} · {enc.department} · Encounter #{enc.id}
          </>
        }
        actions={
          stage === "validated" ? (
            <Link
              href={`/print/lab-report/${order.id}`}
              className={buttonVariants({ variant: "secondary" })}
            >
              <Printer size={14} strokeWidth={2} />
              Open Report
            </Link>
          ) : undefined
        }
      />

      <PatientHeader
        patient={patient}
        right={
          <span className="flex items-center gap-1.5">
            <StageBadge stage={stage} />
            {order.amendedAt && <AmendedBadge />}
          </span>
        }
      />

      <ReadOnlyNotice show={!collects && !enters && !releases} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        <div className="min-w-0 space-y-4">
          {/* ── State 1: nothing drawn yet ─────────────────────────────────── */}
          {stage === "ordered" && !collects && (
            <Panel title="Sample Not Collected" bodyClassName="px-[20px] py-[14px]">
              <p className="text-[12.5px] leading-relaxed text-ink-2">
                The laboratory has not drawn this sample yet. It is collected from the pending
                samples bench, and its results are entered and released here.
              </p>
            </Panel>
          )}
          {stage === "ordered" && collects && (
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Collect Sample</h2>
                  <span className="text-[11px] text-ink-3">
                    results cannot be entered until the specimen is on the bench
                  </span>
                </div>
              }
              bodyClassName="px-[20px] py-[14px]"
            >
              <form action={collectSample} className="flex items-end gap-2">
                <input type="hidden" name="labOrderId" value={order.id} />
                <input type="hidden" name="returnTo" value={`/lab/results/${order.id}`} />
                <div className="w-[240px]">
                  <label
                    className="microlabel mb-1 block"
                    htmlFor={`specimen-${order.id}`}
                  >
                    Specimen
                  </label>
                  <Select
                    id={`specimen-${order.id}`}
                    name="specimen"
                    defaultValue={test.specimen}
                  >
                    {SPECIMENS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </Select>
                </div>
                <SubmitButton>Collect Sample</SubmitButton>
              </form>
            </Panel>
          )}

          {/* ── State 2: the analyte grid ──────────────────────────────────── */}
          {stage === "collected" && !enters && (
            <Panel title="Awaiting Results" bodyClassName="px-[20px] py-[14px]">
              <p className="text-[12.5px] leading-relaxed text-ink-2">
                The sample is on the bench. The laboratory enters the analyte values here, and a
                pathologist then releases the report.
              </p>
            </Panel>
          )}
          {stage === "collected" && enters && (
            <form action={enterResults}>
              <input type="hidden" name="labOrderId" value={order.id} />
              <Panel
                title={
                  <div className="flex items-baseline gap-2">
                    <h2 className="text-[12px] font-semibold text-ink">Enter Results</h2>
                    <span className="text-[11px] text-ink-3">
                      {test.analytes.length} analyte{test.analytes.length === 1 ? "" : "s"} ·
                      flagged against the range for {ageSex(patient.age, patient.sex)} as it saves
                    </span>
                  </div>
                }
                bodyClassName="p-0"
              >
                <Table>
                  <THead>
                    <TR>
                      <TH>Investigation</TH>
                      <TH className="w-[210px]">Result</TH>
                      <TH className="w-[124px]">Unit</TH>
                      <TH className="w-[160px]">Reference Range</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {test.analytes.map((a, i) => (
                      <TR key={a.name}>
                        <TD className="text-ink">{a.name}</TD>
                        <TD>
                          <label className="sr-only" htmlFor={`v_${i}`}>
                            {a.name}
                          </label>
                          {a.kind === "choice" ? (
                            // Opens on the empty placeholder, never on a result:
                            // `required` then stops an untouched save, and the
                            // server refuses a missing or unlisted value too.
                            <Select
                              id={`v_${i}`}
                              name={`v_${i}`}
                              required
                              defaultValue=""
                              className="h-[32px] pointer-coarse:h-[36px] w-[194px] text-[12px]"
                            >
                              <option value="" disabled>
                                Select…
                              </option>
                              {a.options.map((o) => (
                                <option key={o} value={o}>
                                  {o}
                                </option>
                              ))}
                            </Select>
                          ) : a.kind === "numeric" ? (
                            <Input
                              id={`v_${i}`}
                              name={`v_${i}`}
                              type="number"
                              step="any"
                              required
                              autoComplete="off"
                              placeholder={a.placeholder}
                              className="h-[32px] pointer-coarse:h-[36px] w-[124px] text-right tnum"
                            />
                          ) : (
                            <>
                              <Input
                                id={`v_${i}`}
                                name={`v_${i}`}
                                type="text"
                                autoComplete="off"
                                placeholder={a.placeholder}
                                aria-describedby={a.requiredWhen ? `v_${i}_when` : undefined}
                                className={cn("h-[32px] pointer-coarse:h-[36px] w-[194px] text-[12px]", PROMPT_PLACEHOLDER)}
                              />
                              {/* The server refuses a growth without its organism
                                  and sensitivity, and either one with no growth. */}
                              {a.requiredWhen && (
                                <span id={`v_${i}_when`} className="mt-[2px] block w-[194px] text-[11px] leading-snug text-ink-3">
                                  Required if {a.requiredWhen.values.join(" or ")}, else blank
                                </span>
                              )}
                            </>
                          )}
                        </TD>
                        <TD className="text-[12px] text-ink-2">
                          {a.kind === "numeric" ? (a.unit ?? "–") : "–"}
                        </TD>
                        <TD className="tnum text-[12px] text-ink-2">
                          {refText(a, patient.sex)}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <div className="flex items-center justify-between gap-4 border-t border-line px-[20px] py-2.5">
                  <p className="text-[11px] leading-snug text-ink-3">
                    Nothing is pre-selected: choose or type each result yourself. Once saved, a value
                    is changed only by a correction with a reason, and every change is kept. Results
                    stay inside the laboratory until a pathologist releases them.
                  </p>
                  <SubmitButton>Save Results</SubmitButton>
                </div>
              </Panel>
            </form>
          )}

          {/* ── State 3: entered — read-only, flags as stored ──────────────── */}
          {results.length > 0 && (
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Results</h2>
                  <span className="text-[11px] text-ink-3">
                    {abnormal > 0
                      ? `${abnormal} of ${results.length} outside the reference range`
                      : `all ${results.length} within the reference range`}
                  </span>
                </div>
              }
              actions={
                stage === "validated" ? (
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-ok">
                    <CheckCircle2 size={13} strokeWidth={2.5} />
                    Released
                  </span>
                ) : (
                  <span className="text-[11px] font-medium text-warn">Not yet released</span>
                )
              }
              bodyClassName="p-0"
            >
              <Table>
                <THead>
                  <TR>
                    <TH>Investigation</TH>
                    <TH numeric className="w-[132px]">
                      Result
                    </TH>
                    <TH className="w-[118px]">Unit</TH>
                    <TH className="w-[150px]">Reference Range</TH>
                    <TH className="w-[150px]">Flag</TH>
                  </TR>
                </THead>
                <TBody>
                  {results.map((r) => {
                    const h = history.get(r.id);
                    return (
                    <TR
                      key={r.id}
                      data-result-row={r.analyte}
                      className={r.flag === "critical" ? "bg-critical-soft/60" : undefined}
                    >
                      <TD className="text-ink">
                        {r.analyte}
                        {h?.amended && <AmendedBadge className="ml-2" />}
                        {h?.corrected && (
                          <span className="block text-[11.5px] leading-snug text-ink-3">
                            Corrected before release; first entered{" "}
                            {h.entered === null ? "blank" : `${h.entered}${r.unit ? ` ${r.unit}` : ""}`}
                          </span>
                        )}
                      </TD>
                      <TD
                        numeric
                        className={cn(
                          "text-[13.5px]",
                          r.flag === "normal" ? "text-ink" : "font-semibold text-ink"
                        )}
                      >
                        {r.value}
                        {h?.amended && <OriginalValue original={h.original} unit={r.unit} wrap={!r.unit} />}
                      </TD>
                      <TD className="text-[12px] text-ink-2">{r.unit ?? "–"}</TD>
                      <TD className="tnum text-[12px] text-ink-2">{r.refRange ?? "–"}</TD>
                      <TD>
                        {r.flag === "normal" ? (
                          <span className="text-[12px] text-ink-3">Normal</span>
                        ) : (
                          <FlagMark flag={r.flag} />
                        )}
                      </TD>
                    </TR>
                    );
                  })}
                </TBody>
              </Table>
              {test.note && (
                <p className="border-t border-line px-[20px] py-2 text-[11px] leading-relaxed text-ink-3">
                  {test.note}
                </p>
              )}
            </Panel>
          )}

          {/* ── Correct (before release) or amend (after) ──────────────────── */}
          {canRevise && revising && (
            <RevisionForm ctx={ctx} test={test} stage={revising} />
          )}

          {/* ── Every change, oldest first ─────────────────────────────────── */}
          {ctx.revisions.length > 0 && (
            <Panel
              title={
                <div className="flex items-baseline gap-2">
                  <h2 className="text-[12px] font-semibold text-ink">Changes to These Results</h2>
                  <span className="text-[11px] text-ink-3">
                    oldest first; nothing is deleted
                  </span>
                </div>
              }
              bodyClassName="p-0"
            >
              <Table density="compact">
                <THead>
                  <TR>
                    <TH className="w-[150px]">When</TH>
                    <TH>Investigation</TH>
                    <TH>Change</TH>
                    <TH className="w-[190px]">Reason</TH>
                    <TH className="w-[130px]">By</TH>
                  </TR>
                </THead>
                <TBody>
                  {ctx.revisions.map((v) => (
                    <TR key={v.id} data-revision={v.stage}>
                      <TD className="tnum whitespace-nowrap text-[12px] text-ink-2">{fmtDateTime(v.revisedAt)}</TD>
                      <TD className="text-[12.5px] text-ink">
                        {v.analyte}
                        <Badge tone={v.stage === AFTER_RELEASE ? "warn" : "neutral"} className="ml-2">
                          {STAGE_LABEL[v.stage]}
                        </Badge>
                      </TD>
                      <TD className="text-[12.5px]">
                        <span className="text-ink-3 line-through decoration-ink-3/50">{v.oldValue ?? "blank"}</span>
                        <span className="mx-[6px] text-ink-3">to</span>
                        <span className="font-medium text-ink">{v.newValue}</span>
                      </TD>
                      <TD className="text-[12px] text-ink-2">
                        {v.reason}
                        {v.note && <span className="block text-ink-3">{v.note}</span>}
                      </TD>
                      <TD className="text-[12px] text-ink-2">{v.revisedByName ?? "–"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Panel>
          )}
        </div>

        {/* ── The rail ─────────────────────────────────────────────────────── */}
        <aside className="space-y-3">
          <Panel
            title={<h2 className="text-[12px] font-semibold text-ink">Validation</h2>}
            bodyClassName="px-[20px] pb-[16px] pt-[14px]"
          >
            {stage === "validated" ? (
              <>
                <p className="flex items-start gap-2 text-[12px] leading-relaxed text-ink-2">
                  <ShieldCheck size={15} strokeWidth={2} className="mt-px shrink-0 text-ok" />
                  Released on {fmtDateTime(ctx.validatedAt)}
                  {ctx.validatedByName ? ` by ${ctx.validatedByName}` : ""}. The report stays
                  re-printable; a released value changes only by an amendment, which the report
                  then shows.
                </p>
                {order.amendedAt && (
                  <p className="mt-2 text-[12px] leading-relaxed text-warn">
                    Amended on {fmtDateTime(order.amendedAt)}
                    {ctx.amendedByName ? ` by ${ctx.amendedByName}` : ""}. The ordering doctor is
                    alerted.
                  </p>
                )}
                <EnteredBy names={ctx.enteredByNames} />
                <Link
                  href={`/print/lab-report/${order.id}`}
                  className={cn(buttonVariants({ variant: "primary" }), "mt-3 w-full")}
                >
                  <Printer size={14} strokeWidth={2} />
                  Open Report
                </Link>
              </>
            ) : results.length > 0 ? (
              <>
                <p className="text-[12px] leading-relaxed text-ink-2">
                  {results.length} analyte{results.length === 1 ? "" : "s"} entered
                  {ctx.enteredAt ? ` on ${fmtDateTime(ctx.enteredAt)}` : ""}. Nothing prints until
                  a pathologist releases the report.
                </p>
                <EnteredBy names={ctx.enteredByNames} />
                {releases && (
                  <form action={releaseLabReport} className="mt-3">
                    <input type="hidden" name="labOrderId" value={order.id} />
                    {/* The corrections these values carry: a correction made after
                        this page was drawn stops the release (GAP-008). */}
                    <input type="hidden" name="basis" value={ctx.revisions.length} />
                    <SubmitButton className="w-full">
                      Release Report
                    </SubmitButton>
                  </form>
                )}
                {releases && user && (
                  <p className="mt-2 text-[11px] leading-snug text-ink-3">
                    Released as {user.name}. The release is stamped on every analyte row and
                    cannot be undone.
                  </p>
                )}
              </>
            ) : (
              <p className="text-[12px] leading-relaxed text-ink-3">
                {stage === "ordered"
                  ? "Collect the specimen, enter the analyte values, and a pathologist releases the report."
                  : "Enter the analyte values on the left. A pathologist then releases the report. Until then it cannot be printed."}
              </p>
            )}
          </Panel>

          <Panel title="Investigation" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Test" value={order.testName} />
              <RailRow label="Rate" value={inr(order.rate)} />
              <RailRow label="Ordered" value={fmtDateTime(order.orderedAt)} />
              <RailRow label="Consultant" value={consultant.name} />
              <RailRow label="Department" value={enc.department} />
              <RailRow label="Encounter" value={`${enc.type.toUpperCase()} · #${enc.id}`} />
            </RailList>
          </Panel>

          <Panel title="Specimen" bodyClassName="px-[20px] py-[4px]">
            <RailList>
              <RailRow label="Sample no." value={sample?.sampleNo ?? "–"} />
              <RailRow label="Specimen" value={sample?.specimen ?? "–"} />
              <RailRow
                label="Collected"
                value={sample ? fmtDateTime(sample.collectedAt) : "–"}
              />
              <RailRow label="Collected by" value={ctx.collectedByName ?? "–"} />
            </RailList>
          </Panel>
        </aside>
      </div>
    </>
  );
}

/**
 * Who entered the results (`lab_result.entered_by`; owner decision D-03,
 * option A): shown where the report is released, and after it, as the
 * printed report shows it. It blocks nothing: who may release is unchanged.
 */
function EnteredBy({ names }: { names: string[] }) {
  const who = enterersName(names);
  return (
    <dl data-entered-by className="mt-2 border-y border-line">
      <RailRow label={ENTERED_BY} value={who ?? "Not recorded"} tone={who ? "default" : "muted"} />
    </dl>
  );
}

/**
 * The correction form (before release) or the amendment form (after release):
 * each analyte with the value on record and an empty box for the new value
 * (left blank, the value stays as it is), a reason from the fixed list and an
 * optional note. Nothing is pre-filled: the server takes only what is typed or
 * chosen here, under the same rules as first entry. `basis` is how many
 * changes the order had when this form was drawn, so a second press, or a form
 * drawn before someone else's change, saves nothing.
 */
function RevisionForm({ ctx, test, stage }: { ctx: LabContext; test: LabTest; stage: RevisionStage }) {
  const amending = stage === AFTER_RELEASE;
  const onRecord = new Map(ctx.results.map((r) => [r.analyte, r]));
  return (
    <form action={amending ? amendLabResult : correctLabResult} data-revision-form={stage}>
      <NoImplicitSubmit />
      <input type="hidden" name="labOrderId" value={ctx.order.id} />
      <input type="hidden" name="basis" value={ctx.revisions.length} />
      <Panel
        title={
          <div className="flex items-baseline gap-2">
            <h2 className="text-[12px] font-semibold text-ink">
              {amending ? "Amend Released Result" : "Correct a Value"}
            </h2>
            <span className="text-[11px] text-ink-3">
              {amending
                ? "the report will read Amended, with the value first released, and the ordering doctor is alerted"
                : "before release, with a reason; the value first entered is kept"}
            </span>
          </div>
        }
        bodyClassName="p-0"
      >
        <Table density="compact">
          <THead>
            <TR>
              <TH>Investigation</TH>
              <TH numeric className="w-[150px]">
                On Record
              </TH>
              <TH className="w-[210px]">{amending ? "Amended Value" : "Corrected Value"}</TH>
              <TH className="w-[110px]">Unit</TH>
            </TR>
          </THead>
          <TBody>
            {test.analytes.map((a, i) => {
              const id = `c_${i}`;
              return (
                <TR key={a.name}>
                  <TD className="text-ink">{a.name}</TD>
                  <TD numeric className="text-ink-2">
                    {onRecord.get(a.name)?.value ?? "–"}
                  </TD>
                  <TD>
                    <label className="sr-only" htmlFor={id}>
                      {`New value for ${a.name}`}
                    </label>
                    {a.kind === "choice" ? (
                      <Select
                        id={id}
                        name={id}
                        defaultValue=""
                        className="h-[32px] pointer-coarse:h-[36px] w-[194px] text-[12px]"
                      >
                        <option value="">Unchanged</option>
                        {a.options.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input
                        id={id}
                        name={id}
                        type={a.kind === "numeric" ? "number" : "text"}
                        step={a.kind === "numeric" ? "any" : undefined}
                        autoComplete="off"
                        className={cn(
                          "h-[32px] pointer-coarse:h-[36px]",
                          a.kind === "numeric" ? "w-[124px] text-right tnum" : "w-[194px] text-[12px]"
                        )}
                      />
                    )}
                  </TD>
                  <TD className="text-[12px] text-ink-2">{a.kind === "numeric" ? (a.unit ?? "–") : "–"}</TD>
                </TR>
              );
            })}
          </TBody>
        </Table>
        <div className="grid gap-3 border-t border-line px-[20px] py-3 md:grid-cols-[260px_minmax(0,1fr)_auto] md:items-end">
          <div>
            <label className="microlabel mb-1 block" htmlFor={`${stage}-reason`}>
              Reason
            </label>
            <Select id={`${stage}-reason`} name="reason" required defaultValue="">
              <option value="" disabled>
                Select…
              </option>
              {LAB_CORRECTION_REASONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <label className="microlabel mb-1 block" htmlFor={`${stage}-note`}>
              Note (optional)
            </label>
            <Input id={`${stage}-note`} name="note" maxLength={CORRECTION_NOTE_MAX} autoComplete="off" />
          </div>
          <SubmitButton>{amending ? "Amend Result" : "Save Correction"}</SubmitButton>
        </div>
        <p className="border-t border-line px-[20px] py-2 text-[11px] leading-snug text-ink-3">
          Enter only the values that change; a blank box keeps the value on record. Nothing is
          deleted: {amending ? "the value first released" : "the value first entered"} and every change
          stay on record with who made it, when and why.
        </p>
      </Panel>
    </form>
  );
}
