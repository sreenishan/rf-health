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

export function labStageWording(stage: string): string {
  return LAB_STAGE_WORDING[stage as keyof typeof LAB_STAGE_WORDING] ?? stage;
}

export function radiologyStageWording(status: string): string {
  return RADIOLOGY_STAGE_WORDING[status as keyof typeof RADIOLOGY_STAGE_WORDING] ?? status;
}
