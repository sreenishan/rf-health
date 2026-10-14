import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Printer, ShieldCheck } from "lucide-react";
import { collectSample, enterResults, releaseLabReport } from "@/app/actions/diagnostics";
import { getCurrentUser, requirePageAccess } from "@/lib/auth";
import { SPECIMENS } from "@/lib/constants";
import { inr } from "@/lib/money";
import { cn, ageSex, fmtDateTime } from "@/lib/utils";
import { PatientHeader } from "@/components/patient-header";
import { buttonVariants } from "@/components/ui/button";
import { SubmitButton } from "@/components/ui/submit-button";
import { Input, Select } from "@/components/ui/field";
import { PageHeader, Panel } from "@/components/ui/panel";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { refText, templateFor } from "../../_lib/analytes";
import { labContext } from "../../_lib/queries";
import { FlagMark, RailList, RailRow, StageBadge } from "../../_lib/ui";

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
 * The flag against a value is derived once, when the grid is saved, against the
 * reference range for this patient's sex. Nothing on this screen recomputes it,
 * and neither does the printed report: both read the flag stored on the row.
 */
export default async function LabOrderPage({
  params,
}: {
  params: Promise<{ labOrderId: string }>;
}) {
  await requirePageAccess();
  const { labOrderId: raw } = await params;
  const labOrderId = Number(raw);
  if (!Number.isInteger(labOrderId)) notFound();

  const ctx = await labContext(labOrderId);
  if (!ctx) notFound();

  const { order, patient, encounter: enc, consultant, sample, results, stage } = ctx;
  const test = templateFor(order.testName);
  const user = await getCurrentUser();
  const abnormal = results.filter((r) => r.flag !== "normal").length;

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

      <PatientHeader patient={patient} right={<StageBadge stage={stage} />} />

      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_320px] 2xl:grid-cols-[minmax(0,1fr)_360px] items-start gap-4">
        <div className="min-w-0 space-y-4">
          {/* ── State 1: nothing drawn yet ─────────────────────────────────── */}
          {stage === "ordered" && (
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
          {stage === "collected" && (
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
                                className="h-[32px] pointer-coarse:h-[36px] w-[194px] text-[12px]"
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
                    Nothing is pre-selected: choose or type each result yourself. Entered results are
                    saved once and cannot be edited. They stay inside the laboratory until a
                    pathologist releases them.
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
                  {results.map((r) => (
                    <TR
                      key={r.id}
                      className={r.flag === "critical" ? "bg-critical-soft/60" : undefined}
                    >
                      <TD className="text-ink">{r.analyte}</TD>
                      <TD
                        numeric
                        className={cn(
                          "text-[13.5px]",
                          r.flag === "normal" ? "text-ink" : "font-semibold text-ink"
                        )}
                      >
                        {r.value}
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
                  ))}
                </TBody>
              </Table>
              {test.note && (
                <p className="border-t border-line px-[20px] py-2 text-[11px] leading-relaxed text-ink-3">
                  {test.note}
                </p>
              )}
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
                  {ctx.validatedByName ? ` by ${ctx.validatedByName}` : ""}. The report is final
                  and stays re-printable.
                </p>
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
                <form action={releaseLabReport} className="mt-3">
                  <input type="hidden" name="labOrderId" value={order.id} />
                  <SubmitButton className="w-full">
                    Release Report
                  </SubmitButton>
                </form>
                {user && (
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
