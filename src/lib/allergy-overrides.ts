import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";
import { appUser, auditLog, db } from "@/lib/db";

/**
 * The reasons given to prescribe, or to map a free-text line to a stock item,
 * despite an allergy warning (OD-5, OD-5c): the `allergy_override` audit rows
 * of each prescription line, newest first (owner, 30 Nov 2026), with who gave them. Shown read-only
 * on the doctor's pad and at the pharmacy counter, so the doctor sees a
 * pharmacist's reason and the pharmacist the doctor's.
 */
export type AllergyOverride = {
  at: Date;
  byName: string | null;
  byRole: string | null;
  reason: string;
};

export async function allergyOverridesOf(prescriptionIds: readonly number[]): Promise<Map<number, AllergyOverride[]>> {
  const out = new Map<number, AllergyOverride[]>();
  if (prescriptionIds.length === 0) return out;
  const rows = await db
    .select({ id: auditLog.entityId, at: auditLog.at, reason: auditLog.reason, byName: appUser.name, byRole: appUser.role })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.userId))
    .where(
      and(
        eq(auditLog.entity, "prescription"),
        eq(auditLog.action, "allergy_override"),
        inArray(auditLog.entityId, [...prescriptionIds])
      )
    )
    .orderBy(desc(auditLog.at), desc(auditLog.id));
  for (const r of rows) {
    const list = out.get(r.id) ?? [];
    list.push({ at: r.at, byName: r.byName, byRole: r.byRole, reason: r.reason ?? "" });
    out.set(r.id, list);
  }
  return out;
}
