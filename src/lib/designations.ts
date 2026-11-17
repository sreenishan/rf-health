/**
 * A consultant's designation (migration 0020), chosen in the Consultants
 * master. Pure, so the master's form and its action read the same list.
 */
export const DESIGNATIONS = ["Senior Consultant", "Consultant", "Junior Consultant", "Resident"] as const;
export type Designation = (typeof DESIGNATIONS)[number];

export function isDesignation(v: string): v is Designation {
  return (DESIGNATIONS as readonly string[]).includes(v);
}
