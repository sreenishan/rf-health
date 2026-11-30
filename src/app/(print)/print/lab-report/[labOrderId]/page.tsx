import { notFound } from "next/navigation";
import { labContext, signatory } from "@/app/(app)/lab/_lib/queries";
import { flagLabel, flagMark } from "@/app/(app)/lab/_lib/analytes";
import { AFTER_RELEASE, historyByResult } from "@/lib/result-corrections";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { OriginalValue } from "@/components/result-corrections";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { labReportTitle } from "@/lib/document-titles";
import { enteredByText, releaseCaption } from "@/lib/lab-attribution";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the report and its lab number (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ labOrderId: string }> }) {
  return labReportTitle((await params).labOrderId);
}

/**
 * The laboratory report (§5.9-equivalent for diagnostics). An order only
 * reaches this route once a pathologist has released it — `labContext` derives
 * the stage from stored evidence, so there is no status flag for anything
 * upstream to have forged, and an order still awaiting release 404s here
 * exactly as if it did not exist. Unvalidated data never leaves the building.
 *
 * An amended report (GAP-008) says so: "Amended" in its title and on each
 * amended value, the value first released beneath the value in force, and a
 * list of the amendments with their reasons, who made them and when. A value
 * corrected before release is simply the value released: nobody outside the
 * laboratory saw the one it replaced.
 *
 * Captioned by fact (owner decision D-03, option A; `@/lib/lab-attribution`):
 * the releasing login is named over the laboratory's release caption unless it
 * is linked to a consultant (D-03 B), and the login that entered the results
 * is named above the signature. Who may release is unchanged.
 */
export default async function LabReportDocument({
  params,
}: {
  params: Promise<{ labOrderId: string }>;
}) {
  await requirePageAccess();
  const { labOrderId } = await params;
  const id = parseId(labOrderId);
  const ctx = id ? (await labContext(id)) : null;
  if (!ctx || ctx.stage !== "validated") notFound();

  const { order, patient, encounter, consultant, sample, results } = ctx;
  const released = await signatory(ctx.validatedById);
  const history = historyByResult(ctx.revisions);
  // The amendments listed newest first (owner, 30 Nov 2026); `ctx.revisions` is oldest first.
  const amendments = ctx.revisions.filter((v) => v.stage === AFTER_RELEASE).reverse();
  const unitOf = new Map(results.map((r) => [r.id, r.unit]));

  return (
    <PrintLayout
      docTitle={order.amendedAt ? "Laboratory Report · Amended" : "Laboratory Report"}
      meta={[
        // The number stored when the sample was collected, the one on the tube
        // and the lab bench; never recomputed with the year it is printed in.
        { label: "Lab No", value: sample ? sample.sampleNo : `LAB/${order.id}` },
        { label: "Reported", value: fmtDate(ctx.validatedAt) },
        ...(order.amendedAt ? [{ label: "Amended", value: fmtDate(order.amendedAt) }] : []),
        { label: "UHID", value: patient.uhid },
      ]}
      footerNote="Validated laboratory report. Not valid without the signature below."
    >
      <DocFieldRow
        fields={[
          { label: "Patient Name", value: patient.name },
          { label: "Age / Sex", value: ageSex(patient.age, patient.sex) },
          { label: "UHID", value: patient.uhid },
          { label: "Referring Consultant", value: consultant.name },
          { label: "Department", value: encounter.department },
          { label: "Specimen", value: sample?.specimen ?? "–" },
          { label: "Collected", value: sample ? fmtDateTime(sample.collectedAt) : "–" },
          { label: "Investigation", value: order.testName },
        ]}
        cols={4}
      />

      {order.amendedAt && (
        <p data-amended-report className="avoid-break mt-3 border-2 border-ink px-2 py-1.5 text-[10.5px] leading-snug text-ink">
          <span className="font-bold uppercase tracking-[0.08em]">Amended report.</span> First released on{" "}
          {fmtDateTime(ctx.validatedAt)}; amended on {fmtDateTime(order.amendedAt)}
          {ctx.amendedByName ? ` by ${ctx.amendedByName}` : ""}. Each amended value is marked, with the value first
          released beneath it; the amendments are listed below the results.
        </p>
      )}

      <section className="mt-3">
        <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
          {order.testName}
        </h3>
        <Table className="text-[11px]">
          <THead>
            <TR>
              <TH>Investigation</TH>
              <TH numeric className="w-[90px]">
                Result
              </TH>
              <TH className="w-[70px]">Unit</TH>
              <TH className="w-[140px]">Reference Range</TH>
              <TH className="w-[56px]">Flag</TH>
            </TR>
          </THead>
          <TBody>
            {results.map((r) => {
              const h = history.get(r.id);
              return (
              <TR key={r.id} className="avoid-break" data-result-row={r.analyte}>
                <TD className="font-medium">
                  {r.analyte}
                  {h?.amended && (
                    <span className="ml-1.5 inline-block border border-ink px-1 text-[8.5px] font-bold uppercase leading-[1.35] tracking-[0.06em]">
                      Amended
                    </span>
                  )}
                </TD>
                <TD numeric className={r.flag !== "normal" ? "font-bold" : undefined}>
                  {r.value}
                  {h?.amended && <OriginalValue original={h.original} unit={r.unit} wrap={!r.unit} print />}
                </TD>
                <TD>{r.unit ?? "–"}</TD>
                <TD className="text-ink-3">{r.refRange ?? "–"}</TD>
                <TD>
                  {r.flag !== "normal" ? (
                    <span
                      className="inline-block min-w-[16px] border border-ink px-1 text-center text-[9px] font-bold leading-[1.35] tracking-[0.04em]"
                      title={flagLabel(r.flag)}
                    >
                      {flagMark(r.flag)}
                    </span>
                  ) : (
                    <span className="text-ink-3">–</span>
                  )}
                </TD>
              </TR>
              );
            })}
          </TBody>
        </Table>
        <p className="mt-1.5 text-[9px] text-ink-3">
          H: above reference range · L: below reference range · C: critical, outside the panic
          limit · an asterisk marks a value requiring immediate clinical attention.
        </p>
      </section>

      {amendments.length > 0 && (
        <section data-amendments className="avoid-break mt-3">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Amendments after release
          </h3>
          <Table className="text-[10.5px]">
            <THead>
              <TR>
                <TH>Investigation</TH>
                <TH className="w-[90px]">Was</TH>
                <TH className="w-[90px]">Amended to</TH>
                <TH>Reason</TH>
                <TH className="w-[150px]">Amended</TH>
              </TR>
            </THead>
            <TBody>
              {amendments.map((v) => {
                const unit = unitOf.get(v.labResultId);
                const withUnit = (x: string) => `${x}${unit ? ` ${unit}` : ""}`;
                return (
                  <TR key={v.id}>
                    <TD>{v.analyte}</TD>
                    <TD>{v.oldValue === null ? "not reported" : withUnit(v.oldValue)}</TD>
                    <TD className="font-semibold">{withUnit(v.newValue)}</TD>
                    <TD>
                      {v.reason}
                      {v.note ? ` · ${v.note}` : ""}
                    </TD>
                    <TD className="tnum">
                      {fmtDateTime(v.revisedAt)}
                      {v.revisedByName ? `, ${v.revisedByName}` : ""}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </section>
      )}

      {/* Who entered the results and who released them, kept on one page. */}
      <div className="avoid-break">
        <p data-entered-by className="mt-3 text-[10px] leading-snug text-ink-2">
          {enteredByText(ctx.enteredByNames)}
          {ctx.enteredAt ? ` · ${fmtDateTime(ctx.enteredAt)}` : ""}
        </p>

        {released?.consultant ? (
          <div data-released-by>
            <SignatureBlock consultant={released.consultant} caption={releaseCaption(released)} />
          </div>
        ) : (
          <div data-released-by className="sig-block avoid-break mt-10 flex justify-end">
            <div className="w-[62mm] text-right">
              <div className="h-[16mm]" />
              <div className="border-t border-ink pt-1">
                <p className="text-[11px] font-semibold leading-tight">
                  {released?.name ?? "Laboratory In-Charge"}
                </p>
                <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-3">
                  {releaseCaption(released)}
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </PrintLayout>
  );
}
