import { ROLE_LABEL as CORE_ROLE_LABEL } from "@/lib/constants";

/**
 * Every role's display name: the labels in @/lib/constants (frozen), plus the
 * roles added since (Specialty EMR Phase 3, owner approved: the refractionist;
 * owner decision 30 Nov 2026: staff, a non-clinical employee's self-service
 * login; 0038: Hospital Operations roles). Screens import the labels from here.
 */
export const ROLE_LABEL: Record<string, string> = {
  ...CORE_ROLE_LABEL,
  refractionist: "Refractionist",
  staff: "Staff",
  // Hospital Operations (0038)
  laundry_supervisor: "Laundry Supervisor",
  laundry_staff: "Laundry Staff",
  housekeeping_supervisor: "Housekeeping Supervisor",
  housekeeping_staff: "Housekeeping Staff",
};
