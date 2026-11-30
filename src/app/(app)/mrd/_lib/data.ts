/**
 * Medical-records derivation layer — ICD-10 coding (§5.14) and case records
 * (§5.15).
 *
 * Pure reads, no JSX, no mutations. The coding worklist, the coding screen, the
 * case-record register and the server action all read from here, so an
 * encounter's completeness means the same thing on every one of them.
 *
 * The ICD-10 master is a master like any other: this module reads it and never
 * writes to it. Every screen below degrades to an explanatory empty state when
 * the master has not been loaded yet rather than rendering a broken search.
 */

import { asc, desc, eq, inArray, ilike, or, sql } from "drizzle-orm";
import {
  db,
  admission,
  appUser,
  clinicalNote,
  consultant,
  encounter,
  encounterDiagnosis,
  icdCode,
  patient,
  type Consultant,
  type Encounter,
  type IcdCode,
  type Patient,
} from "@/lib/db";
import { DISCHARGE_TEMPLATE_KEY, templateSections, type ClinicalTemplate } from "@/lib/templates";
import { noteTemplateOf, storedTemplates } from "@/lib/template-versions";
import { signedByText, signerOf, signersById } from "@/lib/signers";
import { signedSummariesFor } from "@/lib/discharge-data";
import { bedDays } from "@/lib/money";
import { DIAGNOSIS_TYPES, type EncounterStatus } from "@/lib/constants";

/* ── Status handles ──────────────────────────────────────────────────────────
 * Annotated against EncounterStatus so a rename in @/lib/constants breaks the
 * build here rather than silently emptying the coding worklist. */
const STATUS_DISCHARGED: EncounterStatus = "discharged";
const STATUS_BILLED: EncounterStatus = "billed";

/** The encounter statuses medical records codes from — a finished episode. */
const CODEABLE: EncounterStatus[] = [STATUS_DISCHARGED, STATUS_BILLED];

export type DiagnosisType = (typeof DIAGNOSIS_TYPES)[number];
const PRIMARY: DiagnosisType = "primary";

/* ────────────────────────────────────────────────────────────────────────────
 * The ICD-10 master
 * ──────────────────────────────────────────────────────────────────────────── */

export async function icdMasterSize(): Promise<number> {
  return (await db.select({ n: sql<number>`count(*)::int` }).from(icdCode))[0].n;
}

/**
 * Search the master by code or by title. A code is matched from the left —
 * a coder types "E11" and means the E11 block, not every code with an 11 in it
 * — while a title matches anywhere, because "cellulitis" is how the rest of the
 * search is done. An empty query returns the head of the master so the panel
 * always shows the coder what they are searching.
 */
export async function searchIcd(query: string, limit = 40): Promise<IcdCode[]> {
  const q = query.trim();
  return await db
      .select()
      .from(icdCode)
      .where(q ? or(ilike(icdCode.code, `${q}%`), ilike(icdCode.title, `%${q}%`)) : undefined)
      .orderBy(asc(icdCode.code))
      .limit(limit);
}

/**
 * The master's codes with these ids: the coder's choices carried through a new
 * search (UI-20), so they come back ticked. An id the master does not hold
 * drops out; no ids, no query.
 */
export async function icdCodesByIds(ids: number[]): Promise<IcdCode[]> {
  if (ids.length === 0) return [];
  return await db.select().from(icdCode).where(inArray(icdCode.id, ids));
}

/** Every chapter in the master, with how many codes sit in it. */
export async function icdChapters(): Promise<{ chapter: string; codes: number }[]> {
  return await db
      .select({ chapter: icdCode.chapter, codes: sql<number>`count(*)::int` })
      .from(icdCode)
      .groupBy(icdCode.chapter)
      .orderBy(asc(icdCode.chapter));
}

/* ────────────────────────────────────────────────────────────────────────────
 * Codes assigned to an encounter
 * ──────────────────────────────────────────────────────────────────────────── */

export type AssignedCode = {
  id: number;
  encounterId: number;
  type: DiagnosisType;
  codeId: number;
  code: string;
  title: string;
  chapter: string;
  codedAt: Date;
  codedBy: string | null;
};

async function assignedFor(encounterIds: number[]): Promise<Map<number, AssignedCode[]>> {
  const out = new Map<number, AssignedCode[]>();
  if (encounterIds.length === 0) return out;

  const rows = await db
      .select({
        id: encounterDiagnosis.id,
        encounterId: encounterDiagnosis.encounterId,
        type: encounterDiagnosis.diagnosisType,
        codeId: icdCode.id,
        code: icdCode.code,
        title: icdCode.title,
        chapter: icdCode.chapter,
        codedAt: encounterDiagnosis.codedAt,
        codedBy: appUser.name,
      })
      .from(encounterDiagnosis)
      .innerJoin(icdCode, eq(icdCode.id, encounterDiagnosis.icdCodeId))
      .leftJoin(appUser, eq(appUser.id, encounterDiagnosis.codedBy))
      .where(inArray(encounterDiagnosis.encounterId, encounterIds))
      .orderBy(asc(encounterDiagnosis.id));

  for (const r of rows) {
    // Primary first, then secondaries in the order they were coded.
    const bucket = out.get(r.encounterId) ?? [];
    bucket.push(r);
    out.set(r.encounterId, bucket);
  }
  for (const [, bucket] of out) {
    bucket.sort((a, b) => (a.type === PRIMARY ? -1 : 0) - (b.type === PRIMARY ? -1 : 0));
  }
  return out;
}

export async function getAssignedCodes(encounterId: number): Promise<AssignedCode[]> {
  return (await assignedFor([encounterId])).get(encounterId) ?? [];
}

/** Encounter ids that already carry at least one code. */
async function codedEncounterIds(): Promise<Set<number>> {
  return new Set(
    (await db
            .selectDistinct({ id: encounterDiagnosis.encounterId })
            .from(encounterDiagnosis))
      .map((r) => r.id)
  );
}

/* ────────────────────────────────────────────────────────────────────────────
 * What the coder codes from
 * ──────────────────────────────────────────────────────────────────────────── */

/**
 * Payload keys worth putting in front of a coder, in the order they help.
 * The diagnosis is what the primary code comes from; the history and the
 * procedures are where the secondary codes come from. Covers the specialty
 * templates and the general consultation template, whose clinical impression
 * (`assessment`) and past operations (`surgical_history`) a coder needs too.
 */
const CODING_KEYS = [
  "diagnosis",
  "final_diagnosis",
  "provisional_diagnosis",
  "assessment",
  "procedures",
  "chief_complaint",
  "past_history",
  "surgical_history",
];

export type NoteExcerpt = {
  noteId: number;
  noteTitle: string;
  signed: boolean;
  /** "Signed by …" from the note's own author; never the consultant of record. */
  signedBy: string;
  createdAt: Date;
  fields: { key: string; label: string; text: string; isDiagnosis: boolean }[];
};

function templateTitle(t: ClinicalTemplate | undefined): string {
  return t?.title ?? "Clinical Note";
}

/** The label a template gives a payload key, e.g. "Provisional Diagnosis". */
function fieldLabel(t: ClinicalTemplate | undefined, key: string): string {
  if (t) {
    for (const mode of ["consult", "round"] as const) {
      for (const section of templateSections(t, mode)) {
        const f = section.fields.find((x) => x.key === key);
        if (f) return f.label;
      }
    }
  }
  /* an unknown template falls through to the humanised key */
  return key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * The clinical text behind one encounter, newest note first — a discharge
 * summary's final diagnosis leads, the consultation note that preceded it
 * follows. This is what the coding screen shows beside the code search.
 */
export async function noteExcerpts(encounterId: number): Promise<NoteExcerpt[]> {
  const notes = await db
      .select()
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, encounterId))
      .orderBy(desc(clinicalNote.id));
  const signers = await signersById(notes.map((n) => n.authoredBy));
  // Each note's own definition (0019), else version 1 of its key (a note from before 0019).
  const stored = await storedTemplates(notes);
  const templateOf = (n: (typeof notes)[number]) => noteTemplateOf(n, stored);
  // A stay's signed discharge summary since 0023 (not a note): its final diagnosis leads.
  const structured = (await signedSummariesFor([encounterId])).get(encounterId);
  const lead: NoteExcerpt[] =
    structured?.finalDiagnosis && structured.signedAt
      ? [
          {
            noteId: -structured.summaryId,
            noteTitle: "Discharge Summary",
            signed: true,
            signedBy: structured.signerName ? `Signed by ${structured.signerName}` : "Signer not recorded",
            createdAt: structured.signedAt,
            fields: [{ key: "final_diagnosis", label: "Final Diagnosis", text: structured.finalDiagnosis.trim(), isDiagnosis: true }],
          },
        ]
      : [];

  return lead.concat(notes
    .map((n) => ({
      noteId: n.id,
      noteTitle: templateTitle(templateOf(n)),
      signed: n.signed,
      signedBy: signedByText(signerOf(signers, n.authoredBy)),
      createdAt: n.createdAt,
      fields: CODING_KEYS.filter((k) => typeof n.payload?.[k] === "string" && n.payload[k].trim())
        .map((k) => ({
          key: k,
          label: fieldLabel(templateOf(n), k),
          text: n.payload[k].trim(),
          isDiagnosis: k.includes("diagnosis"),
        })),
    }))
    .filter((n) => n.fields.length > 0));
}

/** The one-line diagnosis a worklist row shows. */
function diagnosisLine(payloads: { templateKey: string; payload: Record<string, string> }[]): string | null {
  const summary = payloads.find((p) => p.templateKey === DISCHARGE_TEMPLATE_KEY);
  const ordered = summary ? [summary, ...payloads.filter((p) => p !== summary)] : payloads;
  for (const p of ordered) {
    // A confirmed (final) diagnosis before the provisional one.
    for (const k of ["diagnosis", "final_diagnosis", "provisional_diagnosis"]) {
      const v = p.payload?.[k];
      if (typeof v === "string" && v.trim()) return v.trim();
    }
  }
  return null;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Case-sheet completeness — the three things an MRD department chases
 * ──────────────────────────────────────────────────────────────────────────── */

export type CaseSheet = {
  /** A clinical note exists on the encounter and the consultant signed it. */
  signedNote: boolean;
  /** A discharge summary exists. Only an inpatient episode has one. */
  dischargeSummary: boolean;
  summaryApplicable: boolean;
  coded: boolean;
  /** Everything applicable is present. */
  complete: boolean;
  missing: string[];
};

type NoteFacts = { signed: boolean; summary: boolean };

async function noteFactsFor(encounterIds: number[]): Promise<Map<number, NoteFacts>> {
  const out = new Map<number, NoteFacts>();
  if (encounterIds.length === 0) return out;

  for (const n of (await db
      .select({
        encounterId: clinicalNote.encounterId,
        templateKey: clinicalNote.templateKey,
        signed: clinicalNote.signed,
      })
      .from(clinicalNote)
      .where(inArray(clinicalNote.encounterId, encounterIds)))) {
    const f = out.get(n.encounterId) ?? { signed: false, summary: false };
    if (n.signed) f.signed = true;
    if (n.templateKey === DISCHARGE_TEMPLATE_KEY) f.summary = true;
    out.set(n.encounterId, f);
  }
  // A stay's signed discharge summary since 0023 is a discharge_summary row, not a note.
  for (const encounterId of (await signedSummariesFor(encounterIds)).keys()) {
    out.set(encounterId, { ...(out.get(encounterId) ?? { signed: false }), summary: true });
  }
  return out;
}

function caseSheet(type: string, facts: NoteFacts | undefined, coded: boolean): CaseSheet {
  const signedNote = facts?.signed ?? false;
  const dischargeSummary = facts?.summary ?? false;
  const summaryApplicable = type === "ipd";

  const missing: string[] = [];
  if (!signedNote) missing.push("signed clinical note");
  if (summaryApplicable && !dischargeSummary) missing.push("discharge summary");
  if (!coded) missing.push("ICD-10 coding");

  return {
    signedNote,
    dischargeSummary,
    summaryApplicable,
    coded,
    complete: missing.length === 0,
    missing,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * The two registers
 * ──────────────────────────────────────────────────────────────────────────── */

export type MrdRow = {
  encounterId: number;
  patientId: number;
  patientName: string;
  uhid: string;
  age: number;
  sex: string;
  encounterType: string;
  encounterStatus: string;
  department: string;
  consultantName: string;
  admittedAt: Date | null;
  dischargedAt: Date | null;
  /** Discharge for an inpatient, visit date for an outpatient. */
  closedAt: Date;
  stayDays: number;
  diagnosis: string | null;
  codes: AssignedCode[];
  primary: AssignedCode | null;
  secondaries: AssignedCode[];
  sheet: CaseSheet;
};

async function baseRows() {
  return await db
      .select({
        encounterId: encounter.id,
        patientId: patient.id,
        patientName: patient.name,
        uhid: patient.uhid,
        age: patient.age,
        sex: patient.sex,
        encounterType: encounter.type,
        encounterStatus: encounter.status,
        department: encounter.department,
        startedAt: encounter.startedAt,
        consultantName: consultant.name,
        admittedAt: admission.admittedAt,
        dischargedAt: admission.dischargedAt,
      })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .leftJoin(admission, eq(admission.encounterId, encounter.id))
      .where(inArray(encounter.status, CODEABLE));
}

async function build(
  rows: Awaited<ReturnType<typeof baseRows>>,
  now: Date
): Promise<MrdRow[]> {
  const ids = rows.map((r) => r.encounterId);
  const codes = await assignedFor(ids);
  const facts = await noteFactsFor(ids);

  const payloads = new Map<number, { templateKey: string; payload: Record<string, string> }[]>();
  if (ids.length > 0) {
    for (const n of (await db
          .select({
            encounterId: clinicalNote.encounterId,
            templateKey: clinicalNote.templateKey,
            payload: clinicalNote.payload,
          })
          .from(clinicalNote)
          .where(inArray(clinicalNote.encounterId, ids))
          .orderBy(desc(clinicalNote.id)))) {
      const bucket = payloads.get(n.encounterId) ?? [];
      bucket.push({ templateKey: n.templateKey, payload: n.payload });
      payloads.set(n.encounterId, bucket);
    }
    // A signed discharge summary since 0023 leads with its final diagnosis, as a summary note did.
    for (const [encounterId, s] of await signedSummariesFor(ids)) {
      if (!s.finalDiagnosis) continue;
      payloads.set(encounterId, [
        { templateKey: DISCHARGE_TEMPLATE_KEY, payload: { diagnosis: s.finalDiagnosis } },
        ...(payloads.get(encounterId) ?? []),
      ]);
    }
  }

  return rows.map((r) => {
    const assigned = codes.get(r.encounterId) ?? [];
    const primary = assigned.find((c) => c.type === PRIMARY) ?? null;
    return {
      encounterId: r.encounterId,
      patientId: r.patientId,
      patientName: r.patientName,
      uhid: r.uhid,
      age: r.age,
      sex: r.sex,
      encounterType: r.encounterType,
      encounterStatus: r.encounterStatus,
      department: r.department,
      consultantName: r.consultantName,
      admittedAt: r.admittedAt,
      dischargedAt: r.dischargedAt,
      closedAt: r.dischargedAt ?? r.startedAt,
      stayDays: r.admittedAt ? bedDays(r.admittedAt, r.dischargedAt ?? now) : 0,
      diagnosis: diagnosisLine(payloads.get(r.encounterId) ?? []),
      codes: assigned,
      primary,
      secondaries: assigned.filter((c) => c.type !== PRIMARY),
      sheet: caseSheet(r.encounterType, facts.get(r.encounterId), assigned.length > 0),
    };
  });
}

/** Finished episodes with no ICD-10 code against them — the coding backlog. */
export async function getCodingWorklist(now: Date = new Date()): Promise<MrdRow[]> {
  const coded = await codedEncounterIds();
  const rows = (await baseRows()).filter((r) => !coded.has(r.encounterId));
  // Oldest discharge first: the backlog is worked from the far end.
  return (await build(rows, now)).sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime());
}

/**
 * The coding backlog as a count and its oldest episode, without building each
 * row: the same episodes `getCodingWorklist` lists (finished, no code yet),
 * for the dashboard.
 */
export async function codingBacklog(): Promise<{ count: number; oldest: Date | null }> {
  const [coded, rows] = await Promise.all([codedEncounterIds(), baseRows()]);
  let count = 0;
  let oldest: Date | null = null;
  for (const r of rows) {
    if (coded.has(r.encounterId)) continue;
    count += 1;
    const closedAt = r.dischargedAt ?? r.startedAt;
    if (!oldest || closedAt.getTime() < oldest.getTime()) oldest = closedAt;
  }
  return { count, oldest };
}

/** Coded episodes — the case-record register, newest coding first. */
export async function getCaseRecords(chapter?: string, now: Date = new Date()): Promise<MrdRow[]> {
  const coded = await codedEncounterIds();
  const rows = (await baseRows()).filter((r) => coded.has(r.encounterId));
  const built = (await build(rows, now)).filter(
    (r) => !chapter || r.codes.some((c) => c.chapter === chapter)
  );
  return built.sort((a, b) => {
    const at = a.codes[0]?.codedAt.getTime() ?? 0;
    const bt = b.codes[0]?.codedAt.getTime() ?? 0;
    // Newest first; a tie by the episode's close, then its id (stable on refresh).
    return bt - at || b.closedAt.getTime() - a.closedAt.getTime() || b.encounterId - a.encounterId;
  });
}

/** Chapters represented across the coded records, with how many records each. */
export function recordChapters(rows: MrdRow[]): { chapter: string; records: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    for (const chapter of new Set(r.codes.map((c) => c.chapter))) {
      counts.set(chapter, (counts.get(chapter) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([chapter, records]) => ({ chapter, records }))
    .sort((a, b) => b.records - a.records || a.chapter.localeCompare(b.chapter));
}

/* ────────────────────────────────────────────────────────────────────────────
 * One encounter
 * ──────────────────────────────────────────────────────────────────────────── */

export type CodingContext = {
  encounter: Encounter;
  patient: Patient;
  consultant: Consultant;
  admittedAt: Date | null;
  dischargedAt: Date | null;
  stayDays: number;
  sheet: CaseSheet;
  codes: AssignedCode[];
  primary: AssignedCode | null;
  secondaries: AssignedCode[];
};

export async function getCodingContext(
  encounterId: number,
  now: Date = new Date()
): Promise<CodingContext | null> {
  const [row] = await db
      .select({ encounter, patient, consultant })
      .from(encounter)
      .innerJoin(patient, eq(patient.id, encounter.patientId))
      .innerJoin(consultant, eq(consultant.id, encounter.consultantId))
      .where(eq(encounter.id, encounterId))
      .limit(1);
  if (!row) return null;

  const [adm] = await db
      .select()
      .from(admission)
      .where(eq(admission.encounterId, encounterId))
      .orderBy(desc(admission.admittedAt))
      .limit(1);

  const codes = await getAssignedCodes(encounterId);
  const facts = (await noteFactsFor([encounterId])).get(encounterId);

  return {
    encounter: row.encounter,
    patient: row.patient,
    consultant: row.consultant,
    admittedAt: adm?.admittedAt ?? null,
    dischargedAt: adm?.dischargedAt ?? null,
    stayDays: adm ? bedDays(adm.admittedAt, adm.dischargedAt ?? now) : 0,
    sheet: caseSheet(row.encounter.type, facts, codes.length > 0),
    codes,
    primary: codes.find((c) => c.type === PRIMARY) ?? null,
    secondaries: codes.filter((c) => c.type !== PRIMARY),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
 * Desk totals
 * ──────────────────────────────────────────────────────────────────────────── */

export type MrdPosition = {
  toCode: number;
  incompleteSheets: number;
  codedRecords: number;
  masterSize: number;
};

export async function mrdPosition(worklist: MrdRow[], records: MrdRow[]): Promise<MrdPosition> {
  return {
    toCode: worklist.length,
    incompleteSheets: [...worklist, ...records].filter((r) => !r.sheet.complete).length,
    codedRecords: records.length,
    masterSize: (await icdMasterSize()),
  };
}
