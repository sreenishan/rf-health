import { notFound } from "next/navigation";
import { labContext, signatory } from "@/app/(app)/lab/_lib/queries";
import { flagLabel, flagMark } from "@/app/(app)/lab/_lib/analytes";
import { ageSex, fmtDate, fmtDateTime } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { requireSignedIn } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * The laboratory report (§5.9-equivalent for diagnostics). An order only
 * reaches this route once a pathologist has released it — `labContext` derives
 * the stage from stored evidence, so there is no status flag for anything
 * upstream to have forged, and an order still awaiting release 404s here
 * exactly as if it did not exist. Unvalidated data never leaves the building.
 */
export default async function LabReportDocument({
  params,
}: {
  params: Promise<{ labOrderId: string }>;
}) {
  await requireSignedIn();
  const { labOrderId } = await params;
  const id = Number(labOrderId);
  const ctx = id ? (await labContext(id)) : null;
  if (!ctx || ctx.stage !== "validated") notFound();

  const { order, patient, encounter, consultant, sample, results } = ctx;
  const released = await signatory(ctx.validatedById);

  return (
    <PrintLayout
      docTitle="Laboratory Report"
      meta={[
        // The number stored when the sample was collected, the one on the tube
        // and the lab bench; never recomputed with the year it is printed in.
        { label: "Lab No", value: sample ? sample.sampleNo : `LAB/${order.id}` },
        { label: "Reported", value: fmtDate(ctx.validatedAt) },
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
            {results.map((r) => (
              <TR key={r.id} className="avoid-break">
                <TD className="font-medium">{r.analyte}</TD>
                <TD numeric className={r.flag !== "normal" ? "font-bold" : undefined}>
                  {r.value}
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
            ))}
          </TBody>
        </Table>
        <p className="mt-1.5 text-[9px] text-ink-3">
          H: above reference range · L: below reference range · C: critical, outside the panic
          limit · an asterisk marks a value requiring immediate clinical attention.
        </p>
      </section>

      {released?.consultant ? (
        <SignatureBlock consultant={released.consultant} caption="Reporting Pathologist" />
      ) : (
        <div className="sig-block avoid-break mt-10 flex justify-end">
          <div className="w-[62mm] text-right">
            <div className="h-[16mm]" />
            <div className="border-t border-ink pt-1">
              <p className="text-[11px] font-semibold leading-tight">
                {released?.name ?? "Laboratory In-Charge"}
              </p>
              <p className="mt-0.5 text-[9px] uppercase tracking-wide text-ink-3">
                Reporting Pathologist
              </p>
            </div>
          </div>
        </div>
      )}
    </PrintLayout>
  );
}
