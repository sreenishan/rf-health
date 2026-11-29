/**
 * The claim pack checklist (assistant h). Pure: the rules decide what is
 * present; the model only reviews what is missing and what a payer may
 * query. Each item reads facts the server collected from the record.
 */

export type ClaimPackFacts = {
  encounterType: "opd" | "ipd";
  payerType: string | null;
  hasPayer: boolean;
  billFinal: boolean;
  billNumber: string | null;
  /** IPD: the pre-authorisation's status, or null when none was raised. */
  preauthStatus: string | null;
  /** IPD: the discharge summary's status ("draft", "signed", "printed"), or null when none exists. */
  dischargeSummaryStatus: string | null;
  /** Discharged (IPD) or the visit ended (OPD). */
  ended: boolean;
  icdCoded: boolean;
  labOrdered: number;
  labReleased: number;
  imagingOrdered: number;
  imagingReported: number;
  consentOnRecord: boolean;
};

export type ChecklistItem = { key: string; item: string; met: boolean; detail: string };

/** The checklist, in the order the insurance desk works through it. */
export function claimChecklist(f: ClaimPackFacts): ChecklistItem[] {
  const items: ChecklistItem[] = [
    {
      key: "payer",
      item: "Payer on the encounter",
      met: f.hasPayer && f.payerType !== "cash",
      detail: f.hasPayer ? (f.payerType === "cash" ? "The encounter is billed to cash: there is no claim to raise." : `Billed to a ${f.payerType ?? "payer"}.`) : "No payer recorded.",
    },
    {
      key: "bill",
      item: "Final bill",
      met: f.billFinal,
      detail: f.billFinal ? `Final bill ${f.billNumber ?? ""} issued.`.replace("  ", " ") : "The bill is not final yet.",
    },
  ];
  if (f.encounterType === "ipd") {
    items.push(
      {
        key: "preauth",
        item: "Pre-authorisation",
        met: f.preauthStatus === "approved" || f.preauthStatus === "partially_approved",
        detail: f.preauthStatus ? `Pre-authorisation ${f.preauthStatus.replace(/_/g, " ")}.` : "No pre-authorisation on record.",
      },
      {
        key: "discharge",
        item: "Signed discharge summary",
        met: f.dischargeSummaryStatus === "signed" || f.dischargeSummaryStatus === "printed",
        detail: f.dischargeSummaryStatus ? `Discharge summary ${f.dischargeSummaryStatus}.` : "No discharge summary on record.",
      },
      { key: "ended", item: "Patient discharged", met: f.ended, detail: f.ended ? "Discharged." : "Still admitted." }
    );
  }
  items.push(
    { key: "icd", item: "ICD-10 coding", met: f.icdCoded, detail: f.icdCoded ? "Coded by medical records." : "Not coded yet." },
    {
      key: "lab",
      item: "Laboratory reports released",
      met: f.labReleased >= f.labOrdered,
      detail: f.labOrdered === 0 ? "No tests ordered." : `${f.labReleased} of ${f.labOrdered} released.`,
    },
    {
      key: "imaging",
      item: "Imaging reports signed",
      met: f.imagingReported >= f.imagingOrdered,
      detail: f.imagingOrdered === 0 ? "No imaging ordered." : `${f.imagingReported} of ${f.imagingOrdered} reported.`,
    },
    { key: "consent", item: "General consent on record", met: f.consentOnRecord, detail: f.consentOnRecord ? "On record." : "No general consent on record." }
  );
  return items;
}

/** How many items are not met. */
export function checklistGaps(items: readonly ChecklistItem[]): number {
  return items.filter((i) => !i.met).length;
}
