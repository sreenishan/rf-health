import { hasRecordedAllergy, isNoKnownAllergy } from "@/lib/allergy";

/**
 * The structured allergy list (consents plan, Phase 5, B3 and B6; owner
 * decisions OD-8 and OD-9, 31 Oct 2026). One row per allergy, who reported it
 * (patient, guardian, staff, or the registration text a doctor converted) and
 * whether a doctor verified it. Pure: no database and no server-only imports,
 * so the client quick view, the server screens, the prints and the pure specs
 * all read a patient's allergies through the same rules.
 *
 * The rules that keep it safe:
 *  - An unverified allergy is never labelled as verified: its label always
 *    ends "not verified" and names who reported it.
 *  - Refuted and entered-in-error rows are never on the banner (a refuted row
 *    is still listed, struck through, on the patient's record).
 *  - The free-text registration box (patient.allergies) is kept as it is
 *    (OD-8) and shown labelled "Recorded at registration – not verified",
 *    unless a doctor converted exactly that text into a row that is itself on
 *    the banner AND whose substance is still that whole text. Text changed
 *    after a conversion shows again, and so does text converted (or later
 *    edited) to a different substance: "Sulpha, latex" converted as "Sulpha"
 *    keeps the text on the banner, so "latex" is never hidden.
 *  - Any allergy on the banner makes it red, whatever the registration text
 *    says; "Nil known" only when the text says none and no row is on it.
 */

export const ALLERGY_TYPES = ["drug", "food", "environmental", "other"] as const;
export type AllergyType = (typeof ALLERGY_TYPES)[number];
export const ALLERGY_TYPE_LABEL: Record<AllergyType, string> = {
  drug: "Drug",
  food: "Food",
  environmental: "Environmental",
  other: "Other",
};

export const SEVERITIES = ["mild", "moderate", "severe", "life_threatening", "unknown"] as const;
export type Severity = (typeof SEVERITIES)[number];
export const SEVERITY_LABEL: Record<Severity, string> = {
  mild: "Mild",
  moderate: "Moderate",
  severe: "Severe",
  life_threatening: "Life-threatening",
  unknown: "Not known",
};

export const ALLERGY_STATUSES = ["active", "inactive", "entered_in_error"] as const;
export type AllergyStatus = (typeof ALLERGY_STATUSES)[number];
export const ALLERGY_STATUS_LABEL: Record<AllergyStatus, string> = {
  active: "Active",
  inactive: "No longer active",
  entered_in_error: "Entered in error",
};

/** Who reported an allergy or a medicine, as staff choose it on the form. */
export const REPORT_SOURCES = ["patient", "guardian", "staff_observed"] as const;
export type ReportSource = (typeof REPORT_SOURCES)[number];
export type AllergySource = ReportSource | "legacy_registration";
export const SOURCE_LABEL: Record<AllergySource, string> = {
  patient: "Patient",
  guardian: "Guardian or relative",
  staff_observed: "Observed by staff",
  legacy_registration: "Registration text",
};

export const VERIFICATION_STATES = ["unverified", "verified", "refuted"] as const;
export type Verification = (typeof VERIFICATION_STATES)[number];

/** The label of the registration text (OD-8): never verified, whatever it says. */
export const LEGACY_LABEL = "Recorded at registration – not verified";

/** The unverified label for each reporter: always ends "not verified". */
export const UNVERIFIED_LABEL: Record<AllergySource, string> = {
  patient: "Patient-reported – not verified",
  guardian: "Guardian-reported – not verified",
  staff_observed: "Staff-observed – not verified",
  legacy_registration: LEGACY_LABEL,
};

export const SUBSTANCE_MAX = 120;
export const REACTION_MAX = 200;
export const NOTES_MAX = 500;
export const REPORTER_MAX = 120;
export const HISTORY_REASON_MAX = 500;

/**
 * The de-duplication key (B2): lower case, every run of spacing one space,
 * trimmed. "  Penicillin  G " and "penicillin g" are the same allergy.
 */
export function substanceKey(substance: string): string {
  return substance.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** A substance as written, spacing tidied: what is saved and shown. */
export function tidy(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** The verification line of a row: "Verified by Dr X", "Refuted by Dr X", or who reported it, "not verified". */
export function verificationLabel(row: {
  verification: Verification;
  source: AllergySource;
  verifiedByName?: string | null;
}): string {
  if (row.verification === "verified") return `Verified by ${row.verifiedByName || "a doctor"}`;
  if (row.verification === "refuted") return `Refuted by ${row.verifiedByName || "a doctor"}`;
  return UNVERIFIED_LABEL[row.source];
}

export type VerificationTone = "ok" | "warn" | "neutral";
export function verificationTone(v: Verification): VerificationTone {
  return v === "verified" ? "ok" : v === "refuted" ? "neutral" : "warn";
}

/** A row as the banner, the record, the prints and the summary API read it. */
export type AllergyRowLike = {
  id: number;
  allergyType: AllergyType;
  substance: string;
  reaction: string | null;
  severity: Severity;
  status: AllergyStatus;
  source: AllergySource;
  verification: Verification;
  verifiedByName?: string | null;
  legacyTextSnapshot?: string | null;
};

/** On the banner (and the prescribing match): active and not refuted. Entered in error and inactive rows never. */
export function onBanner(row: { status: AllergyStatus; verification: Verification }): boolean {
  return row.status === "active" && row.verification !== "refuted";
}

/**
 * Does this row stand in for the registration text? Only a conversion of
 * exactly this text whose substance is still the whole text (same key): a
 * conversion to part of it, or a later edit of the substance, does not.
 */
export function coversRegistrationText(
  row: { source: AllergySource; substance: string; legacyTextSnapshot?: string | null },
  legacyText: string | null | undefined
): boolean {
  const text = (legacyText ?? "").trim();
  const snap = (row.legacyTextSnapshot ?? "").trim();
  return row.source === "legacy_registration" && text !== "" && snap === text && substanceKey(row.substance) === substanceKey(snap);
}

/** One allergy on the banner, ready to show. */
export type BannerAllergy = {
  id: number;
  substance: string;
  /** "rash, severe": the reaction and the severity when known. */
  detail: string;
  severity: Severity;
  verification: Verification;
  /** "Verified by Dr X" or "Patient-reported – not verified". */
  label: string;
};

/** The registration text, when it still shows. */
export type LegacyAllergy = { text: string; label: string };

/**
 * A patient's allergy status for every screen: the same three states as the
 * registration text alone (UI-01), plus the rows and the labelled text.
 */
export type AllergySummary = {
  state: "recorded" | "none-known" | "not-recorded";
  items: BannerAllergy[];
  legacy: LegacyAllergy | null;
};

/** "rash, severe" / "rash" / "severe" / "". */
export function allergyDetail(row: { reaction: string | null; severity: Severity }): string {
  return [row.reaction?.trim() || "", row.severity !== "unknown" ? SEVERITY_LABEL[row.severity].toLowerCase() : ""]
    .filter(Boolean)
    .join(", ");
}

/**
 * The registration text as a read-only pseudo-row (B3), or null when it names
 * no allergy (blank or a none-phrase). Always unverified.
 */
export function legacyAllergyRow(text: string | null | undefined): LegacyAllergy | null {
  const t = (text ?? "").trim();
  return hasRecordedAllergy(t) ? { text: t, label: LEGACY_LABEL } : null;
}

/**
 * Merge the rows and the registration text (B6). Rows on the banner (active,
 * not refuted) are listed most severe first; the registration text shows
 * unless a row on the banner converted exactly this text and its substance
 * is still the whole of it (the same key).
 */
export function allergySummary(rows: readonly AllergyRowLike[], legacyText: string | null | undefined): AllergySummary {
  const live = rows.filter(onBanner);
  const text = (legacyText ?? "").trim();
  const converted = live.some((r) => coversRegistrationText(r, text));
  const legacy = converted ? null : legacyAllergyRow(text);
  const order = (s: Severity) => (s === "unknown" ? SEVERITIES.length : SEVERITIES.length - SEVERITIES.indexOf(s));
  const items = [...live]
    .sort((a, b) => order(a.severity) - order(b.severity) || a.substance.localeCompare(b.substance))
    .map((r) => ({
      id: r.id,
      substance: r.substance,
      detail: allergyDetail(r),
      severity: r.severity,
      verification: r.verification,
      label: verificationLabel(r),
    }));
  const state = items.length > 0 || legacy ? "recorded" : isNoKnownAllergy(text) ? "none-known" : "not-recorded";
  return { state, items, legacy };
}

/** "Penicillin (rash, severe) – Verified by Dr X": one allergy as one line of text (print, plain lists). */
export function bannerLine(a: BannerAllergy): string {
  return `${a.substance}${a.detail ? ` (${a.detail})` : ""} – ${a.label}`;
}

/* ── Validation ─────────────────────────────────────────────────────────── */

export type FieldErrors = Record<string, string>;

export type AllergyInput = {
  allergyType: string;
  substance: string;
  reaction: string;
  severity: string;
  onsetDate: string;
  source: string;
  reportedByName: string;
  notes: string;
};

export type AllergyValue = {
  allergyType: AllergyType;
  substance: string;
  substanceKey: string;
  reaction: string | null;
  severity: Severity;
  onsetDate: string | null;
  source: AllergySource;
  reportedByName: string | null;
  notes: string | null;
};

const s = (fd: Pick<FormData, "get">, k: string) => String(fd.get(k) ?? "").trim();

export function allergyInput(fd: Pick<FormData, "get">): AllergyInput {
  return {
    allergyType: s(fd, "allergyType"),
    substance: s(fd, "substance"),
    reaction: s(fd, "reaction"),
    severity: s(fd, "severity"),
    onsetDate: s(fd, "onsetDate"),
    source: s(fd, "source"),
    reportedByName: s(fd, "reportedByName"),
    notes: s(fd, "notes"),
  };
}

/** YYYY-MM-DD of `now` in India (the hospital's day). */
export function todayIst(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

/** A real calendar date written YYYY-MM-DD. */
export function isIsoDate(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

/**
 * The allergy form: a type and a severity from their lists, the substance
 * (required, 120 characters), the reaction (200), the date it started (a real
 * date, not after today), who reported it, the reporter's name when a
 * guardian reported it, notes (500).
 */
export function validateAllergy(
  input: AllergyInput,
  now: Date,
  opts: { allowLegacy?: boolean } = {}
): { ok: true; value: AllergyValue } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const substance = tidy(input.substance);
  if (!(ALLERGY_TYPES as readonly string[]).includes(input.allergyType)) errors.allergyType = "Choose the type of allergy.";
  if (!substance) errors.substance = "Write what the patient is allergic to.";
  else if (substance.length > SUBSTANCE_MAX) errors.substance = `Keep the substance to ${SUBSTANCE_MAX} characters.`;
  if (input.reaction.length > REACTION_MAX) errors.reaction = `Keep the reaction to ${REACTION_MAX} characters.`;
  if (!(SEVERITIES as readonly string[]).includes(input.severity)) errors.severity = "Choose the severity, or Not known.";
  if (input.onsetDate) {
    if (!isIsoDate(input.onsetDate)) errors.onsetDate = "Give the date it started as a real date, or leave it blank.";
    else if (input.onsetDate > todayIst(now)) errors.onsetDate = "The date it started cannot be after today.";
  }
  const sources: readonly string[] = opts.allowLegacy ? [...REPORT_SOURCES, "legacy_registration"] : REPORT_SOURCES;
  if (!sources.includes(input.source)) errors.source = "Choose who reported it.";
  if (input.source === "guardian" && !input.reportedByName) errors.reportedByName = "Name the guardian or relative who reported it.";
  if (input.reportedByName.length > REPORTER_MAX) errors.reportedByName = `Keep the name to ${REPORTER_MAX} characters.`;
  if (input.notes.length > NOTES_MAX) errors.notes = `Keep the notes to ${NOTES_MAX} characters.`;
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      allergyType: input.allergyType as AllergyType,
      substance,
      substanceKey: substanceKey(substance),
      reaction: tidy(input.reaction) || null,
      severity: input.severity as Severity,
      onsetDate: input.onsetDate || null,
      source: input.source as AllergySource,
      reportedByName: input.reportedByName || null,
      notes: input.notes || null,
    },
  };
}

/**
 * A material edit (B2): the substance, the type, the severity or the reaction
 * changed. On a verified or refuted row it resets verification, so a changed
 * allergy never keeps "Verified by Dr X".
 */
export function isMaterialAllergyChange(
  before: { substance: string; allergyType: string; severity: string; reaction: string | null },
  after: { substance: string; allergyType: string; severity: string; reaction: string | null }
): boolean {
  return (
    substanceKey(before.substance) !== substanceKey(after.substance) ||
    before.allergyType !== after.allergyType ||
    before.severity !== after.severity ||
    (before.reaction ?? "").trim() !== (after.reaction ?? "").trim()
  );
}

/**
 * The verification after an edit: unchanged for a non-material edit; reset to
 * unverified for a material one, unless a doctor ticks "verified now".
 */
export function verificationAfterEdit(
  current: Verification,
  material: boolean,
  doctorVerifiesNow: boolean
): Verification {
  if (doctorVerifiesNow) return "verified";
  return material ? "unverified" : current;
}

/** May a row be edited, verified, refuted or marked entered in error? Never once entered in error. */
export function isAllergyEditable(row: { status: AllergyStatus }): boolean {
  return row.status !== "entered_in_error";
}

/** May a doctor verify it now (not already verified, not entered in error)? */
export function canVerifyAllergy(row: { status: AllergyStatus; verification: Verification }): boolean {
  return isAllergyEditable(row) && row.verification !== "verified";
}

/** May a doctor refute it now? */
export function canRefuteAllergy(row: { status: AllergyStatus; verification: Verification }): boolean {
  return isAllergyEditable(row) && row.verification !== "refuted";
}

export function validateHistoryReason(reason: string, what = "the reason"): string | null {
  if (!reason) return `Give ${what}.`;
  if (reason.length > HISTORY_REASON_MAX) return `Keep ${what} to ${HISTORY_REASON_MAX} characters.`;
  return null;
}

export function firstFieldError(errors: FieldErrors): string {
  return Object.values(errors)[0] ?? "Check the form.";
}

/** "AL-000123" */
export function allergyNo(id: number): string {
  return `AL-${String(id).padStart(6, "0")}`;
}

export const ALLERGY_MESSAGES = {
  added: "Allergy added to the list.",
  updated: "Allergy updated.",
  verified: "Allergy verified.",
  refuted: "Allergy marked as refuted. It no longer shows on the allergy banner.",
  enteredInError: "Allergy marked as entered in error. It no longer shows on the banner or the list.",
  /** A second active row of the same substance (also the partial unique index). */
  duplicate: (substance: string) => `${substance} is already on the allergy list. Open it and update it instead.`,
  duplicateUnknown: "That allergy is already on the list. Open it and update it instead.",
  notFound: "That allergy was not found for this patient.",
  stale: "This allergy was changed by someone else since you opened it. Check it and try again.",
  enteredInErrorLocked: "This allergy was entered in error and can no longer be changed.",
  legacyChanged: "The allergy text recorded at registration has changed since you opened it. Check it and convert it again.",
  legacyDoctorOnly: "Only a doctor converts the registration text into the allergy list.",
  verifyDoctorOnly: "Only a doctor verifies an allergy.",
  /** OD-9 (owner decision parked, safe default): taking an active allergy off the banner as no longer active is a doctor's call. */
  inactiveDoctorOnly: "Only a doctor marks an allergy as no longer active.",
  unchanged: "Nothing was changed.",
} as const;
