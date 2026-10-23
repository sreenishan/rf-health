import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, ChevronRight, Printer, ShieldCheck } from "lucide-react";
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
import { BackLink } from "@/components/back-link";
import { ConfirmSubmit } from "@/components/confirm-submit";
import { PatientHeader } from "@/components/patient-header";
import { ReadOnlyNotice } from "@/components/read-only-notice";
import { AmendedBadge, OriginalValue } from "@/components/result-corrections";
import { Badge, StatusPill } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { NoImplicitSubmit } from "@/components/no-implicit-submit";
import { Input, Label, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { RailList, RailRow } from "@/components/ui/rail-list";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { refText, templateFor, type LabTest } from "../../_lib/analytes";
import { labContext, type LabContext } from "../../_lib/queries";
import { releasePrompt } from "../../_lib/release-prompt";
import { CRITICAL_ROW, CriticalMark, FlagMark, StageBadge } from "../../_lib/ui";
import { parseId } from "@/lib/ids";
import { PROMPT_PLACEHOLDER } from "@/lib/placeholder";
import { ENTERED_BY, enterersName } from "@/lib/lab-attribution";

export const dynamic = "force-dynamic";

/**
 * One order, from tube to signature.
 *
 * The screen has exactly three states and shows one of them: a sample not yet
 * drawn, an empty analyte grid waiting for numbers, or numbers waiting to be
 * released. The rail carries the facts that never change (what was ordered,
 * what was drawn, and who released it), so the work surface only ever holds the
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
 *
 * Layout (Wave 5, the shared design system): the page heading (the app
 * header's breadcrumb is the one breadcrumb; the way back to Result Entry is
 * the heading's first action), the patient banner, then the work surface and
 * its record panels beside the rail (from 1280px). Below 1280px the panels
 * stack in reading order: the work and the results, then the release, then the
 * correction or amendment and the changes, then the order's facts (UI-30: the
 * main action is never buried under the rare one). The panels carry the
 * shared titles with their basis beside them, the rails are the shared rail
 * list, and the type is on the tokens.
 */

/** A panel whose body is one short statement, or a statement and its one form. */
const NOTE_BODY = "px-gutter-sm py-[16px] sm:px-gutter";
/** The rail lists: rows on the gutter, hairlines between them. */
const RAIL_BODY = "px-gutter-sm py-[4px] sm:px-gutter";
/**
 * A compact control inside a table row: the wave's one row-tool height, the
 * small button's (30px, 40px on touch), as the bench's Collect and the
 * pharmacy's issue and indent controls have it.
 */
const CELL_CONTROL = "h-[30px] pointer-coarse:h-[40px]";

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
  const critical = results.filter((r) => r.flag === "critical").length;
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
        title={order.testName}
        subtitle={
          <>
            {sample ? `Sample ${sample.sampleNo} · ${sample.specimen}` : "Sample not collected"} ·{" "}
            {enc.type.toUpperCase()} · {enc.department} · Encounter #{enc.id}
          </>
        }
        actions={
          <>
            {/* Where the page breadcrumb used to be: the way back to the bench. */}
            <BackLink href="/lab/results">Back to Result Entry</BackLink>
            {stage === "validated" && (
              <Link href={`/print/lab-report/${order.id}`} className={buttonVariants({ variant: "secondary" })}>
                <Printer size={14} strokeWidth={2} aria-hidden />
                Open Report
              </Link>
            )}
          </>
        }
      />

      <PatientHeader
        patient={patient}
        right={
          <span className="flex items-center gap-[6px]">
            <StageBadge stage={stage} />
            {order.amendedAt && <AmendedBadge />}
          </span>
        }
      />

      <ReadOnlyNotice show={!collects && !enters && !releases} />

      {/* Two columns from 1280px: the work and its record on the left, the
          rail on the right. Below that one column in reading order: each
          column's wrapper steps aside (`contents`) and the panels' `order`
          puts the release straight after the results (UI-30). */}
      <div className="flex flex-col gap-stack xl:grid xl:grid-cols-[minmax(0,1fr)_320px] xl:items-start 2xl:grid-cols-[minmax(0,1fr)_360px]">
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-stack">
          {/* ── State 1: nothing drawn yet ─────────────────────────────────── */}
          {stage === "ordered" && !collects && (
            <Panel title="Sample Not Collected" className="order-1" bodyClassName={NOTE_BODY}>
              <p className="text-body-sm text-ink-2">
                The laboratory has not drawn this sample yet. It is collected from the pending
                samples bench, and its results are entered and released here.
              </p>
            </Panel>
          )}
          {stage === "ordered" && collects && (
            <Panel
              title="Collect Sample"
              note="results cannot be entered until the specimen is on the bench"
              className="order-1"
              bodyClassName={NOTE_BODY}
            >
              <form action={collectSample} className="flex flex-wrap items-end gap-[12px]">
                <input type="hidden" name="labOrderId" value={order.id} />
                <input type="hidden" name="returnTo" value={`/lab/results/${order.id}`} />
                <div className="w-full max-w-[280px]">
                  <Label htmlFor={`specimen-${order.id}`}>Specimen</Label>
                  <Select id={`specimen-${order.id}`} name="specimen" defaultValue={test.specimen}>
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
            <Panel title="Awaiting Results" className="order-1" bodyClassName={NOTE_BODY}>
              <p className="text-body-sm text-ink-2">
                The sample is on the bench. The laboratory enters the analyte values here, and the
                laboratory then releases the report.
              </p>
            </Panel>
          )}
          {stage === "collected" && enters && (
            <form action={enterResults} className="order-1 min-w-0">
              <input type="hidden" name="labOrderId" value={order.id} />
              <Panel
                title="Enter Results"
                note={
                  <>
                    {test.analytes.length} analyte{test.analytes.length === 1 ? "" : "s"} · flagged against
                    the range for {ageSex(patient.age, patient.sex)} as it saves
                  </>
                }
                bodyClassName="p-0"
              >
                <Table>
                  <THead>
                    <tr>
                      <TH>Investigation</TH>
                      <TH className="w-[210px]">Result</TH>
                      <TH className="w-[124px]">Unit</TH>
                      <TH className="w-[160px]">Reference Range</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {test.analytes.map((a, i) => (
                      <TR key={a.name}>
                        <TD className="font-medium text-ink">{a.name}</TD>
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
                              className={cn(CELL_CONTROL, "w-[194px] text-caption")}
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
                              className={cn(CELL_CONTROL, "w-[124px] text-right tnum")}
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
                                className={cn(CELL_CONTROL, "w-[194px] text-caption", PROMPT_PLACEHOLDER)}
                              />
                              {/* The server refuses a growth without its organism
                                  and sensitivity, and either one with no growth. */}
                              {a.requiredWhen && (
                                <span id={`v_${i}_when`} className="mt-[4px] block w-[194px] text-caption text-ink-3">
                                  Required if {a.requiredWhen.values.join(" or ")}, else blank
                                </span>
                              )}
                            </>
                          )}
                        </TD>
                        <TD className="text-label text-ink-2">
                          {a.kind === "numeric" ? (a.unit ?? "–") : "–"}
                        </TD>
                        <TD className="tnum text-label text-ink-2">{refText(a, patient.sex)}</TD>
                      </TR>
                    ))}
                  </TBody>
                </Table>
                <FormFooter
                  note="Nothing is pre-selected: choose or type each result yourself. Once saved, a value is changed only by a correction with a reason, and every change is kept. Results stay inside the laboratory until the laboratory releases them."
                >
                  <SubmitButton>Save Results</SubmitButton>
                </FormFooter>
              </Panel>
            </form>
          )}

          {/* ── State 3: entered, read-only, flags as stored ───────────────── */}
          {results.length > 0 && (
            <Panel
              title="Results"
              note={
                abnormal > 0
                  ? `${abnormal} of ${results.length} outside the reference range`
                  : `all ${results.length} within the reference range`
              }
              actions={
                <>
                  {critical > 0 && <CriticalMark count={critical} />}
                  {stage === "validated" ? (
                    <StatusPill tone="ok" icon={<CheckCircle2 strokeWidth={2.25} />}>
                      Released
                    </StatusPill>
                  ) : (
                    <StatusPill tone="warn">Not yet released</StatusPill>
                  )}
                </>
              }
              className="order-1"
              bodyClassName="p-0"
            >
              <Table>
                <THead>
                  <tr>
                    <TH>Investigation</TH>
                    <TH numeric className="w-[132px]">
                      Result
                    </TH>
                    <TH className="w-[118px]">Unit</TH>
                    <TH className="w-[150px]">Reference Range</TH>
                    <TH className="w-[150px]">Flag</TH>
                  </tr>
                </THead>
                <TBody>
                  {results.map((r) => {
                    const h = history.get(r.id);
                    return (
                      <TR
                        key={r.id}
                        data-result-row={r.analyte}
                        className={r.flag === "critical" ? CRITICAL_ROW : undefined}
                      >
                        <TD className="text-ink">
                          {r.analyte}
                          {h?.amended && <AmendedBadge className="ml-[8px]" />}
                          {h?.corrected && (
                            <span className="mt-[2px] block text-caption text-ink-3">
                              Corrected before release; first entered{" "}
                              {h.entered === null ? "blank" : `${h.entered}${r.unit ? ` ${r.unit}` : ""}`}
                            </span>
                          )}
                        </TD>
                        <TD numeric className={r.flag === "normal" ? "text-ink" : "font-semibold text-ink"}>
                          {r.value}
                          {h?.amended && <OriginalValue original={h.original} unit={r.unit} wrap={!r.unit} />}
                        </TD>
                        <TD className="text-label text-ink-2">{r.unit ?? "–"}</TD>
                        <TD className="tnum text-label text-ink-2">{r.refRange ?? "–"}</TD>
                        <TD>
                          {r.flag === "normal" ? (
                            <span className="text-label text-ink-3">Normal</span>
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
                <p className="border-t border-line px-gutter-sm py-[10px] text-caption text-ink-3 sm:px-gutter">
                  {test.note}
                </p>
              )}
            </Panel>
          )}

          {/* ── Correct (before release) or amend (after) ──────────────────── */}
          {canRevise && revising && <RevisionForm ctx={ctx} test={test} stage={revising} />}

          {/* ── Every change, oldest first ─────────────────────────────────── */}
          {ctx.revisions.length > 0 && (
            <Panel
              title="Changes to These Results"
              note="oldest first; nothing is deleted"
              className="order-4"
              bodyClassName="p-0"
            >
              <Table density="compact">
                <THead>
                  <tr>
                    <TH className="w-[150px]">When</TH>
                    <TH>Investigation</TH>
                    <TH>Change</TH>
                    <TH className="w-[190px]">Reason</TH>
                    <TH className="w-[130px]">By</TH>
                  </tr>
                </THead>
                <TBody>
                  {ctx.revisions.map((v) => (
                    <TR key={v.id} data-revision={v.stage}>
                      <TD className="tnum whitespace-nowrap text-label text-ink-2">{fmtDateTime(v.revisedAt)}</TD>
                      <TD className="text-ink">
                        {v.analyte}
                        <Badge tone={v.stage === AFTER_RELEASE ? "warn" : "neutral"} className="ml-[8px]">
                          {STAGE_LABEL[v.stage]}
                        </Badge>
                      </TD>
                      <TD>
                        <span className="text-ink-3 line-through decoration-ink-3/50">{v.oldValue ?? "blank"}</span>
                        <span className="mx-[6px] text-ink-3">to</span>
                        <span className="font-medium text-ink">{v.newValue}</span>
                      </TD>
                      <TD className="text-label text-ink-2">
                        {v.reason}
                        {v.note && <span className="block text-ink-3">{v.note}</span>}
                      </TD>
                      <TD className="text-label text-ink-2">{v.revisedByName ?? "–"}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </Panel>
          )}
        </div>

        {/* ── The rail ─────────────────────────────────────────────────────── */}
        <div className="contents xl:flex xl:min-w-0 xl:flex-col xl:gap-stack">
          <Panel title="Release" className="order-2" bodyClassName={NOTE_BODY}>
            {stage === "validated" ? (
              <>
                <p className="flex items-start gap-[8px] text-body-sm text-ink-2">
                  <ShieldCheck size={16} strokeWidth={2} aria-hidden className="mt-[2px] shrink-0 text-ok" />
                  <span>
                    Released on {fmtDateTime(ctx.validatedAt)}
                    {ctx.validatedByName ? ` by ${ctx.validatedByName}` : ""}. The report stays
                    re-printable; a released value changes only by an amendment, which the report
                    then shows.
                  </span>
                </p>
                {order.amendedAt && (
                  <p className="mt-[10px] rounded-control border border-warn-border bg-warn-soft px-[12px] py-[8px] text-label text-warn">
                    Amended on {fmtDateTime(order.amendedAt)}
                    {ctx.amendedByName ? ` by ${ctx.amendedByName}` : ""}. The ordering doctor is
                    alerted.
                  </p>
                )}
                <EnteredBy names={ctx.enteredByNames} />
                <Link
                  href={`/print/lab-report/${order.id}`}
                  className={cn(buttonVariants({ variant: "primary" }), "mt-[16px] w-full")}
                >
                  <Printer size={14} strokeWidth={2} aria-hidden />
                  Open Report
                </Link>
              </>
            ) : results.length > 0 ? (
              <>
                <p className="text-body-sm text-ink-2">
                  {results.length} analyte{results.length === 1 ? "" : "s"} entered
                  {ctx.enteredAt ? ` on ${fmtDateTime(ctx.enteredAt)}` : ""}. Nothing prints until
                  the laboratory releases the report.
                </p>
                <EnteredBy names={ctx.enteredByNames} />
                {releases && (
                  <form action={releaseLabReport} data-release-form className="mt-[16px]">
                    <input type="hidden" name="labOrderId" value={order.id} />
                    {/* The corrections these values carry: a correction made after
                        this page was drawn stops the release (GAP-008). */}
                    <input type="hidden" name="basis" value={ctx.revisions.length} />
                    {/* D-43: the first press asks, inline, with the figures being
                        released; Confirm releases, Back returns. */}
                    <ConfirmSubmit
                      prompt={releasePrompt({ results: results.length, outside: abnormal, critical, by: user?.name })}
                      buttonClassName="w-full"
                    >
                      Release Report
                    </ConfirmSubmit>
                  </form>
                )}
                {releases && user && (
                  <p className="mt-[8px] text-caption text-ink-3">
                    Released as {user.name}. The release is stamped on every analyte row and
                    cannot be undone.
                  </p>
                )}
              </>
            ) : (
              <p className="text-body-sm text-ink-3">
                {stage === "ordered"
                  ? "Collect the specimen, enter the analyte values, and the laboratory releases the report."
                  : "Enter the analyte values on the left. The laboratory then releases the report. Until then it cannot be printed."}
              </p>
            )}
          </Panel>

          <Panel title="Investigation" className="order-5" bodyClassName={RAIL_BODY}>
            <RailList>
              <RailRow label="Test" value={order.testName} />
              <RailRow label="Rate" value={inr(order.rate)} />
              <RailRow label="Ordered" value={fmtDateTime(order.orderedAt)} />
              <RailRow label="Consultant" value={consultant.name} />
              <RailRow label="Department" value={enc.department} />
              <RailRow label="Encounter" value={`${enc.type.toUpperCase()} · #${enc.id}`} />
            </RailList>
          </Panel>

          <Panel title="Specimen" className="order-5" bodyClassName={RAIL_BODY}>
            <RailList>
              <RailRow label="Sample no." value={sample?.sampleNo ?? "–"} />
              <RailRow label="Specimen" value={sample?.specimen ?? "–"} />
              <RailRow label="Collected" value={sample ? fmtDateTime(sample.collectedAt) : "–"} />
              <RailRow label="Collected by" value={ctx.collectedByName ?? "–"} />
            </RailList>
          </Panel>
        </div>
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
    <RailList data-entered-by className="mt-[12px] border-y border-line">
      <RailRow label={ENTERED_BY} value={who ?? "Not recorded"} tone={who ? "default" : "muted"} />
    </RailList>
  );
}

/**
 * The foot of a form: what pressing the button does, then the button, on the
 * raised neutral band under a hairline. The wave's one form footer, as the
 * radiology report's and addendum's are (and Wave 6's forms).
 */
function FormFooter({ note, children }: { note: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-[12px] border-t border-line bg-surface-3 px-gutter-sm py-[12px] sm:flex-row sm:items-center sm:justify-between sm:px-gutter">
      <p className="min-w-0 text-label text-ink-3">{note}</p>
      <div className="flex shrink-0 flex-wrap items-center gap-[8px] sm:ml-auto">{children}</div>
    </div>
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
    <form action={amending ? amendLabResult : correctLabResult} data-revision-form={stage} className="order-3 min-w-0">
      <NoImplicitSubmit />
      <input type="hidden" name="labOrderId" value={ctx.order.id} />
      <input type="hidden" name="basis" value={ctx.revisions.length} />
      <Panel
        title={amending ? "Amend Released Result" : "Correct a Value"}
        note={
          amending
            ? "the report will read Amended, with the value first released, and the ordering doctor is alerted"
            : "before release, with a reason; the value first entered is kept"
        }
        bodyClassName="p-0"
      >
        {/* UI-30: the rare action recedes. Closed on arrival, so Release (or,
            once released, Open Report) is the screen's one strong action; a
            native disclosure, opened by its summary with or without script.
            The summary is the wave's one disclosure row (the radiology Add
            Addendum's): a chevron that turns, the words, the row's hover.
            The form around it (guard, hidden fields, button) is unchanged. */}
        <details data-revision-disclosure className="group/revise">
          <summary className="focus-inset flex min-h-[52px] cursor-pointer list-none items-center gap-[10px] px-gutter-sm py-[10px] hover:bg-surface-3 sm:px-gutter [&::-webkit-details-marker]:hidden">
            <ChevronRight
              size={16}
              strokeWidth={2}
              aria-hidden
              className="shrink-0 text-ink-3 transition-transform duration-150 group-open/revise:rotate-90 motion-reduce:transition-none"
            />
            <span className="min-w-0 text-body-sm font-medium text-ink">
              {amending ? "Amend a released result…" : "Correct a value before release…"}
            </span>
          </summary>
          <div className="border-t border-line">
            <Table density="compact">
              <THead>
                <tr>
                  <TH>Investigation</TH>
                  <TH numeric className="w-[150px]">
                    On Record
                  </TH>
                  <TH className="w-[210px]">{amending ? "Amended Value" : "Corrected Value"}</TH>
                  <TH className="w-[110px]">Unit</TH>
                </tr>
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
                            className={cn(CELL_CONTROL, "w-[194px] text-caption")}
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
                              CELL_CONTROL,
                              a.kind === "numeric" ? "w-[124px] text-right tnum" : "w-[194px] text-caption"
                            )}
                          />
                        )}
                      </TD>
                      <TD className="text-label text-ink-2">{a.kind === "numeric" ? (a.unit ?? "–") : "–"}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
            <div className="grid gap-[12px] border-t border-line bg-surface-3 px-gutter-sm py-[14px] sm:px-gutter md:grid-cols-[260px_minmax(0,1fr)_auto] md:items-end">
              <div>
                <Label htmlFor={`${stage}-reason`} required>
                  Reason
                </Label>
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
                <Label htmlFor={`${stage}-note`}>Note (optional)</Label>
                <Input id={`${stage}-note`} name="note" maxLength={CORRECTION_NOTE_MAX} autoComplete="off" />
              </div>
              <SubmitButton>{amending ? "Amend Result" : "Save Correction"}</SubmitButton>
            </div>
            <p className="border-t border-line px-gutter-sm py-[10px] text-caption text-ink-3 sm:px-gutter">
              Enter only the values that change; a blank box keeps the value on record. Nothing is
              deleted: {amending ? "the value first released" : "the value first entered"} and every change
              stay on record with who made it, when and why.
            </p>
          </div>
        </details>
      </Panel>
    </form>
  );
}
