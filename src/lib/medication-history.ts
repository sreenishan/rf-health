import {
  HISTORY_REASON_MAX,
  REPORT_SOURCES,
  isIsoDate,
  tidy,
  todayIst,
  type FieldErrors,
  type ReportSource,
  type Verification,
} from "@/lib/allergy-list";

/**
 * Medication history (consents plan, Phase 5, B2 section 6; owner decision
 * OD-16, 31 Oct 2026): the medicines a patient takes or took apart from this
 * hospital's prescriptions, one row each, who reported it and whether a doctor
 * verified it. Separate from `prescription`, which is unchanged. Pure: no
 * database, so the pure specs check the same rules the actions use.
 *
 *  - Discontinuing needs a reason (also a CHECK in 0017).
 *  - A material edit (name, dose, frequency or route) resets verification.
 *  - A second current row of the same medicine is a soft duplicate: the form
 *    asks for confirmation ("Add it again"), as a second prescription line does.
 */

export const ROUTES = ["oral", "iv", "im", "sc", "inhaled", "topical", "other"] as const;
export type MedicationRoute = (typeof ROUTES)[number];
export const ROUTE_LABEL: Record<MedicationRoute, string> = {
  oral: "Oral",
  iv: "Intravenous (IV)",
  im: "Intramuscular (IM)",
  sc: "Subcutaneous (SC)",
  inhaled: "Inhaled",
  topical: "Topical",
  other: "Other",
};

export const MEDICATION_STATUSES = ["current", "discontinued", "entered_in_error"] as const;
export type MedicationStatus = (typeof MEDICATION_STATUSES)[number];
export const MEDICATION_STATUS_LABEL: Record<MedicationStatus, string> = {
  current: "Current",
  discontinued: "Discontinued",
  entered_in_error: "Entered in error",
};

/** The unverified label of a medicine for each reporter. */
export const MEDICATION_UNVERIFIED_LABEL: Record<ReportSource, string> = {
  patient: "Patient-reported – not verified",
  guardian: "Guardian-reported – not verified",
  staff_observed: "Staff-recorded – not verified",
};

export function medicationVerificationLabel(row: {
  verification: Verification;
  source: ReportSource;
  verifiedByName?: string | null;
}): string {
  if (row.verification === "verified") return `Doctor-verified by ${row.verifiedByName || "a doctor"}`;
  if (row.verification === "refuted") return `Refuted by ${row.verifiedByName || "a doctor"}`;
  return MEDICATION_UNVERIFIED_LABEL[row.source];
}

export const MED_NAME_MAX = 120;
export const DOSE_MAX = 60;
export const FREQUENCY_MAX = 60;
export const PRESCRIBER_MAX = 120;

/** The soft de-duplication key: lower case, spacing collapsed. */
export function medicationKey(name: string): string {
  return name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

export type MedicationInput = {
  drugName: string;
  dose: string;
  frequency: string;
  route: string;
  startDate: string;
  endDate: string;
  prescriberText: string;
  source: string;
};

export type MedicationValue = {
  drugName: string;
  dose: string | null;
  frequency: string | null;
  route: MedicationRoute | null;
  startDate: string | null;
  endDate: string | null;
  prescriberText: string | null;
  source: ReportSource;
};

const s = (fd: Pick<FormData, "get">, k: string) => String(fd.get(k) ?? "").trim();

export function medicationInput(fd: Pick<FormData, "get">): MedicationInput {
  return {
    drugName: s(fd, "drugName"),
    dose: s(fd, "dose"),
    frequency: s(fd, "frequency"),
    route: s(fd, "route"),
    startDate: s(fd, "startDate"),
    endDate: s(fd, "endDate"),
    prescriberText: s(fd, "prescriberText"),
    source: s(fd, "source"),
  };
}

/**
 * The medication form: the name (required, 120 characters), dose (60),
 * frequency (60), the route from its list or blank, the start date (a real
 * date, not after today), the end date (a real date, not before the start),
 * the outside prescriber (120) and who reported it.
 */
export function validateMedication(
  input: MedicationInput,
  now: Date
): { ok: true; value: MedicationValue } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const drugName = tidy(input.drugName);
  if (!drugName) errors.drugName = "Write the name of the medicine.";
  else if (drugName.length > MED_NAME_MAX) errors.drugName = `Keep the name to ${MED_NAME_MAX} characters.`;
  if (input.dose.length > DOSE_MAX) errors.dose = `Keep the dose to ${DOSE_MAX} characters.`;
  if (input.frequency.length > FREQUENCY_MAX) errors.frequency = `Keep the frequency to ${FREQUENCY_MAX} characters.`;
  if (input.route && !(ROUTES as readonly string[]).includes(input.route)) errors.route = "Choose the route from the list, or leave it blank.";
  if (input.startDate) {
    if (!isIsoDate(input.startDate)) errors.startDate = "Give the start date as a real date, or leave it blank.";
    else if (input.startDate > todayIst(now)) errors.startDate = "The start date cannot be after today.";
  }
  if (input.endDate) {
    if (!isIsoDate(input.endDate)) errors.endDate = "Give the end date as a real date, or leave it blank.";
    else if (input.startDate && isIsoDate(input.startDate) && input.endDate < input.startDate) {
      errors.endDate = "The end date cannot be before the start date.";
    }
  }
  if (input.prescriberText.length > PRESCRIBER_MAX) errors.prescriberText = `Keep the prescriber to ${PRESCRIBER_MAX} characters.`;
  if (!(REPORT_SOURCES as readonly string[]).includes(input.source)) errors.source = "Choose who reported it.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      drugName,
      dose: tidy(input.dose) || null,
      frequency: tidy(input.frequency) || null,
      route: (input.route || null) as MedicationRoute | null,
      startDate: input.startDate || null,
      endDate: input.endDate || null,
      prescriberText: tidy(input.prescriberText) || null,
      source: input.source as ReportSource,
    },
  };
}

/** A material edit resets verification: the name, the dose, the frequency or the route changed. */
export function isMaterialMedicationChange(
  before: { drugName: string; dose: string | null; frequency: string | null; route: string | null },
  after: { drugName: string; dose: string | null; frequency: string | null; route: string | null }
): boolean {
  return (
    medicationKey(before.drugName) !== medicationKey(after.drugName) ||
    (before.dose ?? "") !== (after.dose ?? "") ||
    (before.frequency ?? "") !== (after.frequency ?? "") ||
    (before.route ?? "") !== (after.route ?? "")
  );
}

/** The current row of the same medicine, if any (the soft duplicate). */
export function sameCurrentMedication<T extends { id: number; drugName: string; status: MedicationStatus }>(
  name: string,
  rows: readonly T[],
  exceptId?: number
): T | undefined {
  const key = medicationKey(name);
  return rows.find((r) => r.id !== exceptId && r.status === "current" && medicationKey(r.drugName) === key);
}

/** Discontinuing: the reason (500), the end date (a real date, not before the start, not after today; blank is today). */
export function validateDiscontinue(
  input: { reason: string; endDate: string },
  row: { startDate: string | null },
  now: Date
): { ok: true; value: { reason: string; endDate: string } } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!input.reason) errors.reason = "Give the reason it was stopped.";
  else if (input.reason.length > HISTORY_REASON_MAX) errors.reason = `Keep the reason to ${HISTORY_REASON_MAX} characters.`;
  const today = todayIst(now);
  const endDate = input.endDate || today;
  if (!isIsoDate(endDate)) errors.endDate = "Give the date it was stopped as a real date, or leave it blank for today.";
  else if (endDate > today) errors.endDate = "The date it was stopped cannot be after today.";
  else if (row.startDate && endDate < row.startDate) errors.endDate = "The date it was stopped cannot be before it was started.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { reason: input.reason, endDate } };
}

/** The medicine as one line: "Metformin 500 mg, twice daily, oral". */
export function medicationLine(m: { drugName: string; dose: string | null; frequency: string | null; route: MedicationRoute | null }): string {
  const head = m.dose ? `${m.drugName} ${m.dose}` : m.drugName;
  return [head, m.frequency, m.route ? ROUTE_LABEL[m.route] : null].filter(Boolean).join(", ");
}

/** "MH-000123" */
export function medicationNo(id: number): string {
  return `MH-${String(id).padStart(6, "0")}`;
}


export const MEDICATION_MESSAGES = {
  added: "Medicine added to the medication history.",
  updated: "Medication history updated.",
  discontinued: "Medicine marked as discontinued.",
  verified: "Medicine verified.",
  enteredInError: "Medicine marked as entered in error. It no longer shows on the list.",
  duplicate: (name: string) =>
    `${name} is already on the current medication list. To record it again, tick "Add it again" and save once more.`,
  notFound: "That medicine was not found for this patient.",
  stale: "This medicine was changed by someone else since you opened it. Check it and try again.",
  locked: "This medicine was entered in error and can no longer be changed.",
  notCurrent: "Only a current medicine can be discontinued.",
  alreadyVerified: "This medicine is already verified.",
  unchanged: "Nothing was changed.",
} as const;
