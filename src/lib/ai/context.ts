import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNotNull, or, sql } from "drizzle-orm";
import {
  admission,
  clinicalNote,
  db,
  dischargeSummary,
  encounter,
  encounterDiagnosis,
  encounterPayer,
  first,
  generalConsent,
  icdCode,
  labOrder,
  labResult,
  nursingNote,
  patient,
  payer,
  preauth,
  prescription,
  radiologyOrder,
  radiologyReport,
  surgery,
  type Patient,
} from "@/lib/db";
import { STATUS_BILLED } from "@/lib/billing";
import { fmtDate, fmtDateTime } from "@/lib/utils";
import { matchAllergies, matchLine } from "@/lib/allergy-match";
import { allergySourceOf } from "@/lib/patient-allergies";
import { ageSexLine, type PatientIdentifiers } from "@/lib/ai/deidentify";
import { icdSearchTerms, type MasterCode } from "@/lib/ai/icd";
import type { ClaimPackFacts } from "@/lib/ai/claim";
import type { DischargeFacts, InteractionFacts, LabFacts } from "@/lib/ai/prompts";

/**
 * What each assistant reads from the record, server side, read only. The
 * facts are clinical; the patient's identifiers are returned separately so
 * runAi can remove them from everything that is sent (and so nothing here
 * puts a name, phone, address, UHID or policy number into a prompt on
 * purpose). Aadhaar is never read (it lives encrypted in patient_identity).
 */

export function identifiersOf(p: Pick<Patient, "name" | "uhid" | "phone" | "address">, extra?: { attendantName?: string | null; attendantPhone?: string | null }): PatientIdentifiers {
  return {
    name: p.name,
    uhid: p.uhid,
    phone: p.phone,
    address: p.address,
    otherNames: [extra?.attendantName],
    otherPhones: [extra?.attendantPhone],
  };
}

/** A note's payload as lines "Label: value", internal keys (starting "_") left out. */
export function payloadText(payload: Record<string, string> | null | undefined): string {
  if (!payload) return "";
  return Object.entries(payload)
    .filter(([k, v]) => !k.startsWith("_") && typeof v === "string" && v.trim())
    .map(([k, v]) => `${k.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^\w/, (c) => c.toUpperCase())}: ${v.trim()}`)
    .join("\n");
}

const titleOfKey = (key: string) => key.replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/* ── a. Discharge summary ───────────────────────────────────────────────── */

export async function dischargeContext(admissionId: number): Promise<{ facts: DischargeFacts; identifiers: PatientIdentifiers; patientId: number; encounterId: number } | null> {
  const row = await db
    .select({ adm: admission, enc: encounter, pt: patient })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(admission.id, admissionId))
    .then(first);
  if (!row) return null;
  const encId = row.enc.id;
  const [notes, nursing, labs, imaging, rxs, ops] = await Promise.all([
    db.select().from(clinicalNote).where(eq(clinicalNote.encounterId, encId)).orderBy(asc(clinicalNote.createdAt)).limit(40),
    db.select().from(nursingNote).where(eq(nursingNote.admissionId, admissionId)).orderBy(desc(nursingNote.recordedAt)).limit(15),
    db
      .select({ orderId: labOrder.id, test: labOrder.testName, at: labResult.validatedAt, analyte: labResult.analyte, value: labResult.value, unit: labResult.unit, flag: labResult.flag })
      .from(labOrder)
      .innerJoin(labResult, eq(labResult.labOrderId, labOrder.id))
      .where(and(eq(labOrder.encounterId, encId), isNotNull(labResult.validatedAt)))
      .orderBy(asc(labOrder.orderedAt), asc(labResult.id)),
    db
      .select({ study: radiologyOrder.studyName, at: radiologyReport.reportedAt, impression: radiologyReport.impression })
      .from(radiologyOrder)
      .innerJoin(radiologyReport, eq(radiologyReport.radiologyOrderId, radiologyOrder.id))
      .where(eq(radiologyOrder.encounterId, encId))
      .orderBy(asc(radiologyReport.reportedAt)),
    db.select().from(prescription).where(eq(prescription.encounterId, encId)).orderBy(asc(prescription.orderedAt), asc(prescription.id)),
    db.select().from(surgery).where(eq(surgery.encounterId, encId)).orderBy(asc(surgery.createdAt)),
  ]);

  const labGroups = new Map<number, { test: string; when: string; results: string[] }>();
  for (const l of labs) {
    const g = labGroups.get(l.orderId) ?? { test: l.test, when: fmtDate(l.at), results: [] };
    g.results.push(`${l.analyte} ${l.value}${l.unit ? ` ${l.unit}` : ""}${l.flag !== "normal" ? ` (${l.flag})` : ""}`);
    labGroups.set(l.orderId, g);
  }
  const days = Math.max(1, Math.ceil(((row.adm.dischargedAt ?? new Date()).getTime() - row.adm.admittedAt.getTime()) / 86_400_000));

  return {
    patientId: row.pt.id,
    encounterId: encId,
    identifiers: identifiersOf(row.pt, row.adm),
    facts: {
      patient: ageSexLine(row.pt.age, row.pt.sex),
      department: row.enc.department,
      admitted: fmtDateTime(row.adm.admittedAt),
      stayDays: days,
      notes: notes
        .map((n) => ({ title: `${titleOfKey(n.templateKey)} note${n.signed ? "" : " (unsigned)"}`, when: fmtDateTime(n.createdAt), text: payloadText(n.payload) }))
        .filter((n) => n.text),
      nursing: nursing.reverse().map((n) => ({ when: `${fmtDateTime(n.recordedAt)} (${n.shift})`, text: n.note })),
      labs: [...labGroups.values()].map((g) => ({ test: g.test, when: g.when, results: g.results.join("; ") })),
      imaging: imaging.map((i) => ({ study: i.study, when: fmtDate(i.at), impression: i.impression })),
      medicines: rxs.map((r) => `${r.drugName} · ${r.dose} · ${r.frequency} · ${r.duration} (from ${fmtDate(r.orderedAt)})`),
      procedures: ops.map((s) => `${s.procedureName} (${s.status.replace(/_/g, " ")}${s.scheduledAt ? `, ${fmtDate(s.scheduledAt)}` : ""})`),
    },
  };
}

/* ── b. ICD-10 helper ───────────────────────────────────────────────────── */

/** The patient and diagnosis text of an encounter (its notes' diagnosis fields, then the discharge summary's). */
export async function encounterDiagnosisText(encounterId: number): Promise<{ text: string; identifiers: PatientIdentifiers; patientId: number } | null> {
  const row = await db
    .select({ enc: encounter, pt: patient })
    .from(encounter)
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(encounter.id, encounterId))
    .then(first);
  if (!row) return null;
  const notes = await db.select().from(clinicalNote).where(eq(clinicalNote.encounterId, encounterId)).orderBy(desc(clinicalNote.createdAt)).limit(20);
  const parts: string[] = [];
  for (const n of notes) {
    for (const [k, v] of Object.entries(n.payload ?? {})) {
      if (!k.startsWith("_") && /diagnos|impression|assessment|complaint/i.test(k) && typeof v === "string" && v.trim()) parts.push(`${titleOfKey(k)}: ${v.trim()}`);
    }
  }
  const summary = await db
    .select({ dx: dischargeSummary.finalDiagnosis })
    .from(dischargeSummary)
    .innerJoin(admission, eq(admission.id, dischargeSummary.admissionId))
    .where(eq(admission.encounterId, encounterId))
    .then(first);
  if (summary?.dx?.trim()) parts.unshift(`Final diagnosis (discharge summary): ${summary.dx.trim()}`);
  return { text: [...new Set(parts)].join("\n"), identifiers: identifiersOf(row.pt), patientId: row.pt.id };
}

/** The master's codes worth offering for a diagnosis text: title words and any codes written in it, at most `limit`. */
export async function icdCandidates(text: string, limit = 60): Promise<MasterCode[]> {
  const { words, codes } = icdSearchTerms(text);
  if (words.length === 0 && codes.length === 0) return [];
  const conds = [...words.map((w) => ilike(icdCode.title, `%${w}%`)), ...(codes.length ? [inArray(icdCode.code, codes)] : [])];
  return await db.select({ id: icdCode.id, code: icdCode.code, title: icdCode.title, chapter: icdCode.chapter }).from(icdCode).where(or(...conds)).orderBy(asc(icdCode.code)).limit(limit);
}

/** The master's rows for these codes (to check suggestions the model returned). */
export async function icdByCodes(codes: string[]): Promise<MasterCode[]> {
  if (codes.length === 0) return [];
  const upper = [...new Set(codes.flatMap((c) => [c.toUpperCase(), c.toUpperCase().split(".")[0]]))];
  return await db.select({ id: icdCode.id, code: icdCode.code, title: icdCode.title, chapter: icdCode.chapter }).from(icdCode).where(inArray(icdCode.code, upper));
}

/* ── c, d. Patient of an encounter or admission ─────────────────────────── */

export async function patientOfEncounter(encounterId: number): Promise<{ pt: Patient; encounterId: number } | null> {
  const row = await db.select({ pt: patient }).from(encounter).innerJoin(patient, eq(patient.id, encounter.patientId)).where(eq(encounter.id, encounterId)).then(first);
  return row ? { pt: row.pt, encounterId } : null;
}

export async function patientOfAdmission(admissionId: number): Promise<{ pt: Patient; encounterId: number; attendantName: string | null; attendantPhone: string | null } | null> {
  const row = await db
    .select({ pt: patient, encId: encounter.id, attendantName: admission.attendantName, attendantPhone: admission.attendantPhone })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(admission.id, admissionId))
    .then(first);
  return row ? { pt: row.pt, encounterId: row.encId, attendantName: row.attendantName, attendantPhone: row.attendantPhone } : null;
}

export async function patientById(patientId: number): Promise<Patient | undefined> {
  return await db.select().from(patient).where(eq(patient.id, patientId)).then(first);
}

/* ── e. Allergy and interaction explainer ───────────────────────────────── */

export async function interactionContext(encounterId: number): Promise<{ facts: InteractionFacts; identifiers: PatientIdentifiers; patientId: number } | null> {
  const p = await patientOfEncounter(encounterId);
  if (!p) return null;
  const rxs = await db.select().from(prescription).where(eq(prescription.encounterId, encounterId)).orderBy(asc(prescription.id));
  const source = await allergySourceOf(p.pt.id);
  const findings: string[] = [];
  for (const r of rxs) {
    const matches = matchAllergies({ drugId: r.mappedDrugId ?? r.drugId, drugName: r.drugName }, source);
    for (const m of matches) findings.push(`${r.drugName}: ${matchLine(m)}`);
  }
  const allergies = source.rows
    .filter((a) => a.status === "active")
    .map((a) => `${a.substance} (${a.allergyType}; ${a.severity.replace(/_/g, " ")}${a.reaction ? `; reaction: ${a.reaction}` : ""}; ${a.verification})`);
  if (source.legacyText?.trim()) allergies.push(`Registration note: ${source.legacyText.trim()}`);
  return {
    patientId: p.pt.id,
    identifiers: identifiersOf(p.pt),
    facts: {
      patient: ageSexLine(p.pt.age, p.pt.sex),
      medicines: rxs.map((r) => `${r.drugName} · ${r.dose} · ${r.frequency} · ${r.duration}`),
      ruleFindings: [...new Set(findings)],
      allergies,
    },
  };
}

/* ── f. Lab report explainer ────────────────────────────────────────────── */

/** A released lab order's results; null when the order does not exist or is not released. */
export async function labContext(labOrderId: number): Promise<{ facts: LabFacts; identifiers: PatientIdentifiers; patientId: number; encounterId: number } | null> {
  const row = await db
    .select({ order: labOrder, pt: patient })
    .from(labOrder)
    .innerJoin(encounter, eq(encounter.id, labOrder.encounterId))
    .innerJoin(patient, eq(patient.id, encounter.patientId))
    .where(eq(labOrder.id, labOrderId))
    .then(first);
  if (!row) return null;
  const results = await db.select().from(labResult).where(eq(labResult.labOrderId, labOrderId)).orderBy(asc(labResult.id));
  if (results.length === 0 || results.some((r) => !r.validatedAt)) return null;
  return {
    patientId: row.pt.id,
    encounterId: row.order.encounterId,
    identifiers: identifiersOf(row.pt),
    facts: {
      patient: ageSexLine(row.pt.age, row.pt.sex),
      test: row.order.testName,
      results: results.map((r) => ({ analyte: r.analyte, value: r.value, unit: r.unit, range: r.refRange, flag: r.flag })),
    },
  };
}

/* ── h. Claim pack ──────────────────────────────────────────────────────── */

export async function claimContext(encounterId: number): Promise<{
  pack: ClaimPackFacts;
  payerName: string;
  diagnosis: string;
  procedures: string[];
  identifiers: PatientIdentifiers;
  patientId: number;
  encounterType: "opd" | "ipd";
} | null> {
  const row = await db.select({ enc: encounter, pt: patient }).from(encounter).innerJoin(patient, eq(patient.id, encounter.patientId)).where(eq(encounter.id, encounterId)).then(first);
  if (!row) return null;
  const [ep, adm, pa, coded, labCounts, imgCounts, consent, ops] = await Promise.all([
    db.select({ name: payer.name, type: payer.type }).from(encounterPayer).innerJoin(payer, eq(payer.id, encounterPayer.payerId)).where(eq(encounterPayer.encounterId, encounterId)).then(first),
    db.select().from(admission).where(eq(admission.encounterId, encounterId)).orderBy(desc(admission.admittedAt)).then(first),
    db.select({ status: preauth.status, diagnosis: preauth.diagnosis }).from(preauth).where(eq(preauth.encounterId, encounterId)).orderBy(desc(preauth.requestedAt)).then(first),
    db.select({ n: sql<number>`count(*)::int` }).from(encounterDiagnosis).where(eq(encounterDiagnosis.encounterId, encounterId)).then(first),
    db
      .select({
        ordered: sql<number>`count(distinct ${labOrder.id})::int`,
        released: sql<number>`count(distinct ${labOrder.id}) filter (where ${labResult.validatedAt} is not null)::int`,
      })
      .from(labOrder)
      .leftJoin(labResult, eq(labResult.labOrderId, labOrder.id))
      .where(eq(labOrder.encounterId, encounterId))
      .then(first),
    db
      .select({ ordered: sql<number>`count(*)::int`, reported: sql<number>`count(*) filter (where ${radiologyOrder.status} = 'reported')::int` })
      .from(radiologyOrder)
      .where(eq(radiologyOrder.encounterId, encounterId))
      .then(first),
    db.select({ id: generalConsent.id }).from(generalConsent).where(eq(generalConsent.patientId, row.pt.id)).limit(1).then(first),
    db.select({ name: surgery.procedureName, status: surgery.status }).from(surgery).where(eq(surgery.encounterId, encounterId)),
  ]);
  const summary = adm
    ? await db.select({ status: dischargeSummary.status, dx: dischargeSummary.finalDiagnosis }).from(dischargeSummary).where(eq(dischargeSummary.admissionId, adm.id)).then(first)
    : undefined;
  const dx = await encounterDiagnosisText(encounterId);
  const type = row.enc.type;
  return {
    patientId: row.pt.id,
    identifiers: identifiersOf(row.pt, adm ?? undefined),
    payerName: ep ? `${ep.type} payer` : "No payer",
    encounterType: type,
    diagnosis: summary?.dx?.trim() || pa?.diagnosis?.trim() || dx?.text || "",
    procedures: ops.map((o) => `${o.name} (${o.status.replace(/_/g, " ")})`),
    pack: {
      encounterType: type,
      payerType: ep?.type ?? null,
      hasPayer: !!ep,
      billFinal: row.enc.status === STATUS_BILLED,
      billNumber: null,
      preauthStatus: pa?.status ?? null,
      dischargeSummaryStatus: summary?.status ?? null,
      ended: type === "ipd" ? !!adm?.dischargedAt : !!row.enc.endedAt,
      icdCoded: (coded?.n ?? 0) > 0,
      labOrdered: labCounts?.ordered ?? 0,
      labReleased: labCounts?.released ?? 0,
      imagingOrdered: imgCounts?.ordered ?? 0,
      imagingReported: imgCounts?.reported ?? 0,
      consentOnRecord: !!consent,
    },
  };
}
