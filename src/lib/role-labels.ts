import { ROLE_LABEL as CORE_ROLE_LABEL } from "@/lib/constants";

/**
 * Every role's display name: the labels in @/lib/constants (frozen), plus the
 * roles added since (Specialty EMR Phase 3, owner approved: the refractionist).
 * Screens import the labels from here.
 */
export const ROLE_LABEL: Record<string, string> = {
  ...CORE_ROLE_LABEL,
  refractionist: "Refractionist",
};
