/**
 * Where an investigation stands, in the words the patient record and the
 * doctor's order pad use (hospital feedback round 1, 1.2d), in place of "Not
 * released" and "Not reported". A released lab report and a reported study
 * show their View report link instead. No value or impression is shown before
 * release (owner decision, 13 Nov 2026: no interim results). Pure, so client
 * and server lists share it.
 */
export const LAB_STAGE_WORDING = {
  ordered: "Sample not collected yet",
  collected: "Sample collected",
  resulted: "Result entered, awaiting release",
  validated: "Released",
} as const;

export const RADIOLOGY_STAGE_WORDING = {
  ordered: "Not performed yet",
  performed: "Performed, awaiting report",
  reported: "Reported",
} as const;

/**
 * An older imaging study raised as a lab order that the Radiology desk has not
 * registered (no radiology order matched to it): on no worklist, so neither a
 * lab stage nor a radiology one describes it.
 */
export const IMAGING_LAB_ORDER_STAGE = "Not yet registered at Radiology";

export function labStageWording(stage: string): string {
  return LAB_STAGE_WORDING[stage as keyof typeof LAB_STAGE_WORDING] ?? stage;
}

export function radiologyStageWording(status: string): string {
  return RADIOLOGY_STAGE_WORDING[status as keyof typeof RADIOLOGY_STAGE_WORDING] ?? status;
}

/**
 * Who asked for an investigation, as a worklist line: "Ordered by Dr X" when
 * the ordering doctor's login is on the order (from 0018), else the consultant
 * treating the patient when it was ordered (consultantAsOf), never whoever
 * treats the patient now.
 */
export function orderedByText(orderedByName: string | null | undefined, consultantThen: string): string {
  return orderedByName ? `Ordered by ${orderedByName}` : `Consultant ${consultantThen}`;
}
