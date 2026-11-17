import type { Metadata } from "next";
import { and, desc, eq, isNotNull } from "drizzle-orm";
import {
  admission,
  db,
  encounter,
  first,
  generalConsent,
  labOrder,
  labResult,
  labSample,
  procedureConsent,
  radiologyOrder,
  radiologyReport,
  reportDeliveryConsent,
  valuablesDeclaration,
} from "@/lib/db";
import { generalConsentNo, procedureConsentNo, reportDeliveryNo, valuablesNo } from "@/lib/consents";
import { getCurrentUser } from "@/lib/auth";
import { canAccess } from "@/lib/access";
import { billNo, STATUS_BILLED } from "@/lib/billing";
import { parseId } from "@/lib/ids";
import { fmtDate } from "@/lib/utils";
import { ipNo, opNo } from "@/app/(app)/doctor/_lib/notes";

/**
 * Browser tab titles for the printed documents (UI-12), and so the name a
 * "Save as PDF" offers: the document and its number ("Final Bill
 * RFH/B/2026/00048 | RF Health"), never the patient's name. Only for a
 * signed-in user (the print layout sends anyone else to sign in), and only for
 * a role that may print the document (`printPath`: the bill, D-10); a document
 * that does not exist keeps the default title.
 */
async function titled(make: () => Promise<string | null>, printPath?: string): Promise<Metadata> {
  const user = await getCurrentUser();
  if (!user) return {};
  if (printPath && !canAccess(user.role, printPath)) return {};
  const title = await make();
  return title ? { title } : {};
}

export function billTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const enc = await db.select({ status: encounter.status }).from(encounter).where(eq(encounter.id, id)).then(first);
    if (!enc) return null;
    // A bill number belongs to a final bill only (GAP-066).
    return enc.status === STATUS_BILLED ? `Final Bill ${await billNo(id)}` : `Provisional Bill · Encounter #${id}`;
  }, `/print/bill/${raw}`);
}

export function prescriptionTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const enc = await db.select({ startedAt: encounter.startedAt }).from(encounter).where(eq(encounter.id, id)).then(first);
    return enc ? `Prescription ${opNo(id, enc.startedAt)}` : null;
  });
}

export function dischargeSummaryTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const adm = await db
      .select({ id: admission.id, admittedAt: admission.admittedAt })
      .from(admission)
      .where(eq(admission.encounterId, id))
      .orderBy(desc(admission.admittedAt))
      .limit(1)
      .then(first);
    return adm ? `Discharge Summary ${ipNo(adm.id, adm.admittedAt)}` : null;
  });
}

/** The live inpatient summary (hospital feedback step 3): its IP number, never the patient's name. */
export function ipdSummaryTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const adm = await db
      .select({ id: admission.id, admittedAt: admission.admittedAt })
      .from(admission)
      .where(eq(admission.id, id))
      .then(first);
    return adm ? `Inpatient Summary ${ipNo(adm.id, adm.admittedAt)}` : null;
  });
}

export function labReportTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db
      .select({ amendedAt: labOrder.amendedAt, sampleNo: labSample.sampleNo })
      .from(labOrder)
      .leftJoin(labSample, eq(labSample.labOrderId, labOrder.id))
      .where(eq(labOrder.id, id))
      .then(first);
    // Only a released report prints (the page answers not found before that).
    const released = await db
      .select({ id: labResult.id })
      .from(labResult)
      .where(and(eq(labResult.labOrderId, id), isNotNull(labResult.validatedAt)))
      .limit(1)
      .then(first);
    if (!row || !released) return null;
    return `Lab Report ${row.sampleNo ?? `LAB/${id}`}${row.amendedAt ? " · Amended" : ""}`;
  });
}

export function radiologyReportTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db
      .select({ studyName: radiologyOrder.studyName, reportedAt: radiologyReport.reportedAt })
      .from(radiologyOrder)
      .innerJoin(radiologyReport, eq(radiologyReport.radiologyOrderId, radiologyOrder.id))
      .where(eq(radiologyOrder.id, id))
      .then(first);
    return row ? `Radiology Report · ${row.studyName} · ${fmtDate(row.reportedAt)}` : null;
  });
}

/** A general consent form (OD-14: printed by CONSENT_PRINT_ROLES only): "General Consent GC-000123". */
export function generalConsentTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db.select({ id: generalConsent.id }).from(generalConsent).where(eq(generalConsent.id, id)).then(first);
    return row ? `General Consent ${generalConsentNo(row.id)}` : null;
  }, `/print/consent-general/${raw}`);
}

/** A procedure consent form (B5: printed by PROCEDURE_CONSENT_PRINT_ROLES only): "Procedure Consent PC-000123". */
export function procedureConsentTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db.select({ id: procedureConsent.id }).from(procedureConsent).where(eq(procedureConsent.id, id)).then(first);
    return row ? "Procedure Consent " + procedureConsentNo(row.id) : null;
  }, "/print/consent-procedure/" + raw);
}

/** A valuables receipt (B5: printed by VALUABLES_PRINT_ROLES only): "Valuables Receipt VD-000123". */
export function valuablesReceiptTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db.select({ id: valuablesDeclaration.id }).from(valuablesDeclaration).where(eq(valuablesDeclaration.id, id)).then(first);
    return row ? `Valuables Receipt ${valuablesNo(row.id)}` : null;
  }, `/print/valuables-receipt/${raw}`);
}

/** A report delivery consent form (B5, Phase 7: printed by REPORT_DELIVERY_PRINT_ROLES only): "Report Delivery Consent RD-000123". */
export function reportDeliveryTitle(raw: string): Promise<Metadata> {
  return titled(async () => {
    const id = parseId(raw);
    if (!id) return null;
    const row = await db.select({ id: reportDeliveryConsent.id }).from(reportDeliveryConsent).where(eq(reportDeliveryConsent.id, id)).then(first);
    return row ? `Report Delivery Consent ${reportDeliveryNo(row.id)}` : null;
  }, `/print/report-delivery/${raw}`);
}
