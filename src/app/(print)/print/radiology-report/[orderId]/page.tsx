import { notFound } from "next/navigation";
import { radiologyContext } from "@/app/(app)/radiology/_lib/queries";
import { ageSex, fmtDate } from "@/lib/utils";
import { DocFieldRow, PrintLayout, SignatureBlock } from "@/components/print-layout";
import { AddendaList } from "@/components/result-corrections";
import { requirePageAccess } from "@/lib/auth";
import { parseId } from "@/lib/ids";
import { radiologyReportTitle } from "@/lib/document-titles";

export const dynamic = "force-dynamic";

/** The tab and "Save as PDF" name: the report, its study and date (UI-12). */
export async function generateMetadata({ params }: { params: Promise<{ orderId: string }> }) {
  return radiologyReportTitle((await params).orderId);
}

/**
 * The radiology report. Only a reported study renders — `radiologyContext`
 * returns the order whether or not it carries a report, so the gate here is
 * the presence of `report`, not the route resolving at all.
 *
 * The signed report prints exactly as signed. Its addenda (GAP-008) follow
 * beneath the original signature, oldest first, each with its reason, text,
 * signer and time.
 */
export default async function RadiologyReportDocument({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  await requirePageAccess();
  const { orderId } = await params;
  const id = parseId(orderId);
  const ctx = id ? (await radiologyContext(id)) : null;
  if (!ctx || !ctx.report) notFound();

  const { order, patient, encounter, orderedBy, report, reportedBy, addenda } = ctx;

  return (
    <PrintLayout
      docTitle="Radiology Report"
      meta={[
        { label: "Study", value: order.studyName },
        { label: "Reported", value: fmtDate(report.reportedAt) },
        ...(addenda.length > 0 ? [{ label: "Addenda", value: String(addenda.length) }] : []),
        { label: "UHID", value: patient.uhid },
      ]}
      footerNote="Radiology report. Not valid without the signature below."
    >
      <DocFieldRow
        fields={[
          { label: "Patient Name", value: patient.name },
          { label: "Age / Sex", value: ageSex(patient.age, patient.sex) },
          { label: "UHID", value: patient.uhid },
          { label: "Referring Consultant", value: orderedBy.name },
          { label: "Department", value: encounter.department },
          { label: "Modality", value: order.modality },
        ]}
        cols={3}
      />

      {order.clinicalHistory && (
        <section className="avoid-break mt-3">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Clinical History
          </h3>
          <p className="text-[11px] leading-relaxed text-ink">{order.clinicalHistory}</p>
        </section>
      )}

      {report.technique && (
        <section className="avoid-break mt-3">
          <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
            Technique
          </h3>
          <p className="text-[11px] leading-relaxed text-ink">{report.technique}</p>
        </section>
      )}

      {/* Findings can run long — deliberately not avoid-break, so a full page of
          prose flows across the page break instead of leaving one half blank. */}
      <section className="mt-3">
        <h3 className="doc-section-title mb-1 border-b border-line pb-0.5 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
          Findings
        </h3>
        <p className="whitespace-pre-wrap break-words text-[11px] leading-relaxed text-ink">
          {report.findings}
        </p>
      </section>

      <section className="avoid-break mt-3 border-t-2 border-ink pt-2">
        <h3 className="doc-section-title mb-1 text-[10px] font-bold uppercase tracking-[0.08em] text-ink-2">
          Impression
        </h3>
        <p className="whitespace-pre-wrap break-words text-[12px] font-semibold leading-relaxed text-ink">
          {report.impression}
        </p>
      </section>

      {reportedBy && <SignatureBlock consultant={reportedBy} caption="Reporting Radiologist" />}

      <AddendaList addenda={addenda} variant="print" />
    </PrintLayout>
  );
}
