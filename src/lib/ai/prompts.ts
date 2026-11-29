import { PLACEHOLDER_NOTE } from "@/lib/ai/deidentify";
import { extractJson, plainAnswer, str } from "@/lib/ai/parse";

/**
 * The prompt for each assistant, built from facts the server has already read
 * and de-identified. Pure: the specs build every prompt from fixed inputs.
 *
 * Each builder returns the system prompt (the rules), the user prompt (the
 * record), an output cap and an effort hint for providers that take one.
 * Every system prompt says the answer is a draft for a clinician, that
 * nothing may be invented, and how identifiers were removed.
 */

export type BuiltPrompt = {
  system: string;
  user: string;
  /** Output cap (thinking included, for models that think). */
  maxTokens: number;
  /** For providers with an effort control: how hard to think. */
  effort: "low" | "medium";
};

const BASE_RULES = [
  "You assist clinical staff at a hospital in India. Your answer is a DRAFT that a qualified clinician will read, correct and decide on; it is never saved or acted on without them.",
  "Use only the facts given below. Never invent a finding, value, date, drug, dose or diagnosis. Where the record is silent, say \"Not recorded\".",
  "Keep every number, unit and drug name exactly as written.",
  PLACEHOLDER_NOTE,
].join("\n");

const block = (title: string, body: string) => `## ${title}\n${body.trim() || "Not recorded"}`;

/* ── a. Discharge summary draft ─────────────────────────────────────────── */

/** The discharge summary's text fields the draft fills (SUMMARY_TEXT_FIELDS in @/lib/discharge). */
export const DISCHARGE_DRAFT_KEYS = [
  "finalDiagnosis",
  "courseInHospital",
  "treatmentGiven",
  "procedures",
  "investigationsSummary",
  "conditionAtDischarge",
  "advice",
  "diet",
  "redFlags",
] as const;
export type DischargeDraftKey = (typeof DISCHARGE_DRAFT_KEYS)[number];
export type DischargeDraft = Partial<Record<DischargeDraftKey, string>>;

export type DischargeFacts = {
  patient: string;
  department: string;
  admitted: string;
  stayDays: number;
  notes: { title: string; when: string; text: string }[];
  nursing: { when: string; text: string }[];
  labs: { test: string; when: string; results: string }[];
  imaging: { study: string; when: string; impression: string }[];
  medicines: string[];
  procedures: string[];
};

export function dischargePrompt(f: DischargeFacts): BuiltPrompt {
  const system = [
    BASE_RULES,
    "Task: draft a discharge summary from the inpatient record.",
    "Answer with ONE JSON object and nothing else, with exactly these string keys:",
    DISCHARGE_DRAFT_KEYS.join(", ") + ".",
    "finalDiagnosis: the working or final diagnosis as recorded. courseInHospital: a short narrative of the stay, in order. treatmentGiven: medicines and other treatment given. procedures: each procedure with its date, or \"Nil\". investigationsSummary: key results and their trend. conditionAtDischarge: as recorded, else \"Not recorded\". advice, diet, redFlags: only what the record supports; otherwise \"To be completed by the doctor\".",
  ].join("\n");
  const user = [
    block("Patient", `${f.patient}. Department: ${f.department}. Admitted ${f.admitted}; ${f.stayDays} day(s) so far.`),
    block("Clinical notes (oldest first)", f.notes.map((n) => `### ${n.title} (${n.when})\n${n.text}`).join("\n\n")),
    block("Nursing observations (latest)", f.nursing.map((n) => `- ${n.when}: ${n.text}`).join("\n")),
    block("Released laboratory results", f.labs.map((l) => `- ${l.test} (${l.when}): ${l.results}`).join("\n")),
    block("Imaging impressions", f.imaging.map((i) => `- ${i.study} (${i.when}): ${i.impression}`).join("\n")),
    block("Medicines prescribed", f.medicines.map((m) => `- ${m}`).join("\n")),
    block("Procedures and surgery", f.procedures.map((p) => `- ${p}`).join("\n")),
  ].join("\n\n");
  return { system, user, maxTokens: 16000, effort: "medium" };
}

/** The draft's sections from the model's JSON; missing or non-string keys are left out. Null when no JSON object came back. */
export function parseDischargeDraft(text: string): DischargeDraft | null {
  const json = extractJson(text);
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const out: DischargeDraft = {};
  for (const k of DISCHARGE_DRAFT_KEYS) {
    const v = str((json as Record<string, unknown>)[k]);
    if (v) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/* ── b. ICD-10 coding helper ────────────────────────────────────────────── */

export type IcdFacts = {
  diagnosis: string;
  /** Codes of the hospital's master the server found for these words: the only codes the model may choose. */
  candidates: { code: string; title: string }[];
};

export function icdPrompt(f: IcdFacts): BuiltPrompt {
  const system = [
    BASE_RULES,
    "Task: suggest ICD-10 codes for the diagnosis text, for a medical records coder to review.",
    "Choose ONLY codes from the candidate list (the hospital's ICD-10 master). Never write a code that is not on the list. If none fits, answer with an empty list.",
    'Answer with ONE JSON array and nothing else: [{"code": "...", "type": "primary" or "secondary", "reason": "one short sentence"}], at most 6 items, the best primary first.',
  ].join("\n");
  const user = [
    block("Diagnosis text", f.diagnosis),
    block("Candidate codes (code: title)", f.candidates.map((c) => `${c.code}: ${c.title}`).join("\n")),
  ].join("\n\n");
  return { system, user, maxTokens: 8000, effort: "low" };
}

export type RawIcdSuggestion = { code: string; type: "primary" | "secondary"; reason: string };

/** The model's suggestions as written (not yet checked against the master: @/lib/ai/icd does that). */
export function parseIcdSuggestions(text: string): RawIcdSuggestion[] {
  const json = extractJson(text);
  const list = Array.isArray(json) ? json : json && typeof json === "object" && Array.isArray((json as { codes?: unknown }).codes) ? (json as { codes: unknown[] }).codes : [];
  const out: RawIcdSuggestion[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const code = str((item as Record<string, unknown>).code, 16);
    if (!code) continue;
    const type = str((item as Record<string, unknown>).type) === "secondary" ? "secondary" : "primary";
    out.push({ code, type, reason: str((item as Record<string, unknown>).reason, 300) });
  }
  return out;
}

/* ── c. Clinical note tidy-up ───────────────────────────────────────────── */

export const TIDY_KINDS = { doctor: "a doctor's clinical note", nurse: "a nurse's observation note" } as const;
export type TidyKind = keyof typeof TIDY_KINDS;
export const TIDY_MAX_CHARS = 6000;

export function tidyPrompt(text: string, kind: TidyKind): BuiltPrompt {
  const system = [
    BASE_RULES,
    `Task: tidy ${TIDY_KINDS[kind]}: correct spelling, grammar and punctuation, and lay it out in short clear sentences or lines.`,
    "Keep every fact, every number, every unit and every drug exactly. Do not add anything, do not remove anything, do not interpret, do not add a diagnosis or advice. Keep the clinician's standard abbreviations (BP, SpO2, c/o, h/o, NAD).",
    "Answer with the tidied note only: no heading, no comment, no quotation marks.",
  ].join("\n");
  return { system, user: block("Note", text.slice(0, TIDY_MAX_CHARS)), maxTokens: 8000, effort: "low" };
}

export function parseTidy(text: string): string {
  return plainAnswer(text, TIDY_MAX_CHARS * 2);
}

/* ── d. Triage helper ───────────────────────────────────────────────────── */

/** The casualty acuity levels (TRIAGE_LEVELS in @/lib/constants): the only answers accepted. */
export const TRIAGE_VALUES = ["red", "amber", "green"] as const;
export type TriageValue = (typeof TRIAGE_VALUES)[number];

export type TriageFacts = { patient: string; complaint: string; arrivalMode: string | null; vitals: string | null };

export function triagePrompt(f: TriageFacts): BuiltPrompt {
  const system = [
    BASE_RULES,
    "Task: suggest a casualty triage level for the nurse, who decides. Levels: red = immediate (threat to life or limb), amber = urgent, green = standard.",
    "When in doubt between two levels, suggest the more urgent one.",
    'Answer with ONE JSON object and nothing else: {"level": "red" | "amber" | "green", "reasons": ["..."], "ask": ["what the nurse should check now"]}, at most 4 reasons and 4 checks.',
  ].join("\n");
  const user = [
    block("Patient", f.patient),
    block("Presenting complaint", f.complaint),
    block("Arrival mode", f.arrivalMode ?? ""),
    block("Vitals", f.vitals ?? ""),
  ].join("\n\n");
  return { system, user, maxTokens: 8000, effort: "low" };
}

export type TriageSuggestion = { level: TriageValue; reasons: string[]; ask: string[] };

/** The suggestion, if the model named one of the three levels; null otherwise. */
export function parseTriage(text: string): TriageSuggestion | null {
  const json = extractJson(text);
  if (!json || typeof json !== "object" || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  const level = str(o.level).toLowerCase();
  if (!(TRIAGE_VALUES as readonly string[]).includes(level)) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, 4) : []);
  return { level: level as TriageValue, reasons: list(o.reasons), ask: list(o.ask) };
}

/* ── e. Drug allergy and interaction explainer ──────────────────────────── */

export type InteractionFacts = {
  patient: string;
  medicines: string[];
  /** What the app's own allergy rules found (@/lib/allergy-match): the findings to explain. */
  ruleFindings: string[];
  allergies: string[];
};

export function interactionPrompt(f: InteractionFacts): BuiltPrompt {
  const system = [
    BASE_RULES,
    "Task: explain, for the doctor or pharmacist, the allergy warnings the hospital's own rules found on this prescription, in plain words: why each matters and what to check before going ahead.",
    "The rule findings are the facts; do not overrule them and do not say a warned drug is safe.",
    "Then, under the heading \"For pharmacist verification\", list any drug-drug interaction concerns between the listed medicines you are aware of, each marked as NOT checked by the hospital's rules and to be confirmed in a drug reference. If you know of none, say so.",
    "Plain text, short paragraphs or bullet points. No dosing changes.",
  ].join("\n");
  const user = [
    block("Patient", f.patient),
    block("Medicines on this prescription", f.medicines.map((m) => `- ${m}`).join("\n")),
    block("Allergies on record", f.allergies.map((a) => `- ${a}`).join("\n")),
    block("Allergy warnings found by the hospital's rules", f.ruleFindings.length ? f.ruleFindings.map((r) => `- ${r}`).join("\n") : "None"),
  ].join("\n\n");
  return { system, user, maxTokens: 8000, effort: "low" };
}

/* ── f. Lab report explainer for patients ───────────────────────────────── */

/** English and one regional language (Tamil). */
export const LAB_LANGUAGES = { en: "English", ta: "Tamil" } as const;
export type LabLanguage = keyof typeof LAB_LANGUAGES;

export function isLabLanguage(v: string): v is LabLanguage {
  return Object.prototype.hasOwnProperty.call(LAB_LANGUAGES, v);
}

export type LabFacts = { patient: string; test: string; results: { analyte: string; value: string; unit: string | null; range: string | null; flag: string }[] };

export function labExplainerPrompt(f: LabFacts, language: LabLanguage): BuiltPrompt {
  const system = [
    BASE_RULES,
    `Task: explain this released laboratory report to the patient in simple ${LAB_LANGUAGES[language]}${language === "ta" ? " (Tamil script)" : ""}, at the reading level of a newspaper.`,
    "For each result say what the test measures and whether the value is within, above or below the reference range given. Do not diagnose, do not predict, do not suggest medicines or diet. End by telling the patient to discuss the report with their doctor, who will explain what it means for them.",
    "Plain text, short sentences, no tables.",
  ].join("\n");
  const user = [
    block("Patient", f.patient),
    block("Test", f.test),
    block(
      "Results (analyte: value unit, reference range, flag)",
      f.results.map((r) => `- ${r.analyte}: ${r.value}${r.unit ? ` ${r.unit}` : ""}; range ${r.range ?? "not given"}; ${r.flag}`).join("\n")
    ),
  ].join("\n\n");
  return { system, user, maxTokens: 8000, effort: "low" };
}

/* ── h. Claim pack checker ──────────────────────────────────────────────── */

export type ClaimFacts = {
  patient: string;
  payer: string;
  encounterType: string;
  diagnosis: string;
  procedures: string[];
  /** The rule checklist (@/lib/ai/claim): each item and whether it is met. */
  checklist: { item: string; met: boolean; detail: string }[];
};

export function claimPrompt(f: ClaimFacts): BuiltPrompt {
  const system = [
    BASE_RULES,
    "Task: review an insurance claim pack before it is submitted, for the insurance desk. The checklist was computed by the hospital's rules from the record and is correct; do not contradict it.",
    "List, most important first: (1) each checklist item not met and what document or step would meet it; (2) anything a payer commonly queries for this diagnosis or procedure that the pack does not show (for example a missing investigation report supporting the diagnosis), marked as a suggestion.",
    "Plain text, bullet points, at most 10. Never comment on the amount.",
  ].join("\n");
  const user = [
    block("Patient", f.patient),
    block("Payer", f.payer),
    block("Encounter", f.encounterType),
    block("Diagnosis", f.diagnosis),
    block("Procedures", f.procedures.map((p) => `- ${p}`).join("\n")),
    block("Checklist", f.checklist.map((c) => `- [${c.met ? "x" : " "}] ${c.item}: ${c.detail}`).join("\n")),
  ].join("\n\n");
  return { system, user, maxTokens: 8000, effort: "low" };
}

/** A plain-text answer (explainers and the claim review). */
export function parsePlain(text: string): string {
  return plainAnswer(text, 8000);
}
