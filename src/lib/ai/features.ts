import { canAct, type ActionName } from "@/lib/action-roles";

/**
 * The AI assistants and who may use each. Pure (client components read it
 * too). Who may ask is never written here: each assistant is a server action,
 * and its roles are that action's ACTION_ROLES entry (copied from its
 * `authorize([...])`), so the screens and the server cannot disagree. The
 * administrator is refused every assistant that reads patient data
 * (AI_ASSIST_ACTIONS in @/lib/action-roles, part of ADMIN_REFUSED): drafting
 * clinical content is clinical work (D-09).
 *
 * Every suggestion is a DRAFT. Nothing an assistant returns is saved into the
 * clinical record by the assistant: a clinician puts it into the screen's own
 * form (Insert, Use) and saves it through that form's existing action.
 */
export const AI_FEATURES = {
  discharge_summary: { label: "Discharge summary draft", action: "aiDraftDischargeSummary" },
  icd_coding: { label: "ICD-10 coding helper", action: "aiSuggestIcdCodes" },
  note_tidy: { label: "Clinical note tidy-up", action: "aiTidyNote" },
  triage: { label: "Triage helper", action: "aiSuggestTriage" },
  interactions: { label: "Drug allergy and interaction explainer", action: "aiExplainInteractions" },
  lab_explainer: { label: "Lab report explainer for patients", action: "aiExplainLabReport" },
  claim_check: { label: "Claim pack checker", action: "aiReviewClaimPack" },
} as const satisfies Record<string, { label: string; action: ActionName }>;

export type AiFeature = keyof typeof AI_FEATURES;
export const AI_FEATURE_KEYS = Object.keys(AI_FEATURES) as AiFeature[];

export function isAiFeature(value: string): value is AiFeature {
  return Object.prototype.hasOwnProperty.call(AI_FEATURES, value);
}

/** May this role use this assistant? Its action's role check, as canAct reads it. */
export function aiFeatureAllowed(role: string | null | undefined, feature: AiFeature): boolean {
  return canAct(role, AI_FEATURES[feature].action);
}

/** What the clinician did with a suggestion (logged on ai_suggestion). */
export const AI_OUTCOMES = ["accepted", "rejected"] as const;
export type AiOutcome = (typeof AI_OUTCOMES)[number];

/** Shown under every suggestion. */
export const AI_DRAFT_NOTICE =
  "AI draft. Check every line against the record before you use it: it can be wrong or incomplete. Nothing is saved until you save the form yourself.";

/** Shown when an assistant cannot answer (off, timed out, unreachable, refused). */
export const AI_UNAVAILABLE = "AI assistance is unavailable right now. Carry on without it.";
