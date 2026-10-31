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
 * What a procedure consent shows: its stored or derived status, and two more
 * once it was accepted: "used" when its surgery is completed (never "Expired"
 * after that), and "surgery_cancelled" when its surgery was cancelled (it then
 * covers nothing).
 */
export type ProcedureShown = EffectiveStatus | "used" | "surgery_cancelled";

export const PROCEDURE_STATUS_LABEL: Record<ProcedureShown, string> = {
  ...STATUS_LABEL,
  used: "Accepted – used",
  surgery_cancelled: "Accepted – surgery cancelled",
};

export const PROCEDURE_STATUS_TONE: Record<ProcedureShown, Tone> = {
  ...STATUS_TONE,
  used: "done",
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

/** What a procedure consent is now, read against its surgery. */
export function procedureShownStatus(
  row: { status: ConsentStatus; validUntil: Date | null },
  surgery: ConsentSurgery,
  now: Date = new Date()
): ProcedureShown {
  if (row.status === "accepted" && surgery.status === "completed") return "used";
  if (row.status === "accepted" && surgery.status === "cancelled") return "surgery_cancelled";
  return effectiveStatus(row, now);
}

/** The watermark of a printed procedure consent; null for a valid accepted (or used) one. */
export function procedurePrintWatermark(shown: ProcedureShown, changed: boolean): string | null {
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
