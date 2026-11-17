import type { Tone } from "@/components/ui/badge";
import { DOSE_OPTIONS, DURATION_OPTIONS, FREQUENCY_OPTIONS, DRUG_NAME_MAX } from "@/lib/prescribing";
import { datetimeLocalValue, parseDateValue, parseDatetimeLocal } from "@/lib/surgery";

/**
 * The discharge summary (hospital feedback step 3, owner decisions of 17 Nov
 * 2026; migration 0023, `discharge_summary`). Pure vocabulary and checks, no
 * server imports, so the screens, the prints, the actions and the seed share
 * one definition.
 *
 * Draft -> Sign -> Discharge. A doctor saves the summary as a draft at any
 * time during the stay (saving never discharges), signs it (locked from then
 * on; a correction is an addendum), and the discharge itself is refused until
 * the summary is signed. The first time a print-capable role opens the signed
 * summary's print page it is recorded as printed (once).
 */

/* ── Discharge types ─────────────────────────────────────────────────────── */

export const DISCHARGE_TYPE_CODES = ["normal", "on_request", "lama", "referred", "absconded", "death"] as const;
export type DischargeTypeCode = (typeof DISCHARGE_TYPE_CODES)[number];

export const DISCHARGE_TYPE_LABEL: Record<DischargeTypeCode, string> = {
  normal: "Normal",
  on_request: "On request",
  lama: "LAMA (left against medical advice)",
  referred: "Referred",
  absconded: "Absconded",
  death: "Death",
};

export function isDischargeType(v: string): v is DischargeTypeCode {
  return (DISCHARGE_TYPE_CODES as readonly string[]).includes(v);
}

/**
 * Discharge types written before 0023 (free text on `admission.discharge_type`,
 * from the old discharge form and the demo seed), read as today's types. Only
 * for display: nothing on record is rewritten.
 */
const LEGACY_DISCHARGE_TYPE: Record<string, DischargeTypeCode> = {
  routine: "normal",
  "routine discharge": "normal",
  "normal discharge": "normal",
  "on request": "on_request",
  "discharge on request": "on_request",
  dama: "lama",
  "discharged against medical advice": "lama",
  "referred to higher centre": "referred",
};

/**
 * Any stored discharge type as it is shown: a code, today's label (what a
 * discharge writes on the admission since 0023) or a legacy value. Anything
 * else is shown as it was written; empty is null.
 */
export function dischargeTypeLabel(raw: string | null | undefined): string | null {
  const v = String(raw ?? "").trim();
  if (!v) return null;
  if (isDischargeType(v)) return DISCHARGE_TYPE_LABEL[v];
  const lower = v.toLowerCase();
  const byLabel = DISCHARGE_TYPE_CODES.find((c) => DISCHARGE_TYPE_LABEL[c].toLowerCase() === lower);
  if (byLabel) return DISCHARGE_TYPE_LABEL[byLabel];
  const legacy = LEGACY_DISCHARGE_TYPE[lower];
  return legacy ? DISCHARGE_TYPE_LABEL[legacy] : v;
}

/* ── Status ──────────────────────────────────────────────────────────────── */

export const SUMMARY_STATUSES = ["draft", "signed", "printed"] as const;
export type SummaryStatus = (typeof SUMMARY_STATUSES)[number];

/** A stay's summary as the Summaries list filters it: no row yet is "not started". */
export const SUMMARY_FILTERS = ["not_started", "draft", "signed", "printed"] as const;
export type SummaryFilter = (typeof SUMMARY_FILTERS)[number];

export const SUMMARY_STATUS_LABEL: Record<SummaryFilter, string> = {
  not_started: "Not started",
  draft: "Draft",
  signed: "Signed",
  printed: "Printed",
};

export const SUMMARY_STATUS_TONE: Record<SummaryFilter, Tone> = {
  not_started: "neutral",
  draft: "warn",
  signed: "ok",
  printed: "done",
};

export function isSummaryFilter(v: string | undefined): v is SummaryFilter {
  return !!v && (SUMMARY_FILTERS as readonly string[]).includes(v);
}

/* ── Fields ──────────────────────────────────────────────────────────────── */

/** The summary's text fields, in the order they are written and printed. */
export const SUMMARY_TEXT_FIELDS = [
  { key: "finalDiagnosis", label: "Final Diagnosis", prompt: "The diagnosis the stay ends on" },
  { key: "courseInHospital", label: "Course in Hospital", prompt: "Progress through the stay and the response to treatment" },
  { key: "treatmentGiven", label: "Treatment Given", prompt: "Medicines, fluids and other treatment given in hospital" },
  { key: "procedures", label: "Procedures / Surgery", prompt: "Each procedure or operation with its date, or Nil" },
  { key: "investigationsSummary", label: "Investigations Summary", prompt: "The key results and their trend" },
  { key: "conditionAtDischarge", label: "Condition at Discharge", prompt: "How the patient leaves" },
  { key: "advice", label: "Advice", prompt: "Activity, wound care and what to bring at follow-up" },
  { key: "diet", label: "Diet", prompt: "Diet to follow at home" },
  { key: "redFlags", label: "Return Immediately If", prompt: "The warning signs that need the patient back at once" },
] as const;

export type SummaryTextKey = (typeof SUMMARY_TEXT_FIELDS)[number]["key"];

export const SUMMARY_TEXT_MAX = 8000;
export const DEATH_CAUSE_MAX = 500;
export const NOTES_MAX = 200;
export const ADDENDUM_MIN = 10;
export const ADDENDUM_MAX = 4000;

/** Rows offered for take-home medicines: what is on the draft plus a few blank ones, up to the cap. */
export const MEDICATION_ROWS_EXTRA = 3;
export const MEDICATION_ROWS_MAX = 20;

/** Why a signed summary is corrected by an addendum. */
export const SUMMARY_ADDENDUM_REASONS = [
  "Correction of an error in the summary",
  "Additional information",
  "Result received after signing",
  "Change to discharge medication",
  "Change to follow-up advice",
] as const;

export function isAddendumReason(v: string): boolean {
  return (SUMMARY_ADDENDUM_REASONS as readonly string[]).includes(v);
}

/* ── Reading the form ────────────────────────────────────────────────────── */

export type MedicationInput = {
  drugName: string;
  dose: string;
  frequency: string;
  duration: string;
  notes: string | null;
};

export type SummaryValues = Record<SummaryTextKey, string | null> & {
  dischargeType: DischargeTypeCode | null;
  followUpDate: string | null;
  followUpConsultantId: number | null;
  deathAt: Date | null;
  deathImmediateCause: string | null;
  deathUnderlyingCause: string | null;
  medications: MedicationInput[];
};

type Getter = (key: string) => string;

const DOSES = DOSE_OPTIONS as readonly string[];
const FREQUENCIES = FREQUENCY_OPTIONS.map((f) => f.value) as readonly string[];
const DURATIONS = DURATION_OPTIONS as readonly string[];

const clean = (v: string): string | null => {
  const t = v.replace(/\r\n/g, "\n").trim();
  return t === "" ? null : t;
};

/**
 * The summary form read and checked for a draft save: every value optional,
 * but what is given must be readable (a discharge type from the list, a real
 * date, a follow-up consultant id, a medicine line complete with its dose,
 * frequency and duration from the pad's lists). A death needs its date and
 * time and both causes even on a draft (the table's CHECK); another type
 * drops them. The first problem is the error.
 */
export function readSummaryForm(get: Getter): { ok: true; values: SummaryValues } | { ok: false; error: string } {
  const text = {} as Record<SummaryTextKey, string | null>;
  for (const f of SUMMARY_TEXT_FIELDS) {
    const v = clean(get(f.key));
    if (v && v.length > SUMMARY_TEXT_MAX) return { ok: false, error: `Keep ${f.label} under ${SUMMARY_TEXT_MAX} characters.` };
    text[f.key] = v;
  }

  const rawType = get("dischargeType").trim();
  if (rawType && !isDischargeType(rawType)) return { ok: false, error: "Choose a discharge type from the list." };
  const dischargeType = rawType ? (rawType as DischargeTypeCode) : null;

  const rawDate = get("followUpDate").trim();
  const followUpDay = rawDate ? parseDateValue(rawDate) : null;
  if (rawDate && !followUpDay) return { ok: false, error: "Enter the follow-up date as a real date." };

  const rawConsultant = get("followUpConsultantId").trim();
  const followUpConsultantId = rawConsultant ? Number(rawConsultant) : null;
  if (followUpConsultantId !== null && !(Number.isSafeInteger(followUpConsultantId) && followUpConsultantId > 0)) {
    return { ok: false, error: "Choose the follow-up consultant from the list." };
  }

  let deathAt: Date | null = null;
  let deathImmediateCause: string | null = null;
  let deathUnderlyingCause: string | null = null;
  if (dischargeType === "death") {
    deathAt = parseDatetimeLocal(get("deathAt"));
    deathImmediateCause = clean(get("deathImmediateCause"));
    deathUnderlyingCause = clean(get("deathUnderlyingCause"));
    if (!deathAt) return { ok: false, error: "A death needs the date and time of death." };
    if (deathAt.getTime() > Date.now() + 60_000) return { ok: false, error: "The time of death cannot be in the future." };
    if (!deathImmediateCause) return { ok: false, error: "A death needs the immediate cause of death." };
    if (!deathUnderlyingCause) return { ok: false, error: "A death needs the underlying cause of death." };
    if (deathImmediateCause.length > DEATH_CAUSE_MAX || deathUnderlyingCause.length > DEATH_CAUSE_MAX) {
      return { ok: false, error: `Keep each cause of death under ${DEATH_CAUSE_MAX} characters.` };
    }
  }

  const medications: MedicationInput[] = [];
  const rows = Math.min(Number(get("medRows")) || 0, MEDICATION_ROWS_MAX);
  for (let i = 0; i < rows; i++) {
    const drugName = (clean(get(`medDrug_${i}`)) ?? "").replace(/\s+/g, " ");
    const dose = get(`medDose_${i}`).trim();
    const frequency = get(`medFrequency_${i}`).trim();
    const duration = get(`medDuration_${i}`).trim();
    const notes = clean(get(`medNotes_${i}`));
    if (!drugName && !dose && !frequency && !duration && !notes) continue;
    const n = medications.length + 1;
    if (!drugName) return { ok: false, error: `Medicine ${n}: write the drug.` };
    if (drugName.length > DRUG_NAME_MAX) return { ok: false, error: `Medicine ${n}: keep the drug under ${DRUG_NAME_MAX} characters.` };
    if (!DOSES.includes(dose)) return { ok: false, error: `Medicine ${n} (${drugName}): choose the dose.` };
    if (!FREQUENCIES.includes(frequency)) return { ok: false, error: `Medicine ${n} (${drugName}): choose the frequency.` };
    if (!DURATIONS.includes(duration)) return { ok: false, error: `Medicine ${n} (${drugName}): choose the duration.` };
    if (notes && notes.length > NOTES_MAX) return { ok: false, error: `Medicine ${n} (${drugName}): keep the notes under ${NOTES_MAX} characters.` };
    medications.push({ drugName, dose, frequency, duration, notes });
  }

  return {
    ok: true,
    values: {
      ...text,
      dischargeType,
      followUpDate: followUpDay ? rawDate : null,
      followUpConsultantId,
      deathAt,
      deathImmediateCause,
      deathUnderlyingCause,
      medications,
    },
  };
}

/** What a summary must hold before it is signed (the table's CHECK and the doctor's minimum), or null when ready. */
export function signingGap(s: {
  finalDiagnosis: string | null;
  courseInHospital: string | null;
  conditionAtDischarge: string | null;
  dischargeType: string | null;
}): string | null {
  if (!s.dischargeType) return "Choose the discharge type, save the draft, then sign.";
  if (!s.finalDiagnosis?.trim()) return "Write the final diagnosis, save the draft, then sign.";
  if (!s.courseInHospital?.trim()) return "Write the course in hospital, save the draft, then sign.";
  if (s.dischargeType !== "death" && !s.conditionAtDischarge?.trim()) {
    return "Write the condition at discharge, save the draft, then sign.";
  }
  return null;
}

/** A frequency as the pad's list labels it ("1-0-1 · twice daily (BD)"), else as written. */
export function frequencyLabel(value: string): string {
  return FREQUENCY_OPTIONS.find((f) => f.value === value)?.label ?? value;
}

/** The death time field's value. */
export function deathAtValue(d: Date | null): string {
  return d ? datetimeLocalValue(d) : "";
}

/** "DS/2026/00012": a discharge summary's number, the stay's IP number style. */
export function summaryNo(admissionId: number, admittedAt: Date): string {
  return `DS/${admittedAt.getFullYear()}/${String(admissionId).padStart(5, "0")}`;
}

/* ── Messages shared by the actions and the screens ─────────────────────── */

export const SUMMARY_MESSAGES = {
  draftSaved: "Discharge summary draft saved. Nothing is discharged until it is signed and the discharge is completed.",
  signed: "Discharge summary signed. It can no longer be edited; add an addendum to correct it. The patient can now be discharged.",
  addendum: "Addendum signed and added beneath the discharge summary.",
  stale: "Someone saved this discharge summary since you opened it. Nothing you entered was saved; open it again to see their version.",
  locked: "This discharge summary is signed and can no longer be edited. Add an addendum to correct it.",
  stayEnded: "This stay has been discharged. Its summary can no longer be drafted or signed.",
  notSigned: "Not discharged. Sign the discharge summary first: discharge needs a signed summary.",
  noSummary: "This discharge summary could not be found. Nothing was recorded.",
} as const;
