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

/** What an audit row is about. The consent and history entities (0017) are written in their actions' own transactions. */
export type AuditEntity =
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
  | "radiology_order"
  | "general_consent"
  | "procedure_consent"
  | "valuables_declaration"
  | "allergy"
  | "medication_history"
  | "report_delivery_consent"
  | "refraction"
  // A doctor's calendar event (0022): created, corrected, cancelled.
  | "calendar_event"
  // A stay's discharge summary (0023): draft started and saved, signed, first printed, addenda.
  | "discharge_summary"
  // A medicine request (0024): raised, readied, issued, closed as not available.
  | "medicine_request"
  // A ward's stock item (0024): added to the ward or its minimum changed.
  | "ward_stock"
  // A dose given to a patient from ward stock (0024): charged to the patient.
  | "ward_stock_use"
  // The administration foundation (0025): a department (Masters), a staff
  // record, and a module access grant (granted, revoked).
  | "department"
  | "staff"
  | "module_access"
  // Assets (0026): an asset (created, edited, condition changed, disposed) and
  // an asset transfer (requested, approved, rejected, received).
  | "asset"
  | "asset_transfer"
  // Leave management (0027): a leave type (Masters; created, edited), a
  // staff member's balance of one type for one year (adjusted), and a leave
  // request (applied, approved, rejected, cancelled).
  | "leave_type"
  | "leave_balance"
  | "leave_request"
  // Approval requests (0028): a request (raised, resubmitted, approved,
  // rejected, returned, withdrawn). An approval limit is written on the
  // manager's staff record ("staff", limit_changed).
  | "approval_request"
  // Department requests (0033): a Head of Department's replace or add request
  // (raised, resubmitted, replacement confirmed or found repairable by the
  // maintenance team, approved, rejected, returned, withdrawn).
  | "department_request"
  // Maintenance (0033): a plan (created, updated) and a ticket opened from a department request found repairable (reported).
  | "maintenance_plan"
  | "maintenance_ticket"
  // Payroll (0029): a salary structure (created, corrected, with every
  // amount), a month of the register (generated, regenerated, finalised,
  // exported) and a line (adjusted, payslip printed). PAYROLL_ENTITIES: shown
  // only to a viewer who may open Payroll.
  | "salary_structure"
  | "payroll_month"
  | "payroll_line"
  // A patient's Aadhaar number (0031): recorded, changed, viewed in full by
  // the administrator, or a casualty registration made without one. Never
  // the number or its last four digits: summary only, no changes.
  | "aadhaar";

/**
 * The audit entities that carry salary data (step 5f). The Audit Log shows
 * them only to a viewer who may open Payroll (hasModule), and no other
 * history panel reads them (they name no patient).
 */
export const PAYROLL_ENTITIES: readonly AuditEntity[] = ["salary_structure", "payroll_month", "payroll_line"];

/** What was done. */
export type AuditAction =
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
  | "amended"
  | "created"
  | "accepted"
  | "declined"
  | "revoked"
  | "reconsented"
  | "signed"
  | "verified"
  | "refuted"
  | "handed_over"
  | "returned"
  | "discontinued"
  | "entered_in_error"
  | "allergy_override"
  | "printed"
  | "confirmed"
  | "specialty_changed"
  | "cancelled"
  // A stay discharged (0023: written by dischargePatient with the discharge).
  | "discharged"
  // Medicine requests and ward stock (0024).
  | "requested"
  | "ready"
  | "issued"
  | "not_available"
  | "given"
  // A module access grant (0025): granted (revoked is above).
  | "granted"
  // Assets (0026): a condition recorded, an asset disposed, and a transfer's
  // decision and receipt (requested is above).
  | "condition_changed"
  | "disposed"
  | "approved"
  | "rejected"
  | "received"
  // Leave management (0027): a request applied for, and a balance set or
  // adjusted (approved, rejected and cancelled are above).
  | "applied"
  | "adjusted"
  // Approval requests (0028): a request raised, resubmitted after being
  // returned, withdrawn by its raiser, and a manager's approval limit set,
  // changed or removed (approved, rejected and returned are above).
  | "raised"
  | "resubmitted"
  | "withdrawn"
  | "limit_changed"
  // Payroll (0029): a month generated, generated again while a draft,
  // finalised and exported as CSV, and an adjustment added to a line
  // (created and updated are a structure's; printed a payslip's).
  | "generated"
  | "regenerated"
  | "finalised"
  | "exported"
  | "adjustment_added"
  // Aadhaar (0031): a number recorded or changed, the full number viewed,
  // and a casualty registration without one.
  | "recorded"
  | "changed"
  | "viewed"
  | "registered_without"
  // Department requests (0033): the maintenance team's check of a replacement.
  | "replace_confirmed"
  | "repairable"
  | "reported";

export async function recordAudit(entry: {
  entity: AuditEntity;
  entityId: number;
  patientId: number | null;
  action: AuditAction;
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
  general_consent: "General consent",
  procedure_consent: "Procedure consent",
  valuables_declaration: "Valuables declaration",
  allergy: "Allergy",
  medication_history: "Medication history",
  report_delivery_consent: "Report delivery consent",
  refraction: "Refraction",
  calendar_event: "Calendar event",
  discharge_summary: "Discharge summary",
  medicine_request: "Medicine request",
  ward_stock: "Ward stock",
  ward_stock_use: "Ward stock given",
  department: "Department",
  staff: "Staff record",
  module_access: "Module access",
  asset: "Asset",
  asset_transfer: "Asset transfer",
  maintenance_plan: "Maintenance plan",
  maintenance_ticket: "Maintenance ticket",
  leave_type: "Leave type",
  leave_balance: "Leave balance",
  leave_request: "Leave request",
  approval_request: "Approval request",
  department_request: "Department request",
  salary_structure: "Salary structure",
  payroll_month: "Salary register",
  payroll_line: "Payroll line",
  aadhaar: "Aadhaar",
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
  created: "Created",
  accepted: "Accepted",
  declined: "Declined",
  revoked: "Revoked",
  reconsented: "Re-consented",
  signed: "Signed",
  verified: "Verified",
  refuted: "Refuted",
  handed_over: "Handed over",
  returned: "Returned",
  discontinued: "Discontinued",
  entered_in_error: "Entered in error",
  allergy_override: "Allergy warning overridden",
  printed: "Printed",
  // A ward round note a nurse entered, confirmed and signed by a doctor (1.4).
  confirmed: "Confirmed",
  // A visit's specialty changed before its first note (Specialty EMR Phase 2).
  specialty_changed: "Specialty changed",
  // A calendar event cancelled with a reason (0022; never deleted).
  cancelled: "Cancelled",
  discharged: "Discharged",
  requested: "Requested",
  ready: "Ready",
  issued: "Issued",
  not_available: "Not available",
  given: "Given",
  granted: "Granted",
  condition_changed: "Condition changed",
  disposed: "Disposed",
  approved: "Approved",
  rejected: "Rejected",
  received: "Received",
  applied: "Applied",
  adjusted: "Balance adjusted",
  raised: "Raised",
  resubmitted: "Resubmitted",
  withdrawn: "Withdrawn",
  limit_changed: "Approval limit changed",
  generated: "Generated",
  regenerated: "Generated again",
  finalised: "Finalised",
  exported: "Exported",
  adjustment_added: "Adjustment added",
  recorded: "Recorded",
  changed: "Changed",
  viewed: "Viewed",
  registered_without: "Registered without Aadhaar",
  replace_confirmed: "Replacement confirmed",
  reported: "Reported",
  repairable: "Found repairable",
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
