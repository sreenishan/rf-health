import type { Tone } from "@/components/ui/badge";
import { datetimeLocalValue, parseDatetimeLocal } from "@/lib/surgery";

/**
 * Consents (Phase 2: General Consent; Phase 3: Procedure Consent, at the end).
 * Pure rules with no server imports, so the pages, the actions and a spec
 * without a browser read one definition.
 *
 * Owner decisions of 31 Oct 2026 ("approve all recommendations"):
 *  - OD-3  Wet-ink signature on the printed form. The staff login records who
 *          signed, the witness and the time, and attests "signed in my
 *          presence"; the MRD reference of the paper original is kept. No
 *          drawn or scanned signature images.
 *  - OD-7  A general consent is valid for 12 months from its signature, or
 *          until it is revoked; a procedure consent for 30 days from its
 *          signature until its surgery is done, then it shows as used, never
 *          expired. "Expired" is never stored: it is derived here
 *          from valid_until at read time.
 *  - OD-19 The wording is a DRAFT placeholder awaiting the hospital's approval,
 *          marked as such wherever it is shown or printed, with a version id.
 *          A new wording gets a new version id; a row keeps the text it was
 *          created with.
 *  - OD-20 A guardian signs when the age recorded at registration is under 18
 *          or the patient cannot consent (unconscious, lacks capacity).
 *  - OD-21 Revocation is recorded and shown only. It applies from that moment;
 *          care already given stands, and no record is deleted or hidden.
 */

/* ── Wording ─────────────────────────────────────────────────────────────── */

/** The mark every draft wording carries on screen and on paper (OD-19). */
export const DRAFT_MARK = "DRAFT – awaiting approval";

/** The three things a general consent covers; every one is ticked for an accepted consent. */
export const GENERAL_SCOPE = [
  {
    key: "consultation_examination",
    label: "Consultation and examination",
    text: "Consultation, history taking and physical examination by the doctors, nurses and staff of the hospital.",
  },
  {
    key: "routine_treatment",
    label: "Routine treatment",
    text: "Routine investigations, nursing care and treatment that do not need a separate consent. Any surgery or procedure needs its own procedure consent; this consent never covers one.",
  },
  {
    key: "information_storage",
    label: "Storage of information",
    text: "Keeping my health information in the hospital's records, and sharing it with the staff caring for me, as the law requires.",
  },
] as const;

export type GeneralScopeKey = (typeof GENERAL_SCOPE)[number]["key"];
export type GeneralScope = Record<GeneralScopeKey, boolean>;

/** Nothing ticked yet: a pending consent's scope. */
export const NO_SCOPE: GeneralScope = { consultation_examination: false, routine_treatment: false, information_storage: false };
/** Every item ticked: an accepted consent's scope (the database CHECK asks the same). */
export const FULL_SCOPE: GeneralScope = { consultation_examination: true, routine_treatment: true, information_storage: true };

/**
 * The General Consent wording (OD-19: a draft placeholder until the hospital's
 * legal or medical team approves the text). Stored verbatim on each row.
 */
export const GENERAL_CONSENT = {
  version: "general-v1-draft",
  title: "General Consent",
  text: [
    `${DRAFT_MARK} (version general-v1-draft). This wording is a placeholder and has not been approved by the hospital.`,
    "I agree to receive care at this hospital, covering:",
    ...GENERAL_SCOPE.map((s, i) => `${i + 1}. ${s.label}: ${s.text}`),
    "I have been told that I may revoke this consent at any time. Revoking it applies from that moment; it does not undo care already given, and my records are kept as the law requires.",
  ].join("\n"),
} as const;

/** Is this wording a draft still awaiting approval (OD-19)? */
export function isDraftWording(text: string): boolean {
  return text.includes(DRAFT_MARK);
}

/* ── Status ──────────────────────────────────────────────────────────────── */

export const CONSENT_STATUSES = ["pending", "accepted", "declined", "revoked", "superseded"] as const;
export type ConsentStatus = (typeof CONSENT_STATUSES)[number];
/** What a consent is now: its stored status, or "expired" for an accepted one past valid_until. */
export type EffectiveStatus = ConsentStatus | "expired";

/** The statuses a patient may hold only one of at a time (the partial unique index in 0017). */
export const LIVE_STATUSES: readonly ConsentStatus[] = ["pending", "accepted"];

export const STATUS_LABEL: Record<EffectiveStatus, string> = {
  pending: "Pending",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  superseded: "Superseded",
  expired: "Expired",
};

export const STATUS_TONE: Record<EffectiveStatus, Tone> = {
  pending: "warn",
  accepted: "ok",
  declined: "critical",
  revoked: "critical",
  superseded: "neutral",
  expired: "warn",
};

/** The watermark across a printed form that is not a valid, accepted consent; null when it is. */
export const PRINT_WATERMARK: Record<EffectiveStatus, string | null> = {
  pending: "PENDING – not valid until recorded",
  accepted: null,
  declined: "DECLINED – not valid",
  revoked: "REVOKED – not valid",
  superseded: "SUPERSEDED – not valid",
  expired: "EXPIRED – not valid",
};

/** OD-7: a general consent is valid for this many months from its signature. */
export const GENERAL_VALIDITY_MONTHS = 12;

/** The moment a consent signed at `signedAt` stops being valid (OD-7). */
export function generalValidUntil(signedAt: Date): Date {
  const d = new Date(signedAt.getTime());
  const day = d.getDate();
  d.setMonth(d.getMonth() + GENERAL_VALIDITY_MONTHS);
  // 29 Feb + 12 months rolls into March; keep the last day of February instead.
  if (d.getDate() !== day) d.setDate(0);
  return d;
}

/**
 * What a consent is now. "Expired" is derived, never stored (OD-7): an
 * accepted consent whose valid_until has passed. The dashboard's SQL uses the
 * same rule (status = 'accepted' AND valid_until <= now()).
 */
export function effectiveStatus(row: { status: ConsentStatus; validUntil: Date | null }, now: Date = new Date()): EffectiveStatus {
  if (row.status === "accepted" && row.validUntil && row.validUntil.getTime() <= now.getTime()) return "expired";
  return row.status;
}

/** Stored moves a general consent may make; each is one consent_event row. */
const TRANSITIONS: Record<ConsentStatus, readonly ConsentStatus[]> = {
  pending: ["accepted", "declined", "superseded"],
  accepted: ["revoked", "superseded"],
  declined: [],
  revoked: [],
  superseded: [],
};

export function canTransition(from: ConsentStatus, to: ConsentStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** May a decision (accept or decline) be recorded on it? Pending on the current wording only. */
export function canRecordDecision(row: { status: ConsentStatus; consentVersion: string }): boolean {
  return row.status === "pending" && row.consentVersion === GENERAL_CONSENT.version;
}

/** May it be revoked? Accepted and still valid (an expired one is renewed instead). */
export function canRevoke(row: { status: ConsentStatus; validUntil: Date | null }, now: Date = new Date()): boolean {
  return effectiveStatus(row, now) === "accepted";
}

/**
 * May a new consent replace it (re-consent)? Declined, revoked or expired; or
 * pending on a wording that has since been replaced. The old row is set to
 * superseded when it is still live (expired, or pending on an old wording),
 * and kept as it is when declined or revoked; the new row names it in
 * supersedes_id either way.
 */
export function canReconsent(row: { status: ConsentStatus; validUntil: Date | null; consentVersion: string }, now: Date = new Date()): boolean {
  const s = effectiveStatus(row, now);
  return s === "declined" || s === "revoked" || s === "expired" || (s === "pending" && row.consentVersion !== GENERAL_CONSENT.version);
}

/** Does re-consent set the old row to superseded (it still holds the one-live-row index)? */
export function supersedesOnReconsent(row: { status: ConsentStatus }): boolean {
  return (LIVE_STATUSES as readonly string[]).includes(row.status);
}

/* ── Who signs (OD-20) ───────────────────────────────────────────────────── */

/** Under this age, as recorded at registration, a guardian signs (OD-20). */
export const GUARDIAN_AGE = 18;

export const SIGNER_TYPES = ["patient", "guardian"] as const;
export type SignerType = (typeof SIGNER_TYPES)[number];
export const SIGNER_LABEL: Record<SignerType, string> = { patient: "Patient", guardian: "Guardian" };

export const GUARDIAN_REASONS = ["minor", "unconscious", "lacks_capacity"] as const;
export type GuardianReason = (typeof GUARDIAN_REASONS)[number];
export const GUARDIAN_REASON_LABEL: Record<GuardianReason, string> = {
  minor: `Minor (under ${GUARDIAN_AGE})`,
  unconscious: "Unconscious",
  lacks_capacity: "Lacks capacity to decide",
};

/** Must a guardian sign for this patient? Recorded age under 18, or marked as unable to consent. */
export function guardianRequired(age: number, cannotConsent: boolean): boolean {
  return age < GUARDIAN_AGE || cannotConsent;
}

/* ── Validation ──────────────────────────────────────────────────────────── */

export const NAME_MAX = 120;
export const REASON_MAX = 500;
export const PAPER_REF_MAX = 60;
/** A signature may be recorded up to this long before the consent row was created (forms printed the day before). */
export const SIGNED_BEFORE_CREATED_MS = 24 * 3_600_000;
/** Clock drift allowed between the form's "now" and the server's. */
export const SIGNED_FUTURE_SLACK_MS = 5 * 60_000;

export type FieldErrors = Record<string, string>;

/** Case-insensitive, whitespace-collapsed: how a witness is compared with the signer. */
export function sameName(a: string, b: string): boolean {
  const k = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return k(a) !== "" && k(a) === k(b);
}

/** What the decision form posts, as plain strings ("on" for a ticked box, "" for none). */
export type DecisionInput = {
  decision: string;
  version: string;
  signerType: string;
  signerName: string;
  guardianRelationship: string;
  guardianReason: string;
  cannotConsent: string;
  ageConfirmed: string;
  witnessName: string;
  signedAt: string;
  paperFormRef: string;
  attested: string;
  declineReason: string;
  scope: Record<string, string>;
};

export type AcceptedDecision = {
  decision: "accept";
  signerType: SignerType;
  signerName: string;
  guardianRelationship: string | null;
  guardianReason: GuardianReason | null;
  /** The patient's recorded age today and whether they were marked unable to consent: kept with the signature (OD-20). */
  patientAgeAtSigning: number;
  lacksCapacity: boolean;
  witnessName: string;
  signedAt: Date;
  paperFormRef: string | null;
  validUntil: Date;
};
export type DeclinedDecision = { decision: "decline"; declineReason: string };
export type Decision = AcceptedDecision | DeclinedDecision;

/** Read a decision form from its post. */
export function decisionInput(fd: Pick<FormData, "get">): DecisionInput {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  return {
    decision: s("decision"),
    version: s("version"),
    signerType: s("signerType"),
    signerName: s("signerName"),
    guardianRelationship: s("guardianRelationship"),
    guardianReason: s("guardianReason"),
    cannotConsent: s("cannotConsent"),
    ageConfirmed: s("ageConfirmed"),
    witnessName: s("witnessName"),
    signedAt: s("signedAt"),
    paperFormRef: s("paperFormRef"),
    attested: s("attested"),
    declineReason: s("declineReason"),
    scope: Object.fromEntries(GENERAL_SCOPE.map((x) => [x.key, s(`scope_${x.key}`)])),
  };
}

/**
 * Check a decision against the consent and the patient. Field errors, keyed by
 * field, in the order the form shows them; or the decision ready to write.
 */
export function validateDecision(
  input: DecisionInput,
  ctx: { consentVersion: string; patientAge: number; createdAt: Date; now: Date }
): { ok: true; value: Decision } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (input.version !== ctx.consentVersion || ctx.consentVersion !== GENERAL_CONSENT.version) {
    errors.version = "The consent wording has changed since this form was opened. Reload the page and record the decision on the current wording.";
    return { ok: false, errors };
  }
  if (input.decision === "decline") {
    if (!input.declineReason) errors.declineReason = "Give the reason the consent was declined.";
    else if (input.declineReason.length > REASON_MAX) errors.declineReason = `Keep the reason under ${REASON_MAX} characters.`;
    return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { decision: "decline", declineReason: input.declineReason } };
  }
  if (input.decision !== "accept") {
    errors.decision = "Choose whether the consent was accepted or declined.";
    return { ok: false, errors };
  }

  if (GENERAL_SCOPE.some((x) => input.scope[x.key] !== "on")) {
    errors.scope = "Tick every item the consent covers. A consent that leaves one out is recorded as declined, with the reason.";
  }
  const signed = checkSigning(input, ctx, errors);
  if (Object.keys(errors).length || !signed) return { ok: false, errors };
  return { ok: true, value: { decision: "accept", ...signed, validUntil: generalValidUntil(signed.signedAt) } };
}

/** Who signed, the witness, when, and the attestation, as both consents record them. */
export type Signing = Omit<AcceptedDecision, "decision" | "validUntil">;

/**
 * The signature part of an acceptance, shared by the general and the procedure
 * consent (OD-3, OD-20): who signed (a guardian under 18 or for a patient who
 * cannot consent, with relationship and reason), the age confirmed today, a
 * witness who is not the signer, when the paper form was signed, its
 * reference, and the staff attestation. Errors are added to `errors` in the
 * order the form shows the fields; the signing, when every field is good.
 */
function checkSigning(input: DecisionInput, ctx: { patientAge: number; createdAt: Date; now: Date }, errors: FieldErrors): Signing | null {
  const signerType = (SIGNER_TYPES as readonly string[]).includes(input.signerType) ? (input.signerType as SignerType) : null;
  if (!signerType) errors.signerType = "Choose who signed: the patient or a guardian.";
  if (!input.signerName) errors.signerName = "Enter the name of the person who signed.";
  else if (input.signerName.length > NAME_MAX) errors.signerName = `Keep the name under ${NAME_MAX} characters.`;

  const cannotConsent = input.cannotConsent === "on";
  const needsGuardian = guardianRequired(ctx.patientAge, cannotConsent);
  if (signerType === "patient" && needsGuardian) {
    errors.signerType =
      ctx.patientAge < GUARDIAN_AGE
        ? `The patient's recorded age is ${ctx.patientAge}. Under ${GUARDIAN_AGE}, a guardian signs.`
        : "The patient is marked as unable to consent. A guardian signs.";
  }
  let guardianReason: GuardianReason | null = null;
  if (signerType === "guardian") {
    if (!input.guardianRelationship) errors.guardianRelationship = "Enter the guardian's relationship to the patient.";
    else if (input.guardianRelationship.length > NAME_MAX) errors.guardianRelationship = `Keep the relationship under ${NAME_MAX} characters.`;
    guardianReason = (GUARDIAN_REASONS as readonly string[]).includes(input.guardianReason) ? (input.guardianReason as GuardianReason) : null;
    if (!guardianReason) errors.guardianReason = "Choose why a guardian signed.";
    else if (guardianReason === "minor" && ctx.patientAge >= GUARDIAN_AGE) {
      errors.guardianReason = `The patient's recorded age is ${ctx.patientAge}, not a minor. Choose the reason a guardian signed.`;
    } else if (guardianReason !== "minor" && !needsGuardian) {
      errors.guardianReason = "Tick that the patient cannot consent for themselves when a guardian signs for an adult.";
    }
  }
  if (input.ageConfirmed !== "on") errors.ageConfirmed = "Confirm the patient's age with the patient or guardian today.";

  if (!input.witnessName) errors.witnessName = "Enter the name of the witness.";
  else if (input.witnessName.length > NAME_MAX) errors.witnessName = `Keep the witness's name under ${NAME_MAX} characters.`;
  else if (input.signerName && sameName(input.witnessName, input.signerName)) {
    errors.witnessName = "The witness must be someone other than the person who signed.";
  }

  const signedAt = parseDatetimeLocal(input.signedAt);
  if (!signedAt) errors.signedAt = "Enter when the form was signed, as a date and time.";
  else if (signedAt.getTime() > ctx.now.getTime() + SIGNED_FUTURE_SLACK_MS) errors.signedAt = "The signing time cannot be in the future.";
  else if (signedAt.getTime() < ctx.createdAt.getTime() - SIGNED_BEFORE_CREATED_MS) {
    errors.signedAt = "The signing time is more than a day before this consent was created. Check the date on the paper form.";
  }
  if (input.paperFormRef.length > PAPER_REF_MAX) errors.paperFormRef = `Keep the paper form reference under ${PAPER_REF_MAX} characters.`;
  if (input.attested !== "on") errors.attested = "Confirm that the form was signed in your presence.";

  if (Object.keys(errors).length || !signerType || !signedAt) return null;
  return {
    signerType,
    signerName: input.signerName,
    guardianRelationship: signerType === "guardian" ? input.guardianRelationship : null,
    guardianReason: signerType === "guardian" ? guardianReason : null,
    patientAgeAtSigning: ctx.patientAge,
    lacksCapacity: cannotConsent,
    witnessName: input.witnessName,
    signedAt,
    paperFormRef: input.paperFormRef || null,
  };
}

/** Revocation: the reason and who asked for it, both required (OD-21: recorded and shown only). */
export function validateRevocation(input: { reason: string; signerName: string }): { ok: true } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!input.reason) errors.reason = "Give the reason the consent is revoked.";
  else if (input.reason.length > REASON_MAX) errors.reason = `Keep the reason under ${REASON_MAX} characters.`;
  if (!input.signerName) errors.signerName = "Enter the name of the person revoking the consent.";
  else if (input.signerName.length > NAME_MAX) errors.signerName = `Keep the name under ${NAME_MAX} characters.`;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true };
}

/** The first error, as the refusal's flash says it. */
export function firstError(errors: FieldErrors): string {
  return Object.values(errors)[0] ?? "Check the form and try again.";
}

/** Now, as the signing-time field's default and maximum. */
export function signingTimeValue(d: Date): string {
  return datetimeLocalValue(d);
}

/** "GC-000123": a general consent's number on screen and on paper. */
export function generalConsentNo(id: number): string {
  return `GC-${String(id).padStart(6, "0")}`;
}

/* ── Messages shared by the actions and their tests ──────────────────────── */

export const CONSENT_MESSAGES = {
  created: "Pending general consent created. Print the form for signing, then record the decision here.",
  alreadyOnFile: "A general consent is already on file for this patient. Nothing new was created.",
  expiredOnFile: "The general consent on file has expired. Open it and use Start New Consent.",
  accepted: "General consent recorded as accepted.",
  declined: "General consent recorded as declined.",
  revoked: "General consent revoked. It no longer applies from now; care already given and the records are unchanged.",
  reconsented: "New pending general consent created in place of the earlier one. Print the form for signing.",
  stale: "This consent was changed by someone else since this page was opened. Nothing was recorded; check its status below.",
  notFound: "This consent could not be found for this patient. Nothing was recorded.",
  notReconsentable: "A new consent can replace this one only once it is declined, revoked or expired.",
} as const;

/* ── Procedure consent (Phase 3) ─────────────────────────────────────────── */
/*
 * Owner decisions of 31 Oct 2026:
 *  - OD-10 Informational only: the surgery's record shows the consent's state;
 *          nothing blocks scheduling or completing the surgery.
 *  - OD-11 A procedure consent is for one surgery case. It is a table of its
 *          own, so a general consent can never stand in for it.
 *  - B5    A doctor writes it (purpose, benefits, risks, alternatives, the
 *          patient's questions) and signs it; a doctor or a nurse records the
 *          patient's (or guardian's) signature and the witness once the doctor
 *          has signed; only a doctor revokes it.
 * The clinical text is never edited: a correction is a new consent. When the
 * surgery's procedure name no longer matches the one the consent was written
 * for, the consent does not cover it: "new consent needed".
 */

/** The patient's acknowledgement printed under the doctor's explanation (OD-19: a draft). */
export const PROCEDURE_CONSENT_ACK = {
  version: "procedure-v1-draft",
  title: "Procedure Consent",
  text: [
    `${DRAFT_MARK} (version procedure-v1-draft). This wording is a placeholder and has not been approved by the hospital.`,
    "The doctor named on this form has explained to me, in a language I understand, the procedure written above: why it is advised, the benefits expected, its risks, and the alternatives, including not having it.",
    "I have been able to ask questions, and they have been answered.",
    "I agree to this procedure only. This consent does not cover any other procedure, and a general consent does not cover this one.",
    "I may withdraw this consent at any time before the procedure begins.",
  ].join("\n"),
} as const;

/** OD-7: a procedure consent is valid for this many days from its signature, until its surgery is done. */
export const PROCEDURE_VALIDITY_DAYS = 30;

export function procedureValidUntil(signedAt: Date): Date {
  return new Date(signedAt.getTime() + PROCEDURE_VALIDITY_DAYS * 86_400_000);
}

/** The longest a clinical text field may be (purpose, benefits, risks, alternatives, questions, answers). */
export const CLINICAL_TEXT_MAX = 2000;

/** The four things the doctor must write, in the order the form and the paper show them. */
export const PROCEDURE_TEXT_FIELDS = [
  { key: "purpose", label: "Purpose", hint: "Why the procedure is advised, in words the patient understands." },
  { key: "benefits", label: "Expected benefits", hint: "What the patient can expect it to achieve." },
  { key: "risks", label: "Risks", hint: "Common and serious risks, including those of anaesthesia." },
  { key: "alternatives", label: "Alternatives", hint: "Other treatments, and what happens without the procedure." },
] as const;
export type ProcedureTextKey = (typeof PROCEDURE_TEXT_FIELDS)[number]["key"];

/**
 * What a procedure consent shows: its stored or derived status, and three more
 * once it was accepted: "used" when its surgery is completed (never "Expired"
 * after that); "used_changed" when the surgery was completed after its
 * procedure was changed, so the consent never covered what was performed; and
 * "surgery_cancelled" when its surgery was cancelled (it then covers nothing).
 */
export type ProcedureShown = EffectiveStatus | "used" | "used_changed" | "surgery_cancelled";

export const PROCEDURE_STATUS_LABEL: Record<ProcedureShown, string> = {
  ...STATUS_LABEL,
  used: "Accepted – used",
  used_changed: "Accepted – procedure changed",
  surgery_cancelled: "Accepted – surgery cancelled",
};

export const PROCEDURE_STATUS_TONE: Record<ProcedureShown, Tone> = {
  ...STATUS_TONE,
  used: "done",
  used_changed: "warn",
  surgery_cancelled: "neutral",
};

/** The surgery facts a procedure consent is read against. */
export type ConsentSurgery = { status: string; procedureName: string };

/** "Knee  replacement" and "knee replacement" are the same procedure; anything else is a change. */
export function sameProcedure(a: string, b: string): boolean {
  const k = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return k(a) === k(b);
}

/** Has the surgery's procedure changed since the consent was written? Then it does not cover it. */
export function procedureChanged(row: { procedureName: string }, surgery: ConsentSurgery): boolean {
  return !sameProcedure(row.procedureName, surgery.procedureName);
}

/**
 * What a procedure consent is now, read against its surgery. A consent whose
 * procedure no longer matches the completed surgery is never a clean "used"
 * (the row's procedureName is compared when it is given).
 */
export function procedureShownStatus(
  row: { status: ConsentStatus; validUntil: Date | null; procedureName?: string },
  surgery: ConsentSurgery,
  now: Date = new Date()
): ProcedureShown {
  if (row.status === "accepted" && surgery.status === "completed") {
    return row.procedureName !== undefined && procedureChanged({ procedureName: row.procedureName }, surgery) ? "used_changed" : "used";
  }
  if (row.status === "accepted" && surgery.status === "cancelled") return "surgery_cancelled";
  return effectiveStatus(row, now);
}

/** The watermark of a printed procedure consent; null for a valid accepted (or used) one. */
export function procedurePrintWatermark(shown: ProcedureShown, changed: boolean): string | null {
  if (shown === "used_changed") return "PROCEDURE CHANGED – not valid for the surgery performed";
  if (shown === "used") return null;
  if (shown === "surgery_cancelled") return "SURGERY CANCELLED – not valid";
  if (changed && (shown === "pending" || shown === "accepted")) return "PROCEDURE CHANGED – new consent needed";
  return PRINT_WATERMARK[shown];
}

/** Surgery statuses a consent can no longer be written or recorded for. */
export const SURGERY_CLOSED_FOR_CONSENT = ["completed", "cancelled", "not_fit"] as const;

export function surgeryOpenForConsent(surgery: { status: string }): boolean {
  return !(SURGERY_CLOSED_FOR_CONSENT as readonly string[]).includes(surgery.status);
}

/** Why a consent cannot be written for this surgery now; null when it can. */
export function surgeryConsentRefusal(surgery: { status: string }): string | null {
  switch (surgery.status) {
    case "cancelled":
      return PROCEDURE_MESSAGES.surgeryCancelled;
    case "completed":
      return PROCEDURE_MESSAGES.surgeryCompleted;
    case "not_fit":
      return PROCEDURE_MESSAGES.surgeryNotFit;
    default:
      return null;
  }
}

/**
 * Does a new consent for this surgery replace the latest one? Yes when that
 * one no longer covers the surgery: declined, revoked, superseded, expired,
 * written for a procedure since changed, or pending on a wording since
 * replaced. A live one (pending or accepted) is then set superseded in the
 * same transaction. Otherwise it stands and the new one is refused ("already
 * on file").
 */
export function procedureReplaceable(
  row: { status: ConsentStatus; validUntil: Date | null; consentVersion: string; procedureName: string },
  surgery: ConsentSurgery,
  now: Date = new Date()
): boolean {
  const s = effectiveStatus(row, now);
  if (s === "declined" || s === "revoked" || s === "superseded") return true;
  return s === "expired" || procedureChanged(row, surgery) || (s === "pending" && row.consentVersion !== PROCEDURE_CONSENT_ACK.version);
}

/** May the doctor sign it? Pending, unsigned, current wording and procedure, surgery still open. */
export function canSignProcedure(
  row: { status: ConsentStatus; doctorSignedAt: Date | null; consentVersion: string; procedureName: string },
  surgery: ConsentSurgery
): boolean {
  return (
    row.status === "pending" &&
    !row.doctorSignedAt &&
    row.consentVersion === PROCEDURE_CONSENT_ACK.version &&
    !procedureChanged(row, surgery) &&
    surgeryOpenForConsent(surgery)
  );
}

/** Is this login allowed to sign it as the doctor? The doctor who wrote it, or the surgery's surgeon. */
export function isProcedureSigner(
  user: { id: number; role: string; consultantId: number | null },
  row: { doctorUserId: number },
  surgery: { surgeonId: number }
): boolean {
  return user.role === "doctor" && (user.id === row.doctorUserId || (user.consultantId !== null && user.consultantId === surgery.surgeonId));
}

/** May the patient's decision be recorded? Pending, current wording and procedure, surgery still open. */
export function canRecordProcedureDecision(
  row: { status: ConsentStatus; consentVersion: string; procedureName: string },
  surgery: ConsentSurgery
): boolean {
  return (
    row.status === "pending" &&
    row.consentVersion === PROCEDURE_CONSENT_ACK.version &&
    !procedureChanged(row, surgery) &&
    surgeryOpenForConsent(surgery)
  );
}

/** May it be revoked? Accepted, still valid, and its surgery neither completed nor cancelled. */
export function canRevokeProcedure(
  row: { status: ConsentStatus; validUntil: Date | null },
  surgery: ConsentSurgery,
  now: Date = new Date()
): boolean {
  return procedureShownStatus(row, surgery, now) === "accepted";
}

/** What the doctor writes, as the form posts it. */
export type ProcedureContentInput = Record<ProcedureTextKey, string> & {
  procedureName: string;
  patientQuestions: string;
  answersGiven: string;
};

export function procedureContentInput(fd: Pick<FormData, "get">): ProcedureContentInput {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  return {
    procedureName: s("procedureName"),
    purpose: s("purpose"),
    benefits: s("benefits"),
    risks: s("risks"),
    alternatives: s("alternatives"),
    patientQuestions: s("patientQuestions"),
    answersGiven: s("answersGiven"),
  };
}

/** The doctor's explanation: the four fields filled, every field within its length. */
export function validateProcedureContent(input: ProcedureContentInput): { ok: true } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  for (const f of PROCEDURE_TEXT_FIELDS) {
    const v = input[f.key];
    if (!v) errors[f.key] = `Write the ${f.label.toLowerCase()} for the patient.`;
    else if (v.length > CLINICAL_TEXT_MAX) errors[f.key] = `Keep the ${f.label.toLowerCase()} under ${CLINICAL_TEXT_MAX} characters.`;
  }
  if (input.patientQuestions.length > CLINICAL_TEXT_MAX) errors.patientQuestions = `Keep the questions under ${CLINICAL_TEXT_MAX} characters.`;
  if (input.answersGiven.length > CLINICAL_TEXT_MAX) errors.answersGiven = `Keep the answers under ${CLINICAL_TEXT_MAX} characters.`;
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true };
}

export type ProcedureDecisionInput = DecisionInput & { explained: string; interpreterName: string };

export function procedureDecisionInput(fd: Pick<FormData, "get">): ProcedureDecisionInput {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  return { ...decisionInput(fd), explained: s("explained"), interpreterName: s("interpreterName") };
}

export type AcceptedProcedureDecision = { decision: "accept"; interpreterName: string | null; validUntil: Date } & Signing;
export type ProcedureDecision = AcceptedProcedureDecision | DeclinedDecision;

/**
 * Check a procedure consent's decision: on the current wording; declined with
 * a reason; or accepted with the explanation confirmed, and the same signing
 * rules as a general consent (OD-3, OD-20). The doctor's own signature is
 * checked by the action (it is on the row, not in the form).
 */
export function validateProcedureDecision(
  input: ProcedureDecisionInput,
  ctx: { consentVersion: string; patientAge: number; createdAt: Date; now: Date }
): { ok: true; value: ProcedureDecision } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (input.version !== ctx.consentVersion || ctx.consentVersion !== PROCEDURE_CONSENT_ACK.version) {
    errors.version = "The consent wording has changed since this form was opened. Reload the page and record the decision on the current wording.";
    return { ok: false, errors };
  }
  if (input.decision === "decline") {
    if (!input.declineReason) errors.declineReason = "Give the reason the consent was declined.";
    else if (input.declineReason.length > REASON_MAX) errors.declineReason = `Keep the reason under ${REASON_MAX} characters.`;
    return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { decision: "decline", declineReason: input.declineReason } };
  }
  if (input.decision !== "accept") {
    errors.decision = "Choose whether the consent was accepted or declined.";
    return { ok: false, errors };
  }
  if (input.explained !== "on") {
    errors.explained = "Confirm that the doctor explained the procedure, its risks and the alternatives, and that the questions were answered.";
  }
  if (input.interpreterName.length > NAME_MAX) errors.interpreterName = `Keep the interpreter's name under ${NAME_MAX} characters.`;
  const signed = checkSigning(input, ctx, errors);
  if (Object.keys(errors).length || !signed) return { ok: false, errors };
  return {
    ok: true,
    value: { decision: "accept", ...signed, interpreterName: input.interpreterName || null, validUntil: procedureValidUntil(signed.signedAt) },
  };
}

/** "PC-000123": a procedure consent's number on screen and on paper. */
export function procedureConsentNo(id: number): string {
  return `PC-${String(id).padStart(6, "0")}`;
}

export const PROCEDURE_MESSAGES = {
  created: "Pending procedure consent created. Sign it as the doctor, print the form for the patient to sign, then record the decision here.",
  alreadyOnFile: "A procedure consent is already on file for this surgery. Nothing new was created.",
  surgeryNotFound: "This surgery could not be found for this patient. Nothing was created.",
  surgeryCancelled: "This surgery was cancelled. A procedure consent cannot be written or recorded for it.",
  surgeryCompleted: "This surgery is completed. A procedure consent cannot be written or recorded for it.",
  surgeryNotFit: "This surgery was found not fit. A procedure consent cannot be written or recorded for it.",
  procedureChangedOnForm:
    "The surgery's procedure has changed since this form was opened. Nothing was created; check the procedure and write the consent again.",
  noConsultant: "Only a doctor linked to a consultant can write a procedure consent.",
  signed: "Signed as the doctor. Print the form for the patient or guardian to sign.",
  notSigner: "Only the doctor who wrote this consent, or the surgery's surgeon, can sign it.",
  doctorNotSigned: "The doctor has not signed this consent yet. The patient's signature is recorded after the doctor's.",
  accepted: "Procedure consent recorded as accepted.",
  declined: "Procedure consent recorded as declined.",
  revoked: "Procedure consent revoked. It no longer applies from now; care already given and the records are unchanged.",
  stale: "This consent was changed by someone else since this page was opened. Nothing was recorded; check its status below.",
  notFound: "This consent could not be found for this patient. Nothing was recorded.",
  procedureChanged: "Procedure changed since consent – new consent needed",
} as const;

/* ── Valuables declaration (Phase 4) ─────────────────────────────────────── */
/*
 * Owner decisions of 31 Oct 2026 (B5 and the critic's changes):
 *  - Items are listed one by one (type, description, quantity) and each is
 *    kept by the patient, handed to a relative (the receiver named), or taken
 *    into the hospital's custody (a named staff custodian).
 *  - The patient or a guardian acknowledges the list; an unconscious or
 *    incapable patient's list is declared by staff on their behalf, with two
 *    witnesses. A patient under 18 (as recorded) has a guardian or staff sign.
 *  - Items are never edited: an item in custody is returned (to a named
 *    person); a wrong list is voided with the reason and recorded again.
 *  - The front desk and nurses record a declaration and return an item;
 *    only a nurse voids one (B5). Cash is written in the description; no money
 *    arithmetic.
 */

/** The acknowledgement printed under the list (OD-19: a draft). */
export const VALUABLES_ACK = {
  version: "valuables-v1-draft",
  title: "Valuables Declaration",
  text: [
    `${DRAFT_MARK} (version valuables-v1-draft). This wording is a placeholder and has not been approved by the hospital.`,
    "The items listed above are all the jewellery, cash and other valuables the patient had with them on arrival.",
    "Each item was kept by the patient, handed to the relative named, or taken into the hospital's custody by the staff member named, as shown against it.",
    "The hospital is responsible only for items in its custody. Items in custody are returned against this receipt and a signature.",
  ].join("\n"),
} as const;

export const VALUABLE_TYPES = ["jewellery", "watch", "phone", "cash", "card", "document", "other"] as const;
export type ValuableType = (typeof VALUABLE_TYPES)[number];
export const VALUABLE_TYPE_LABEL: Record<ValuableType, string> = {
  jewellery: "Jewellery",
  watch: "Watch",
  phone: "Phone",
  cash: "Cash",
  card: "Card",
  document: "Document",
  other: "Other",
};

export const DISPOSITIONS = ["retained_by_patient", "handed_to_relative", "hospital_custody"] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
export const DISPOSITION_LABEL: Record<Disposition, string> = {
  retained_by_patient: "Kept by the patient",
  handed_to_relative: "Handed to a relative",
  hospital_custody: "In hospital custody",
};

export const VALUABLES_SIGNER_TYPES = ["patient", "guardian", "staff_on_behalf"] as const;
export type ValuablesSignerType = (typeof VALUABLES_SIGNER_TYPES)[number];
export const VALUABLES_SIGNER_LABEL: Record<ValuablesSignerType, string> = {
  patient: "Patient",
  guardian: "Guardian",
  staff_on_behalf: "Staff, on the patient's behalf",
};

export type ValuablesStatus = "recorded" | "returned" | "voided";
export const VALUABLES_STATUS_LABEL: Record<ValuablesStatus, string> = {
  recorded: "Recorded",
  returned: "All returned",
  voided: "Voided",
};
export const VALUABLES_STATUS_TONE: Record<ValuablesStatus, Tone> = {
  recorded: "ok",
  returned: "neutral",
  voided: "critical",
};
/** A voided declaration prints with this across it, never as a clean receipt. */
export const VALUABLES_WATERMARK: Record<ValuablesStatus, string | null> = {
  recorded: null,
  returned: null,
  voided: "VOIDED – not valid",
};

/** At most this many items on one declaration (the form's repeating rows). */
export const VALUABLES_MAX_ITEMS = 30;
/** Rows the form shows unless more are asked for (?rows=). */
export const VALUABLES_FORM_ROWS = 6;
export const ITEM_DESCRIPTION_MAX = 200;
export const ITEM_QUANTITY_MAX = 999;
export const PHONE_MAX = 20;
/** A declaration may be signed up to this long before it is recorded (entered after a busy admission). */
export const VALUABLES_SIGNED_BEFORE_MS = 24 * 3_600_000;

/** The form's row count: the default, or ?rows= within 1 to VALUABLES_MAX_ITEMS. */
export function valuablesRows(raw: string | null | undefined): number {
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 1 ? Math.min(n, VALUABLES_MAX_ITEMS) : VALUABLES_FORM_ROWS;
}

/** One item row as posted (item[n].field), plain strings. */
export type ItemInput = {
  type: string;
  description: string;
  quantity: string;
  disposition: string;
  receiverName: string;
  receiverRelationship: string;
  receiverPhone: string;
};

export type ValuablesInput = {
  version: string;
  signerType: string;
  signerName: string;
  guardianRelationship: string;
  guardianReason: string;
  cannotConsent: string;
  witnessName: string;
  witness2Name: string;
  signedAt: string;
  paperFormRef: string;
  custodianUserId: string;
  attested: string;
  items: ItemInput[];
};

export type ValuablesItem = {
  itemType: ValuableType;
  description: string;
  quantity: number;
  disposition: Disposition;
  receiverName: string | null;
  receiverRelationship: string | null;
  receiverPhone: string | null;
};

export type ValuablesDeclarationValue = {
  signerType: ValuablesSignerType;
  signerName: string;
  guardianRelationship: string | null;
  guardianReason: GuardianReason | null;
  witnessName: string;
  witness2Name: string | null;
  signedAt: Date;
  paperFormRef: string | null;
  /** The staff custodian of the items in hospital custody; null when there are none. */
  custodianUserId: number | null;
  items: ValuablesItem[];
};

/** Rows read from a post: past the maximum, so a crafted post with too many rows is refused rather than cut short. */
const ITEM_ROWS_READ = VALUABLES_MAX_ITEMS + 10;

/** Read the declaration form from its post (item[0].type, item[0].description, ...). */
export function valuablesInput(fd: Pick<FormData, "get">): ValuablesInput {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  const items: ItemInput[] = [];
  for (let i = 0; i < ITEM_ROWS_READ; i++) {
    const at = (f: string) => s(`item[${i}].${f}`);
    items.push({
      type: at("type"),
      description: at("description"),
      quantity: at("quantity"),
      disposition: at("disposition"),
      receiverName: at("receiverName"),
      receiverRelationship: at("receiverRelationship"),
      receiverPhone: at("receiverPhone"),
    });
  }
  return {
    version: s("version"),
    signerType: s("signerType"),
    signerName: s("signerName"),
    guardianRelationship: s("guardianRelationship"),
    guardianReason: s("guardianReason"),
    cannotConsent: s("cannotConsent"),
    witnessName: s("witnessName"),
    witness2Name: s("witness2Name"),
    signedAt: s("signedAt"),
    paperFormRef: s("paperFormRef"),
    custodianUserId: s("custodianUserId"),
    attested: s("attested"),
    items,
  };
}

/** A row left empty on the form: no type, description or receiver. Its quantity and "who has it" defaults alone do not make an item. */
export function blankItem(i: ItemInput): boolean {
  return !i.type && !i.description && !i.receiverName && !i.receiverRelationship && !i.receiverPhone;
}

/**
 * Check a declaration (B4: at least one item, at most 30; quantity a whole
 * number above 0; a receiver for an item handed to a relative; a named
 * custodian for one kept by the hospital; the witness; two witnesses when
 * staff declare it on the patient's behalf; a guardian or staff for a patient
 * under 18 or one who cannot sign). Field errors in the form's order, or the
 * declaration ready to write. Item errors are keyed `item1`, `item2`... by the
 * row's place on the form.
 */
export function validateValuables(
  input: ValuablesInput,
  ctx: { patientAge: number; now: Date }
): { ok: true; value: ValuablesDeclarationValue } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (input.version !== VALUABLES_ACK.version) {
    errors.version = "The declaration wording has changed since this form was opened. Reload the page and record it on the current wording.";
    return { ok: false, errors };
  }

  const rows = input.items.map((item, i) => ({ item, n: i + 1 })).filter((r) => !blankItem(r.item));
  const items: ValuablesItem[] = [];
  if (rows.length === 0) errors.items = "List at least one item.";
  else if (rows.length > VALUABLES_MAX_ITEMS) errors.items = `List at most ${VALUABLES_MAX_ITEMS} items on one declaration.`;
  for (const { item, n } of rows) {
    const key = `item${n}`;
    const type = (VALUABLE_TYPES as readonly string[]).includes(item.type) ? (item.type as ValuableType) : null;
    const disposition = (DISPOSITIONS as readonly string[]).includes(item.disposition) ? (item.disposition as Disposition) : null;
    const quantity = /^\d{1,4}$/.test(item.quantity) ? Number(item.quantity) : NaN;
    if (!type) errors[key] = `Item ${n}: choose the type of item.`;
    else if (!item.description) errors[key] = `Item ${n}: describe the item (a cash amount is written here).`;
    else if (item.description.length > ITEM_DESCRIPTION_MAX) errors[key] = `Item ${n}: keep the description under ${ITEM_DESCRIPTION_MAX} characters.`;
    else if (!Number.isInteger(quantity) || quantity < 1 || quantity > ITEM_QUANTITY_MAX) {
      errors[key] = `Item ${n}: the quantity is a whole number from 1 to ${ITEM_QUANTITY_MAX}.`;
    } else if (!disposition) errors[key] = `Item ${n}: choose who has the item now.`;
    else if (disposition === "handed_to_relative" && !item.receiverName) {
      errors[key] = `Item ${n}: enter the name of the relative who received it.`;
    } else if (item.receiverName.length > NAME_MAX || item.receiverRelationship.length > NAME_MAX) {
      errors[key] = `Item ${n}: keep the receiver's name and relationship under ${NAME_MAX} characters.`;
    } else if (item.receiverPhone && !/^[0-9+ -]{6,20}$/.test(item.receiverPhone)) {
      errors[key] = `Item ${n}: the receiver's phone is digits only, 6 to ${PHONE_MAX} characters.`;
    }
    if (errors[key] || !type || !disposition) continue;
    const toRelative = disposition === "handed_to_relative";
    items.push({
      itemType: type,
      description: item.description,
      quantity,
      disposition,
      receiverName: toRelative ? item.receiverName : null,
      receiverRelationship: toRelative ? item.receiverRelationship || null : null,
      receiverPhone: toRelative ? item.receiverPhone || null : null,
    });
  }

  const signerType = (VALUABLES_SIGNER_TYPES as readonly string[]).includes(input.signerType) ? (input.signerType as ValuablesSignerType) : null;
  if (!signerType) errors.signerType = "Choose who signed: the patient, a guardian, or staff on the patient's behalf.";
  if (!input.signerName) errors.signerName = "Enter the name of the person who signed.";
  else if (input.signerName.length > NAME_MAX) errors.signerName = `Keep the name under ${NAME_MAX} characters.`;

  const cannotSign = input.cannotConsent === "on";
  if (signerType === "patient" && guardianRequired(ctx.patientAge, cannotSign)) {
    errors.signerType =
      ctx.patientAge < GUARDIAN_AGE
        ? `The patient's recorded age is ${ctx.patientAge}. Under ${GUARDIAN_AGE}, a guardian or staff sign.`
        : "The patient is marked as unable to sign. A guardian, or staff with two witnesses, sign.";
  }
  if (signerType === "staff_on_behalf" && !cannotSign && ctx.patientAge >= GUARDIAN_AGE) {
    errors.signerType = "Staff sign on the patient's behalf only when the patient cannot sign. Tick that the patient cannot sign.";
  }
  let guardianReason: GuardianReason | null = null;
  if (signerType === "guardian" || signerType === "staff_on_behalf") {
    if (signerType === "guardian") {
      if (!input.guardianRelationship) errors.guardianRelationship = "Enter the guardian's relationship to the patient.";
      else if (input.guardianRelationship.length > NAME_MAX) errors.guardianRelationship = `Keep the relationship under ${NAME_MAX} characters.`;
    }
    guardianReason = (GUARDIAN_REASONS as readonly string[]).includes(input.guardianReason) ? (input.guardianReason as GuardianReason) : null;
    if (!guardianReason) errors.guardianReason = "Choose why the patient did not sign.";
    else if (guardianReason === "minor" && ctx.patientAge >= GUARDIAN_AGE) {
      errors.guardianReason = `The patient's recorded age is ${ctx.patientAge}, not a minor. Choose why the patient did not sign.`;
    } else if (guardianReason !== "minor" && !cannotSign) {
      errors.guardianReason = "Tick that the patient cannot sign for themselves.";
    }
  }

  const twoWitnesses = signerType === "staff_on_behalf";
  if (!input.witnessName) errors.witnessName = "Enter the name of the witness.";
  else if (input.witnessName.length > NAME_MAX) errors.witnessName = `Keep the witness's name under ${NAME_MAX} characters.`;
  else if (input.signerName && sameName(input.witnessName, input.signerName)) {
    errors.witnessName = "The witness must be someone other than the person who signed.";
  }
  if (twoWitnesses && !input.witness2Name) {
    errors.witness2Name = "Staff declared this on the patient's behalf: enter a second witness.";
  } else if (input.witness2Name) {
    if (input.witness2Name.length > NAME_MAX) errors.witness2Name = `Keep the second witness's name under ${NAME_MAX} characters.`;
    else if (input.signerName && sameName(input.witness2Name, input.signerName)) {
      errors.witness2Name = "The second witness must be someone other than the person who signed.";
    } else if (sameName(input.witness2Name, input.witnessName)) {
      errors.witness2Name = "The two witnesses must be different people.";
    }
  }

  const signedAt = parseDatetimeLocal(input.signedAt);
  if (!signedAt) errors.signedAt = "Enter when the declaration was signed, as a date and time.";
  else if (signedAt.getTime() > ctx.now.getTime() + SIGNED_FUTURE_SLACK_MS) errors.signedAt = "The signing time cannot be in the future.";
  else if (signedAt.getTime() < ctx.now.getTime() - VALUABLES_SIGNED_BEFORE_MS) {
    errors.signedAt = "The signing time is more than a day ago. Check the date on the paper form.";
  }
  if (input.paperFormRef.length > PAPER_REF_MAX) errors.paperFormRef = `Keep the paper form reference under ${PAPER_REF_MAX} characters.`;

  const custody = items.some((i) => i.disposition === "hospital_custody");
  const custodian = /^\d{1,9}$/.test(input.custodianUserId) ? Number(input.custodianUserId) : null;
  if (custody && !custodian) errors.custodianUserId = "Choose the staff member who took the items into the hospital's custody.";
  if (input.attested !== "on") errors.attested = "Confirm that the list was checked and signed in your presence.";

  if (Object.keys(errors).length || !signerType || !signedAt) return { ok: false, errors };
  return {
    ok: true,
    value: {
      signerType,
      signerName: input.signerName,
      guardianRelationship: signerType === "guardian" ? input.guardianRelationship : null,
      guardianReason,
      witnessName: input.witnessName,
      witness2Name: input.witness2Name || null,
      signedAt,
      paperFormRef: input.paperFormRef || null,
      custodianUserId: custody ? custodian : null,
      items,
    },
  };
}

/** May an item be returned? One in the hospital's custody, not yet returned, on a declaration that stands. */
export function canReturnItem(
  declaration: { status: ValuablesStatus },
  item: { disposition: Disposition; returnedAt: Date | null }
): boolean {
  return declaration.status === "recorded" && item.disposition === "hospital_custody" && !item.returnedAt;
}

/** May the declaration be voided? While it stands and before any item has been returned (a return is a handover on record). */
export function canVoidValuables(declaration: { status: ValuablesStatus }, items: { returnedAt: Date | null }[]): boolean {
  return declaration.status === "recorded" && items.every((i) => !i.returnedAt);
}

/** Once every item in custody is back, the declaration reads "All returned". */
export function allCustodyReturned(items: { disposition: Disposition; returnedAt: Date | null }[]): boolean {
  const custody = items.filter((i) => i.disposition === "hospital_custody");
  return custody.length > 0 && custody.every((i) => !!i.returnedAt);
}

/** A return: who the item was handed back to, and the staff confirmation. */
export function validateReturn(input: { returnedTo: string; attested: string }): { ok: true } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (!input.returnedTo) errors.returnedTo = "Enter the name of the person the item was returned to.";
  else if (input.returnedTo.length > NAME_MAX) errors.returnedTo = `Keep the name under ${NAME_MAX} characters.`;
  if (input.attested !== "on") errors.attested = "Confirm that the item was handed back and signed for in your presence.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true };
}

/** A void: the reason, required. */
export function validateVoid(input: { reason: string }): { ok: true } | { ok: false; errors: FieldErrors } {
  if (!input.reason) return { ok: false, errors: { reason: "Give the reason the declaration is voided." } };
  if (input.reason.length > REASON_MAX) return { ok: false, errors: { reason: `Keep the reason under ${REASON_MAX} characters.` } };
  return { ok: true };
}

/** "VD-000123": a declaration's number on screen and on the receipt. */
export function valuablesNo(id: number): string {
  return `VD-${String(id).padStart(6, "0")}`;
}

/** "3 x Gold bangle": an item as one line. */
export function itemLine(i: { quantity: number; description: string }): string {
  return `${i.quantity} x ${i.description}`;
}

export const VALUABLES_MESSAGES = {
  recorded: "Valuables declaration recorded. Print the receipt for signing and give the patient or relative a copy.",
  returned: "Item returned. The receipt shows who received it.",
  allReturned: "Item returned. Every item in the hospital's custody is now returned.",
  voided: "Declaration voided. It stays on record; record a new declaration if the list was wrong.",
  stale: "This declaration was changed by someone else since this page was opened. Nothing was recorded; check it below.",
  notFound: "This declaration could not be found for this patient. Nothing was recorded.",
  notReturnable: "Only an item in the hospital's custody, not yet returned, on a declaration that stands, can be returned.",
  notVoidable: "This declaration can no longer be voided: it is voided already, or an item has been returned.",
  admissionNotFound: "This admission could not be found for this patient. Nothing was recorded.",
  badCustodian: "The custodian must be an active front desk or nursing login. Nothing was recorded.",
} as const;

/* ── Report delivery consent (Phase 7; OD-6, OD-7, B9) ───────────────────── */
/*
 * Owner decisions of 31 Oct 2026 ("approve all recommendations"):
 *  - OD-6  Record the patient's choice only. Collect in person is the one
 *          method in use; an SMS link to the registered mobile, email and a
 *          patient portal are shown as not available yet and cannot be chosen.
 *          Nothing is sent anywhere: there is no outbox, no link and no token.
 *  - OD-7  A report delivery consent stays in force until it is revoked.
 *  - B5    The front desk and doctors record and revoke it; nurses, medical
 *          records and the administrator read it; the laboratory and
 *          radiology see the method only, on the order's own screen.
 * One active consent per patient for each kind of report: laboratory,
 * imaging, or all reports (which covers both). The mobile number registered
 * at the time is kept with it, read from the patient's record, never typed.
 */

/** The patient's agreement printed on the form (OD-19: a draft). */
export const REPORT_DELIVERY_CONSENT = {
  version: "report-delivery-v1-draft",
  title: "Report Delivery Consent",
  text: [
    `${DRAFT_MARK} (version report-delivery-v1-draft). This wording is a placeholder and has not been approved by the hospital.`,
    "I have chosen how I will receive the reports named on this form.",
    "Reports are handed over in person, at the hospital, to me or to the person I name. The hospital does not send reports by SMS, email or a patient portal at present.",
    "I may change or revoke this choice at any time. Revoking it applies from that moment.",
  ].join("\n"),
} as const;

/** Every method the table allows, in the order the form shows them. */
export const DELIVERY_METHODS = ["collect_in_person", "registered_mobile_sms_link", "registered_email", "patient_portal"] as const;
export type DeliveryMethod = (typeof DELIVERY_METHODS)[number];

export const DELIVERY_METHOD_LABEL: Record<DeliveryMethod, string> = {
  collect_in_person: "Collect in person",
  registered_mobile_sms_link: "SMS link to the registered mobile",
  registered_email: "Email to the registered address",
  patient_portal: "Patient portal",
};

export const DELIVERY_METHOD_HINT: Record<DeliveryMethod, string> = {
  collect_in_person: "The patient, or the person they name, collects the report at the hospital.",
  registered_mobile_sms_link: "Needs an SMS service the hospital does not have yet.",
  registered_email: "Needs an email service and an email address on the patient's record.",
  patient_portal: "Needs a patient portal, which the hospital does not have yet.",
};

/** OD-6: the methods a consent may record now. Anything else is shown, not offered, and refused if posted. */
export const APPROVED_DELIVERY_METHODS: readonly DeliveryMethod[] = ["collect_in_person"];

/** What an unapproved method says beside it. */
export const NOT_AVAILABLE_YET = "Not available yet";

export function deliveryMethodApproved(method: string): method is DeliveryMethod {
  return (APPROVED_DELIVERY_METHODS as readonly string[]).includes(method);
}

/** The line every recorded preference carries while in-person handover is the only method (B9). */
export const DELIVERY_RECORDED_LINE = "Preference recorded – reports are handed over in person";

export const DELIVERY_SCOPES = ["lab", "radiology", "all"] as const;
export type DeliveryScope = (typeof DELIVERY_SCOPES)[number];

export const DELIVERY_SCOPE_LABEL: Record<DeliveryScope, string> = {
  lab: "Laboratory reports",
  radiology: "Imaging reports",
  all: "All reports (laboratory and imaging)",
};

/** Two scopes cover a report in common: the same one, or either is "all". One active consent may hold it. */
export function scopesOverlap(a: DeliveryScope, b: DeliveryScope): boolean {
  return a === b || a === "all" || b === "all";
}

/** Does a consent of this scope cover a laboratory or imaging report? */
export function scopeCovers(scope: DeliveryScope, kind: "lab" | "radiology"): boolean {
  return scope === kind || scope === "all";
}

/** The scopes still free for a patient whose active consents have these scopes. */
export function freeScopes(active: readonly DeliveryScope[]): DeliveryScope[] {
  return DELIVERY_SCOPES.filter((s) => !active.some((a) => scopesOverlap(a, s)));
}

export type DeliveryStatus = "active" | "revoked";
export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = { active: "Active", revoked: "Revoked" };
export const DELIVERY_STATUS_TONE: Record<DeliveryStatus, Tone> = { active: "ok", revoked: "critical" };
/** A revoked consent prints with this across it, never as a clean copy. */
export const DELIVERY_WATERMARK: Record<DeliveryStatus, string | null> = { active: null, revoked: "REVOKED – not valid" };

/** What the form posts, as plain strings ("on" for a ticked box). */
export type ReportDeliveryInput = {
  version: string;
  scope: string;
  method: string;
  signerType: string;
  signerName: string;
  guardianRelationship: string;
  guardianReason: string;
  cannotConsent: string;
  signedAt: string;
  attested: string;
};

export type ReportDeliveryValue = {
  scope: DeliveryScope;
  method: DeliveryMethod;
  signerType: SignerType;
  signerName: string;
  guardianRelationship: string | null;
  guardianReason: GuardianReason | null;
  patientAgeAtSigning: number;
  lacksCapacity: boolean;
  signedAt: Date;
};

export function reportDeliveryInput(fd: Pick<FormData, "get">): ReportDeliveryInput {
  const s = (k: string) => String(fd.get(k) ?? "").trim();
  return {
    version: s("version"),
    scope: s("scope"),
    method: s("method"),
    signerType: s("signerType"),
    signerName: s("signerName"),
    guardianRelationship: s("guardianRelationship"),
    guardianReason: s("guardianReason"),
    cannotConsent: s("cannotConsent"),
    signedAt: s("signedAt"),
    attested: s("attested"),
  };
}

/**
 * Check a report delivery consent: the wording of the day; an approved method
 * only (OD-6: a method not yet available is refused, whatever was posted);
 * which reports it covers; who signed (a guardian under 18 or for a patient
 * who cannot consent, OD-20, with the relationship and reason); when, not in
 * the future nor more than a day ago; and the staff attestation.
 */
export function validateReportDelivery(
  input: ReportDeliveryInput,
  ctx: { patientAge: number; now: Date }
): { ok: true; value: ReportDeliveryValue } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  if (input.version !== REPORT_DELIVERY_CONSENT.version) {
    errors.version = "The consent wording has changed since this form was opened. Reload the page and record it on the current wording.";
    return { ok: false, errors };
  }
  if (!(DELIVERY_METHODS as readonly string[]).includes(input.method)) {
    errors.method = "Choose how the reports are to be handed over.";
  } else if (!deliveryMethodApproved(input.method)) {
    errors.method = REPORT_DELIVERY_MESSAGES.methodNotAvailable;
    return { ok: false, errors };
  }
  const scope = (DELIVERY_SCOPES as readonly string[]).includes(input.scope) ? (input.scope as DeliveryScope) : null;
  if (!scope) errors.scope = "Choose which reports this covers.";

  const signerType = (SIGNER_TYPES as readonly string[]).includes(input.signerType) ? (input.signerType as SignerType) : null;
  if (!signerType) errors.signerType = "Choose who signed: the patient or a guardian.";
  if (!input.signerName) errors.signerName = "Enter the name of the person who signed.";
  else if (input.signerName.length > NAME_MAX) errors.signerName = `Keep the name under ${NAME_MAX} characters.`;
  const needsGuardian = guardianRequired(ctx.patientAge, input.cannotConsent === "on");
  if (signerType === "patient" && needsGuardian) {
    errors.signerType =
      ctx.patientAge < GUARDIAN_AGE
        ? `The patient's recorded age is ${ctx.patientAge}. Under ${GUARDIAN_AGE}, a guardian signs.`
        : "The patient is marked as unable to consent. A guardian signs.";
  }
  let guardianReason: GuardianReason | null = null;
  if (signerType === "guardian") {
    if (!input.guardianRelationship) errors.guardianRelationship = "Enter the guardian's relationship to the patient.";
    else if (input.guardianRelationship.length > NAME_MAX) errors.guardianRelationship = `Keep the relationship under ${NAME_MAX} characters.`;
    guardianReason = (GUARDIAN_REASONS as readonly string[]).includes(input.guardianReason) ? (input.guardianReason as GuardianReason) : null;
    if (!guardianReason) errors.guardianReason = "Choose why a guardian signed.";
    else if (guardianReason === "minor" && ctx.patientAge >= GUARDIAN_AGE) {
      errors.guardianReason = `The patient's recorded age is ${ctx.patientAge}, not a minor. Choose the reason a guardian signed.`;
    } else if (guardianReason !== "minor" && !needsGuardian) {
      errors.guardianReason = "Tick that the patient cannot consent for themselves when a guardian signs for an adult.";
    }
  }

  const signedAt = parseDatetimeLocal(input.signedAt);
  if (!signedAt) errors.signedAt = "Enter when the form was signed, as a date and time.";
  else if (signedAt.getTime() > ctx.now.getTime() + SIGNED_FUTURE_SLACK_MS) errors.signedAt = "The signing time cannot be in the future.";
  else if (signedAt.getTime() < ctx.now.getTime() - SIGNED_BEFORE_CREATED_MS) {
    errors.signedAt = "The signing time is more than a day ago. Check the date on the paper form.";
  }
  if (input.attested !== "on") errors.attested = "Confirm that the form was signed in your presence.";

  if (Object.keys(errors).length || !scope || !signerType || !signedAt) return { ok: false, errors };
  return {
    ok: true,
    value: {
      scope,
      method: input.method as DeliveryMethod,
      signerType,
      signerName: input.signerName,
      guardianRelationship: signerType === "guardian" ? input.guardianRelationship : null,
      guardianReason: signerType === "guardian" ? guardianReason : null,
      patientAgeAtSigning: ctx.patientAge,
      lacksCapacity: input.cannotConsent === "on",
      signedAt,
    },
  };
}

/** A revocation: the reason, required. */
export function validateDeliveryRevocation(input: { reason: string }): { ok: true } | { ok: false; errors: FieldErrors } {
  if (!input.reason) return { ok: false, errors: { reason: "Give the reason the consent is revoked." } };
  if (input.reason.length > REASON_MAX) return { ok: false, errors: { reason: `Keep the reason under ${REASON_MAX} characters.` } };
  return { ok: true };
}

/** May it be revoked? While it is active. */
export function canRevokeDelivery(row: { status: DeliveryStatus }): boolean {
  return row.status === "active";
}

/** "RD-000123": a report delivery consent's number on screen and on paper. */
export function reportDeliveryNo(id: number): string {
  return `RD-${String(id).padStart(6, "0")}`;
}

export const REPORT_DELIVERY_MESSAGES = {
  recorded: `${DELIVERY_RECORDED_LINE}. Nothing is sent by SMS, email or a portal.`,
  methodNotAvailable: "That delivery method is not available yet. Reports are handed over in person; nothing was recorded.",
  scopeOnFile:
    "A report delivery consent covering these reports is already active for this patient. Revoke it first to record a new one. Nothing was recorded.",
  revoked: "Report delivery consent revoked. It no longer applies from now; reports are still handed over in person.",
  stale: "This consent was changed by someone else since this page was opened. Nothing was recorded; check its status below.",
  notFound: "This consent could not be found for this patient. Nothing was recorded.",
} as const;

/* ── Consents dashboard (Phase 8, B6) ───────────────────────────────────── */

/**
 * The dashboard's five status tiles, for general and procedure consents
 * together (B6). "Expired" is derived exactly as effectiveStatus() derives it
 * (accepted and valid_until at or before now); a procedure consent whose
 * surgery is completed ("used") or cancelled is never expired and counts as
 * accepted, as procedureShownStatus() shows it. "Accepted" never includes an
 * expired consent. A superseded consent has no tile.
 */
export const DASHBOARD_STATUSES = ["pending", "accepted", "declined", "revoked", "expired"] as const;
export type DashboardStatus = (typeof DASHBOARD_STATUSES)[number];

/** What the dashboard lists: the two consents, the valuables declarations and the report delivery consents. */
export const DASHBOARD_KINDS = ["general", "procedure", "valuables", "report_delivery"] as const;
export type DashboardKind = (typeof DASHBOARD_KINDS)[number];

export const DASHBOARD_KIND_LABEL: Record<DashboardKind, string> = {
  general: "General consent",
  procedure: "Procedure consent",
  valuables: "Valuables",
  report_delivery: "Report delivery",
};

/** The kinds that carry a consent status, and so the tiles and the status filter. */
export const STATUS_KINDS: readonly DashboardKind[] = ["general", "procedure"];

/** At most this many rows a page (B6). */
export const DASHBOARD_PAGE_SIZE = 50;

/** The tile a general consent (no surgery) or a procedure consent (its surgery's status) counts under; null when superseded. */
export function dashboardStatus(
  row: { status: ConsentStatus; validUntil: Date | null },
  surgery: { status: string } | null,
  now: Date = new Date()
): DashboardStatus | null {
  const shown: ProcedureShown = surgery ? procedureShownStatus(row, { status: surgery.status, procedureName: "" }, now) : effectiveStatus(row, now);
  if (shown === "used" || shown === "used_changed" || shown === "surgery_cancelled") return "accepted";
  if (shown === "superseded") return null;
  return shown;
}

/** The dashboard's filters, as the address carries them: ids, enums and days only, never a name. */
export type DashboardFilters = {
  patientId?: number;
  /** An app_user id of a doctor login (see DOCTOR_FILTER_NOTE). */
  doctorId?: number;
  kind?: DashboardKind;
  status?: DashboardStatus;
  /** Recorded on or after this local day. */
  from?: Date;
  /** Recorded on or before this local day. */
  to?: Date;
};

/** How the doctor filter reads each kind (B6). */
export const DOCTOR_FILTER_NOTE =
  "Procedure consents: the consenting doctor. General consents: the visit's consultant, or the doctor who created it. Valuables and report delivery have no doctor.";

/** A local day from "YYYY-MM-DD"; undefined for anything else. */
export function dashboardDay(raw: string | undefined | null): Date | undefined {
  const value = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  const day = new Date(y, m - 1, d);
  return day.getFullYear() === y && day.getMonth() === m - 1 && day.getDate() === d ? day : undefined;
}

/** "YYYY-MM-DD" of a local day. */
export function dashboardDayValue(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function oneOf<T extends string>(list: readonly T[], raw: string | undefined): T | undefined {
  return raw && (list as readonly string[]).includes(raw) ? (raw as T) : undefined;
}

/**
 * The filters from the address. Anything that is not a whole id, a known kind
 * or status, or a real day is dropped. A range given backwards is swapped.
 */
export function parseDashboardFilters(
  sp: { patient?: string; doctor?: string; type?: string; status?: string; from?: string; to?: string },
  parseId: (raw: string | undefined) => number | null
): DashboardFilters {
  let from = dashboardDay(sp.from);
  let to = dashboardDay(sp.to);
  if (from && to && from.getTime() > to.getTime()) [from, to] = [to, from];
  return {
    patientId: parseId(sp.patient) ?? undefined,
    doctorId: parseId(sp.doctor) ?? undefined,
    kind: oneOf(DASHBOARD_KINDS, sp.type),
    status: oneOf(DASHBOARD_STATUSES, sp.status),
    from,
    to,
  };
}

/** The dashboard filter's one message: a UHID that names no patient (shown once; never put in the address). */
export const DASHBOARD_MESSAGES = {
  unknownUhid: "No patient has this UHID. Check the number on the patient's card and try again.",
} as const;

/** The address of a filtered dashboard: only the filters set, as ids, enums and days. */
export function dashboardHref(f: DashboardFilters, page = 1): string {
  const q = new URLSearchParams();
  if (f.patientId) q.set("patient", String(f.patientId));
  if (f.doctorId) q.set("doctor", String(f.doctorId));
  if (f.kind) q.set("type", f.kind);
  if (f.status) q.set("status", f.status);
  if (f.from) q.set("from", dashboardDayValue(f.from));
  if (f.to) q.set("to", dashboardDayValue(f.to));
  if (page > 1) q.set("page", String(page));
  const s = q.toString();
  return s ? `/consents?${s}` : "/consents";
}

/** The kinds a list shows: those the role may see, narrowed by the type filter, and by a status to the kinds that carry one. */
export function dashboardKindsShown(visible: readonly DashboardKind[], f: Pick<DashboardFilters, "kind" | "status" | "doctorId">): DashboardKind[] {
  return visible.filter(
    (k) =>
      (!f.kind || f.kind === k) &&
      (!f.status || STATUS_KINDS.includes(k)) &&
      // Valuables and report delivery have no doctor: a doctor filter leaves them out.
      (!f.doctorId || STATUS_KINDS.includes(k))
  );
}
