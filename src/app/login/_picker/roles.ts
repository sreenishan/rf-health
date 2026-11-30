/**
 * How the sign-in page presents each role: chip order, colour classes and the
 * one-line scope shown in its dropdown. Presentation only: who may open or do
 * what is decided by @/lib/access and authorize(), never here.
 *
 * The colour classes are written out in full (Tailwind only generates class
 * names it can read in the source); each names the role's design tokens
 * (--color-role-*, globals.css).
 */

export type ChipTone = {
  /** At rest: the role's ink on its soft ground, with its border. */
  rest: string;
  /** Open (its dropdown showing): white on the role's ink. */
  open: string;
  /** The small dot before the label, and the avatar ring in the dropdown. */
  dot: string;
  avatar: string;
};

/**
 * Chip order: the front of the hospital first, then clinical, diagnostics,
 * support desks, the non-clinical departments' staff (owner decision, 30 Nov
 * 2026: one more chip, after the desks), administration.
 */
export const ROLE_ORDER = [
  "front_desk",
  "doctor",
  "nurse",
  "billing",
  "lab",
  "radiology",
  "pharmacy",
  "insurance",
  "mrd",
  "refractionist",
  "staff",
  "admin",
] as const;

export type ChipRole = (typeof ROLE_ORDER)[number];

/**
 * One light colour for every role (owner, 30 Nov 2026): the accent's soft
 * teal at rest and the accent when open, so the chips read as one set and the
 * role name, not a colour, tells them apart.
 */
const CHIP_TONE: ChipTone = {
  rest: "border-accent-border bg-accent-soft text-accent",
  open: "border-accent bg-accent text-white",
  dot: "bg-accent",
  avatar: "bg-accent-soft text-accent ring-accent-border",
};

export const ROLE_TONE: Record<ChipRole, ChipTone> = Object.fromEntries(ROLE_ORDER.map((r) => [r, CHIP_TONE])) as Record<ChipRole, ChipTone>;

/** What each login can actually do, in the fewest words that stay accurate. */
export const ROLE_SCOPE: Record<ChipRole, string> = {
  front_desk: "Registration, OPD booking, admission and bed allotment",
  doctor: "Consultations, clinical notes, orders and discharge",
  nurse: "Vitals, nursing notes and ward observations",
  billing: "Charge posting, payer split and final billing",
  lab: "Pending samples, result entry and released reports",
  radiology: "Imaging worklist and reported studies",
  pharmacy: "Dispensing, stock and ward indents",
  insurance: "Pre-authorisation and claims",
  mrd: "Coding worklist and case records",
  refractionist: "Eye clinic refraction queue: visual acuity, refraction and eye pressure",
  // Owner decision, 30 Nov 2026: self-service only, never a patient record.
  staff: "Department heads: leave, requests, faults and department requests; no patient records",
  // Clinical screens read-only (D-09): clinical records are written by clinical roles.
  admin: "Every screen (clinical records read-only), plus demo reset",
};

export function isChipRole(role: string): role is ChipRole {
  return (ROLE_ORDER as readonly string[]).includes(role);
}
