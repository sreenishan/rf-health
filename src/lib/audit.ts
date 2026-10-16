import { and, desc, eq } from "drizzle-orm";
import { db, appUser, auditLog } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";

/**
 * The audit trail. Every correction to a record (a patient's details, an
 * appointment's slot, a note addendum, a voided bill, a visit closed as entered
 * in error or left without being seen, a lab value corrected or amended, an
 * addendum to a radiology report) writes one row: who, when, what changed from
 * what to what, and why. Rows are only ever inserted.
 */

export type Change = { field: string; from: string | null; to: string | null };

export async function recordAudit(entry: {
  entity:
    | "patient"
    | "appointment"
    | "clinical_note"
    | "bill"
    | "follow_up"
    | "surgery"
    | "prescription"
    | "encounter"
    | "admission"
    | "lab_order"
    | "radiology_order";
  entityId: number;
  patientId: number | null;
  action:
    | "updated"
    | "rescheduled"
    | "addendum"
    | "voided"
    | "rebooked"
    | "closed"
    | "reversed"
    | "transferred"
    | "consultant_changed"
    | "corrected"
    | "amended";
  summary: string;
  changes?: Change[];
  reason?: string | null;
}): Promise<void> {
  const user = await getCurrentUser();
  await db.insert(auditLog)
        .values({
          at: new Date(),
          userId: user?.id ?? null,
          entity: entry.entity,
          entityId: entry.entityId,
          patientId: entry.patientId,
          action: entry.action,
          summary: entry.summary,
          changes: entry.changes ?? [],
          reason: entry.reason ?? null,
        });
}

/** Field-by-field differences between two versions, labelled for people. */
export function diffFields(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>
): Change[] {
  const show = (v: unknown) => (v === null || v === undefined || v === "" ? null : String(v));
  return Object.keys(labels)
    .filter((k) => show(before[k]) !== show(after[k]))
    .map((k) => ({ field: labels[k], from: show(before[k]), to: show(after[k]) }));
}

export const ENTITY_LABEL: Record<string, string> = {
  patient: "Patient details",
  appointment: "Appointment",
  clinical_note: "Clinical note",
  bill: "Bill",
  follow_up: "Follow-up",
  surgery: "Surgery",
  prescription: "Prescription",
  encounter: "Visit",
  admission: "Inpatient stay",
  lab_order: "Lab result",
  radiology_order: "Imaging report",
};

export const ACTION_LABEL: Record<string, string> = {
  updated: "Updated",
  rescheduled: "Rescheduled",
  addendum: "Addendum",
  voided: "Voided",
  rebooked: "Rebooked",
  closed: "Closed",
  reversed: "Reversed",
  transferred: "Bed moved",
  consultant_changed: "Consultant changed",
  corrected: "Corrected",
  amended: "Amended",
};

export type AuditEntry = {
  id: number;
  at: Date;
  entity: string;
  entityId: number;
  patientId: number | null;
  action: string;
  summary: string;
  changes: Change[];
  reason: string | null;
  userName: string | null;
};

/** Audit rows, newest first, for one patient or one record. */
export async function auditEntries(filter: { patientId?: number; entity?: string; entityId?: number }): Promise<AuditEntry[]> {
  const conds = [
    filter.patientId !== undefined ? eq(auditLog.patientId, filter.patientId) : undefined,
    filter.entity !== undefined ? eq(auditLog.entity, filter.entity) : undefined,
    filter.entityId !== undefined ? eq(auditLog.entityId, filter.entityId) : undefined,
  ].filter(Boolean);
  return await db
      .select({
        id: auditLog.id,
        at: auditLog.at,
        entity: auditLog.entity,
        entityId: auditLog.entityId,
        patientId: auditLog.patientId,
        action: auditLog.action,
        summary: auditLog.summary,
        changes: auditLog.changes,
        reason: auditLog.reason,
        userName: appUser.name,
      })
      .from(auditLog)
      .leftJoin(appUser, eq(appUser.id, auditLog.userId))
      .where(conds.length ? and(...(conds as NonNullable<(typeof conds)[number]>[])) : undefined)
      .orderBy(desc(auditLog.at), desc(auditLog.id));
}
