import { templateSections, type ClinicalTemplate } from "@/lib/templates";
import { NOTE_MODE_KEY } from "@/lib/templates/payload";
import type { Prescription } from "@/lib/db";

/**
 * Server-safe helpers shared by the doctor's screens (`/doctor/**`) and the two
 * printed clinical documents (`/print/prescription`, `/print/discharge-summary`).
 *
 * Nothing here re-implements a shared module — it is the glue that lets one
 * generic template renderer also carry the discharge summary, plus the small
 * amount of clinical vocabulary (doses, frequencies, discharge types) the
 * prescribing form needs.
 */

/**
 * The discharge summary template and its ordered field list now live in the
 * shared registry, so `getTemplate("discharge-summary")` resolves from any
 * screen that renders a saved note by its key. Re-exported here to keep the
 * doctor screens' existing imports working.
 */
export {
  DISCHARGE_TEMPLATE,
  DISCHARGE_TEMPLATE_KEY,
  DISCHARGE_FIELDS,
} from "@/lib/templates";

export const DISCHARGE_TYPES = [
  "Routine Discharge",
  "Discharge on Request",
  "Discharged Against Medical Advice",
  "Referred to Higher Centre",
] as const;

/* ── Note payload plumbing ───────────────────────────────────────────────── */

/**
 * Re-exported from the server-safe module. It cannot come from
 * `@/components/template-form`: that is a `"use client"` boundary, and Next
 * rewrites every export of a client module into a client reference, so calling
 * it from a server action throws at runtime.
 */
export { collectTemplatePayload } from "@/lib/templates/payload";

/**
 * A first consultation and a ward round are stored against the same template
 * key. A note records which it is (`NOTE_MODE_KEY`); a note saved before that
 * was recorded is read back from the template keys it carries, whichever
 * variant matches more of them.
 */
export function noteMode(
  template: ClinicalTemplate,
  payload: Record<string, string>
): "consult" | "round" {
  const recorded = payload[NOTE_MODE_KEY];
  if (recorded === "consult" || recorded === "round") return recorded;
  const score = (mode: "consult" | "round") =>
    templateSections(template, mode)
      .flatMap((s) => s.fields)
      .filter((f) => payload[f.key] !== undefined).length;
  return score("round") > score("consult") ? "round" : "consult";
}

/**
 * Pull one labelled value out of a saved note without knowing the specialty —
 * the printed prescription needs "the diagnosis" and "the advice" whichever of
 * the four templates authored the note.
 */
export function findNoteField(
  template: ClinicalTemplate,
  payload: Record<string, string>,
  mode: "consult" | "round",
  match: RegExp
): { label: string; value: string } | null {
  for (const section of templateSections(template, mode)) {
    for (const f of section.fields) {
      if (match.test(f.key) && payload[f.key]) {
        return { label: f.label, value: payload[f.key] };
      }
    }
  }
  return null;
}

/**
 * A note's diagnosis: the final (confirmed) diagnosis when the template has
 * one and it is filled in, otherwise the first diagnosis field that is (the
 * provisional diagnosis).
 */
export function findNoteDiagnosis(
  template: ClinicalTemplate,
  payload: Record<string, string>,
  mode: "consult" | "round"
): { label: string; value: string } | null {
  return findNoteField(template, payload, mode, /^final_diagnosis$/) ?? findNoteField(template, payload, mode, /diagnos/);
}

/* ── Document numbering ──────────────────────────────────────────────────── */

const docNo = (prefix: string, id: number, on: Date) =>
  `${prefix}/${on.getFullYear()}/${String(id).padStart(5, "0")}`;

/** OP/2026/00042 — printed on the prescription, matching the UHID house style. */
export const opNo = (encounterId: number, on: Date) => docNo("OP", encounterId, on);

/** IP/2026/00012 — printed on the discharge summary. */
export const ipNo = (admissionId: number, on: Date) => docNo("IP", admissionId, on);

/* ── Prescribing vocabulary ──────────────────────────────────────────────── */

/** Fallback drug list when the service master carries no Pharmacy items yet. */
export const DRUG_SUGGESTIONS = [
  "Tab. Paracetamol 650mg",
  "Tab. Azithromycin 500mg",
  "Tab. Amoxicillin + Clavulanate 625mg",
  "Cap. Omeprazole 20mg",
  "Tab. Pantoprazole 40mg",
  "Tab. Cetirizine 10mg",
  "Tab. Metformin 500mg",
  "Tab. Telmisartan 40mg",
  "Tab. Atorvastatin 10mg",
  "Tab. Diclofenac 50mg",
  "Tab. Ondansetron 4mg",
  "Syp. Paracetamol 250mg/5ml",
  "Tab. Ferrous Ascorbate 100mg",
  "Tab. Calcium Carbonate 500mg + Vitamin D3",
  "Inj. Ceftriaxone 1g",
  "ORS Sachet",
] as const;

export const DOSE_OPTIONS = [
  "1 tab",
  "2 tabs",
  "1/2 tab",
  "1 cap",
  "5 ml",
  "10 ml",
  "1 sachet",
  "1 vial",
  "Apply locally",
] as const;

/** Indian prescribing shorthand — morning-afternoon-night. */
export const FREQUENCY_OPTIONS = [
  { value: "1-0-0", label: "1-0-0 · once daily, morning" },
  { value: "0-0-1", label: "0-0-1 · once daily, night" },
  { value: "1-0-1", label: "1-0-1 · twice daily (BD)" },
  { value: "1-1-1", label: "1-1-1 · thrice daily (TDS)" },
  { value: "1-1-1-1", label: "1-1-1-1 · four times daily (QID)" },
  { value: "0-1-0", label: "0-1-0 · once daily, afternoon" },
  { value: "SOS", label: "SOS · when required" },
  { value: "STAT", label: "STAT · immediately, single dose" },
] as const;

export const DURATION_OPTIONS = [
  "3 days",
  "5 days",
  "7 days",
  "10 days",
  "15 days",
  "1 month",
  "Continue",
] as const;

/**
 * One prescription as a discharge-medication line, offered on the discharge
 * form for the clinician to add (never pre-filled). The quantity is what was
 * issued in hospital, not a take-home instruction, so it is left out.
 */
export function rxLine(rx: Prescription): string {
  return `${rx.drugName} · ${rx.dose} · ${rx.frequency} · ${rx.duration}`;
}
