import type { Tone } from "@/components/ui/badge";
import { datetimeLocalValue, parseDatetimeLocal } from "@/lib/surgery";

/**
 * Consents (Phase 2: General Consent). Pure rules with no server imports, so
 * the pages, the actions and a spec without a browser read one definition.
 *
 * Owner decisions of 31 Oct 2026 ("approve all recommendations"):
 *  - OD-3  Wet-ink signature on the printed form. The staff login records who
 *          signed, the witness and the time, and attests "signed in my
 *          presence"; the MRD reference of the paper original is kept. No
 *          drawn or scanned signature images.
 *  - OD-7  A general consent is valid for 12 months from its signature, or
 *          until it is revoked. "Expired" is never stored: it is derived here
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

  if (Object.keys(errors).length || !signerType || !signedAt) return { ok: false, errors };
  return {
    ok: true,
    value: {
      decision: "accept",
      signerType,
      signerName: input.signerName,
      guardianRelationship: signerType === "guardian" ? input.guardianRelationship : null,
      guardianReason: signerType === "guardian" ? guardianReason : null,
      witnessName: input.witnessName,
      signedAt,
      paperFormRef: input.paperFormRef || null,
      validUntil: generalValidUntil(signedAt),
    },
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
