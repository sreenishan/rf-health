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

export const ROLE_TONE: Record<ChipRole, ChipTone> = {
  front_desk: {
    rest: "border-role-front-desk-border bg-role-front-desk-soft text-role-front-desk",
    open: "border-role-front-desk bg-role-front-desk text-white",
    dot: "bg-role-front-desk",
    avatar: "bg-role-front-desk-soft text-role-front-desk ring-role-front-desk-border",
  },
  doctor: {
    rest: "border-role-doctor-border bg-role-doctor-soft text-role-doctor",
    open: "border-role-doctor bg-role-doctor text-white",
    dot: "bg-role-doctor",
    avatar: "bg-role-doctor-soft text-role-doctor ring-role-doctor-border",
  },
  nurse: {
    rest: "border-role-nurse-border bg-role-nurse-soft text-role-nurse",
    open: "border-role-nurse bg-role-nurse text-white",
    dot: "bg-role-nurse",
    avatar: "bg-role-nurse-soft text-role-nurse ring-role-nurse-border",
  },
  billing: {
    rest: "border-role-billing-border bg-role-billing-soft text-role-billing",
    open: "border-role-billing bg-role-billing text-white",
    dot: "bg-role-billing",
    avatar: "bg-role-billing-soft text-role-billing ring-role-billing-border",
  },
  lab: {
    rest: "border-role-lab-border bg-role-lab-soft text-role-lab",
    open: "border-role-lab bg-role-lab text-white",
    dot: "bg-role-lab",
    avatar: "bg-role-lab-soft text-role-lab ring-role-lab-border",
  },
  radiology: {
    rest: "border-role-radiology-border bg-role-radiology-soft text-role-radiology",
    open: "border-role-radiology bg-role-radiology text-white",
    dot: "bg-role-radiology",
    avatar: "bg-role-radiology-soft text-role-radiology ring-role-radiology-border",
  },
  pharmacy: {
    rest: "border-role-pharmacy-border bg-role-pharmacy-soft text-role-pharmacy",
    open: "border-role-pharmacy bg-role-pharmacy text-white",
    dot: "bg-role-pharmacy",
    avatar: "bg-role-pharmacy-soft text-role-pharmacy ring-role-pharmacy-border",
  },
  insurance: {
    rest: "border-role-insurance-border bg-role-insurance-soft text-role-insurance",
    open: "border-role-insurance bg-role-insurance text-white",
    dot: "bg-role-insurance",
    avatar: "bg-role-insurance-soft text-role-insurance ring-role-insurance-border",
  },
  mrd: {
    rest: "border-role-mrd-border bg-role-mrd-soft text-role-mrd",
    open: "border-role-mrd bg-role-mrd text-white",
    dot: "bg-role-mrd",
    avatar: "bg-role-mrd-soft text-role-mrd ring-role-mrd-border",
  },
  refractionist: {
    rest: "border-role-refractionist-border bg-role-refractionist-soft text-role-refractionist",
    open: "border-role-refractionist bg-role-refractionist text-white",
    dot: "bg-role-refractionist",
    avatar: "bg-role-refractionist-soft text-role-refractionist ring-role-refractionist-border",
  },
  staff: {
    rest: "border-role-staff-border bg-role-staff-soft text-role-staff",
    open: "border-role-staff bg-role-staff text-white",
    dot: "bg-role-staff",
    avatar: "bg-role-staff-soft text-role-staff ring-role-staff-border",
  },
  admin: {
    rest: "border-role-admin-border bg-role-admin-soft text-role-admin",
    open: "border-role-admin bg-role-admin text-white",
    dot: "bg-role-admin",
    avatar: "bg-role-admin-soft text-role-admin ring-role-admin-border",
  },
};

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
