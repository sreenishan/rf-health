import { aliasedTable, and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import {
  db,
  admission,
  appUser,
  auditLog,
  clinicalNote,
  consultant,
  dischargeMedication,
  dischargeSummary,
  dischargeSummaryAddendum,
  encounter,
  first,
  type DischargeMedication,
  type DischargeSummary,
} from "@/lib/db";
import { DISCHARGE_TEMPLATE_KEY } from "@/lib/templates";
import { CLINICAL_PRINT_ROLES } from "@/lib/access";

/**
 * Reads of the discharge summary (migration 0023) shared by the Summaries
 * screens, the inpatient chart and the print, and the one write a page makes:
 * the first print of a signed summary. Server-only.
 */

export type SummaryAddendum = {
  id: number;
  text: string;
  reason: string;
  createdAt: Date;
  authorName: string | null;
};

export type SummaryRecord = {
  summary: DischargeSummary;
  medications: DischargeMedication[];
  addenda: SummaryAddendum[];
  signerName: string | null;
  printerName: string | null;
  updaterName: string | null;
  followUpConsultantName: string | null;
};

const signer = aliasedTable(appUser, "discharge_summary_signer");
const printer = aliasedTable(appUser, "discharge_summary_printer");
const updater = aliasedTable(appUser, "discharge_summary_updater");

/** A stay's discharge summary with its medicines, addenda and the names on it; undefined when none is started. */
export async function summaryOfAdmission(admissionId: number): Promise<SummaryRecord | undefined> {
  const row = await db
    .select({
      summary: dischargeSummary,
      signerName: signer.name,
      printerName: printer.name,
      updaterName: updater.name,
      followUpConsultantName: consultant.name,
    })
    .from(dischargeSummary)
    .leftJoin(signer, eq(signer.id, dischargeSummary.signedBy))
    .leftJoin(printer, eq(printer.id, dischargeSummary.firstPrintedBy))
    .leftJoin(updater, eq(updater.id, dischargeSummary.updatedBy))
    .leftJoin(consultant, eq(consultant.id, dischargeSummary.followUpConsultantId))
    .where(eq(dischargeSummary.admissionId, admissionId))
    .then(first);
  if (!row) return undefined;
  const [medications, addenda] = await Promise.all([
    db
      .select()
      .from(dischargeMedication)
      .where(eq(dischargeMedication.dischargeSummaryId, row.summary.id))
      .orderBy(asc(dischargeMedication.sortOrder)),
    db
      .select({
        id: dischargeSummaryAddendum.id,
        text: dischargeSummaryAddendum.text,
        reason: dischargeSummaryAddendum.reason,
        createdAt: dischargeSummaryAddendum.createdAt,
        authorName: appUser.name,
      })
      .from(dischargeSummaryAddendum)
      .leftJoin(appUser, eq(appUser.id, dischargeSummaryAddendum.authoredBy))
      .where(eq(dischargeSummaryAddendum.dischargeSummaryId, row.summary.id))
      // Newest first (owner, 30 Nov 2026), on screen and on the print.
      .orderBy(desc(dischargeSummaryAddendum.createdAt), desc(dischargeSummaryAddendum.id)),
  ]);
  return { ...row, medications, addenda };
}

/**
 * The summary of a stay discharged before 0023: the signed clinical note
 * (template 'discharge-summary') written with the discharge. Read and printed
 * exactly as before; never converted.
 */
export async function legacySummaryNote(encounterId: number) {
  return await db
    .select()
    .from(clinicalNote)
    .where(and(eq(clinicalNote.encounterId, encounterId), eq(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY)))
    .orderBy(desc(clinicalNote.createdAt))
    .then(first);
}

export type SignedSummaryFacts = {
  summaryId: number;
  finalDiagnosis: string | null;
  signedAt: Date | null;
  signerName: string | null;
};

/**
 * The signed (or printed) discharge summaries of these encounters, by
 * encounter: for the readers that used to find a stay's summary as its
 * clinical note (medical records' case sheet and coding text, the insurance
 * diagnosis). A draft is not a summary on record.
 */
export async function signedSummariesFor(encounterIds: number[]): Promise<Map<number, SignedSummaryFacts>> {
  const out = new Map<number, SignedSummaryFacts>();
  if (encounterIds.length === 0) return out;
  const rows = await db
    .select({
      encounterId: admission.encounterId,
      summaryId: dischargeSummary.id,
      finalDiagnosis: dischargeSummary.finalDiagnosis,
      signedAt: dischargeSummary.signedAt,
      signerName: appUser.name,
    })
    .from(dischargeSummary)
    .innerJoin(admission, eq(admission.id, dischargeSummary.admissionId))
    .leftJoin(appUser, eq(appUser.id, dischargeSummary.signedBy))
    .where(and(inArray(admission.encounterId, encounterIds), ne(dischargeSummary.status, "draft")));
  for (const r of rows) out.set(r.encounterId, r);
  return out;
}

/**
 * The first time a signed summary's print page is opened by a role that
 * prints clinical documents (CLINICAL_PRINT_ROLES; the page itself is closed
 * to any other): who and when, and the status moves to printed. One write:
 * the update only matches a summary still "signed", so a second opening (or
 * two at the same moment) changes nothing. Audited in the same transaction.
 * Returns whether this opening was the first.
 */
export async function recordFirstPrint(summaryId: number, user: { id: number; role: string }): Promise<boolean> {
  if (!(CLINICAL_PRINT_ROLES as readonly string[]).includes(user.role)) return false;
  return await db.transaction(async (tx) => {
    const now = new Date();
    const moved = await tx
      .update(dischargeSummary)
      .set({ status: "printed", firstPrintedBy: user.id, firstPrintedAt: now })
      .where(and(eq(dischargeSummary.id, summaryId), eq(dischargeSummary.status, "signed")))
      .returning({ admissionId: dischargeSummary.admissionId });
    if (moved.length === 0) return false;
    const patientId = (
      await tx
        .select({ patientId: encounter.patientId })
        .from(admission)
        .innerJoin(encounter, eq(encounter.id, admission.encounterId))
        .where(eq(admission.id, moved[0].admissionId))
        .then(first)
    )?.patientId ?? null;
    await tx.insert(auditLog).values({
      at: now,
      userId: user.id,
      entity: "discharge_summary",
      entityId: summaryId,
      patientId,
      action: "printed",
      summary: "Discharge summary printed for the first time",
      changes: [{ field: "Status", from: "Signed", to: "Printed" }],
      reason: null,
    });
    return true;
  });
}
