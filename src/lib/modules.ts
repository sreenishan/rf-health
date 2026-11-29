import { and, eq, isNull } from "drizzle-orm";
import { ADMIN_MODULES, db, moduleAccessGrant, first } from "@/lib/db";
import type { Role } from "@/lib/access";

/**
 * The administration modules (hospital feedback step 5, owner approval 18 Nov
 * 2026, design note section 0) and who may use each.
 *
 *  - The administrator has every module, always, with no grant row.
 *  - Anyone else has a module only while an administrator's grant of it to
 *    their login is active (module_access_grant, not revoked), and only while
 *    the login is enabled.
 *  - Payroll is never a clinical role's (CLINICAL_ROLES), whatever the rows
 *    say: grantModuleAccess refuses it, the SQL CHECK
 *    module_access_grant_payroll_check refuses it on the role the login had
 *    when granted, and hasModule refuses it on the role the login has now, in
 *    case it changed after the grant.
 *
 * The later modules' screens and actions (assets, inventory overview, leave,
 * requests, payroll) check `hasModule` on the server; a menu entry is only a
 * convenience.
 */

export type AdminModule = (typeof ADMIN_MODULES)[number];

export { ADMIN_MODULES };

/** Each module's name on screen. */
export const ADMIN_MODULE_LABEL: Record<AdminModule, string> = {
  assets: "Assets",
  inventory_overview: "Inventory Overview",
  payroll: "Payroll",
  leave: "Leave approvals",
  requests: "Requests",
  maintenance: "Maintenance",
  department_requests: "Department Requests",
};

/** What each module will hold, for the Module Access screen. */
export const ADMIN_MODULE_HINT: Record<AdminModule, string> = {
  assets: "Equipment and asset records, and asset transfers.",
  inventory_overview: "Read-only overview of pharmacy stock, expiry and reorder levels.",
  payroll: "Salary structures, the monthly salary register and payslips. Never a clinical role.",
  leave: "Every staff member's leave: apply on behalf of staff, approve, balances.",
  requests: "Every staff request and its approval steps (to read; the managers and the administrator decide).",
  maintenance:
    "The maintenance team: breakdown tickets, preventive and calibration plans, service history and cost, and the replacement checks on department requests.",
  department_requests: "Every department's replace and add requests and their approval steps (to read; the approvers and the administrator decide).",
};

/** The clinical roles (owner, 18 Nov 2026): never granted Payroll. */
export const CLINICAL_ROLES: readonly Role[] = ["doctor", "nurse", "lab", "radiology", "pharmacy", "refractionist"];

export function isAdminModule(v: string): v is AdminModule {
  return (ADMIN_MODULES as readonly string[]).includes(v);
}

export function isClinicalRole(role: string | null | undefined): boolean {
  return !!role && (CLINICAL_ROLES as readonly string[]).includes(role);
}

/**
 * Why this module may not be granted to a login of this role, or null when it
 * may. Pure: grantModuleAccess asks it under the login's lock, and the Module
 * Access screen asks it to leave out what would be refused.
 */
export function grantRefusal(role: string, module: AdminModule): string | null {
  if (role === "admin") return "The administrator has every module already. Nothing to grant.";
  if (module === "payroll" && isClinicalRole(role)) {
    return "Payroll is never granted to a clinical role (doctor, nurse, lab, radiology, pharmacy or refractionist).";
  }
  return null;
}

/**
 * May this signed-in login use this module? The administrator always; a
 * disabled login never; payroll never for a clinical role; anyone else while
 * an active grant of the module to their login exists.
 */
export async function hasModule(
  user: { id: number; role: string; active?: boolean | null },
  module: AdminModule
): Promise<boolean> {
  if (user.active === false) return false;
  if (user.role === "admin") return true;
  if (grantRefusal(user.role, module)) return false;
  const row = await db
    .select({ id: moduleAccessGrant.id })
    .from(moduleAccessGrant)
    .where(
      and(
        eq(moduleAccessGrant.userId, user.id),
        eq(moduleAccessGrant.module, module),
        isNull(moduleAccessGrant.revokedAt)
      )
    )
    .then(first);
  return !!row;
}

/** Every module this login may use, in the modules' order (for menus later). */
export async function modulesOf(user: { id: number; role: string; active?: boolean | null }): Promise<AdminModule[]> {
  if (user.active === false) return [];
  if (user.role === "admin") return [...ADMIN_MODULES];
  const rows = await db
    .select({ module: moduleAccessGrant.module })
    .from(moduleAccessGrant)
    .where(and(eq(moduleAccessGrant.userId, user.id), isNull(moduleAccessGrant.revokedAt)));
  const granted = new Set(rows.map((r) => r.module));
  return ADMIN_MODULES.filter((m) => granted.has(m) && !grantRefusal(user.role, m));
}
