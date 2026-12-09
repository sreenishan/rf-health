/**
 * NMC Compliance schema (migration 0040).
 * Separated from schema.ts to avoid TypeScript instantiation depth issues.
 */
import { pgTable, integer, text, jsonb, serial, timestamp } from "drizzle-orm/pg-core";
import { appUser, patient, encounter, consultant } from "./schema";

const ts = (col: string) => timestamp(col, { withTimezone: true });

/* ── Medical record request (P4, 72h SLA) ───────────────────────────────── */

export const MRR_TYPES = ["certified_copy", "summary", "referral_letter", "insurance_report", "legal_report", "other"] as const;
export type MrrType = (typeof MRR_TYPES)[number];

export const MRR_STATUS = {
  pending: "Pending",
  identity_verified: "Identity Verified",
  fulfilled: "Fulfilled",
  rejected: "Rejected",
} as const;
export type MrrStatus = keyof typeof MRR_STATUS;

/**
 * Medical record requests raised for a patient (NMC P4, 0040).
 * 72-hour SLA: `due_at` = created_at + 72 hours; overdue when now > due_at and
 * status is pending or identity_verified.
 */
export const medicalRecordRequest = pgTable("medical_record_request", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  requestType: text("request_type", { enum: MRR_TYPES }).notNull(),
  purpose: text("purpose").notNull(),
  requestorName: text("requestor_name").notNull(),
  requestorRelationship: text("requestor_relationship"),
  identityVerifiedBy: integer("identity_verified_by").references(() => appUser.id),
  identityVerifiedAt: ts("identity_verified_at"),
  status: text("status", { enum: ["pending", "identity_verified", "fulfilled", "rejected"] }).notNull().default("pending"),
  assignedTo: integer("assigned_to").references(() => appUser.id),
  dueAt: ts("due_at").notNull(),
  fulfilledAt: ts("fulfilled_at"),
  rejectedReason: text("rejected_reason"),
  createdBy: integer("created_by").references(() => appUser.id),
  createdAt: ts("created_at").notNull(),
});

/* ── Medical certificate register (P5) ──────────────────────────────────── */

export const CERT_TYPES = [
  "fitness_certificate",
  "sick_leave_certificate",
  "disability_certificate",
  "birth_certificate",
  "death_certificate",
  "medico_legal_certificate",
  "other",
] as const;
export type CertType = (typeof CERT_TYPES)[number];

/**
 * Medical certificate register (NMC P5, 0040).
 * Each issued certificate is recorded with the issuing doctor, the patient,
 * validity period and purpose.
 */
export const medicalCertificate = pgTable("medical_certificate", {
  id: serial("id").primaryKey(),
  patientId: integer("patient_id").notNull().references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  certType: text("cert_type", { enum: CERT_TYPES }).notNull(),
  issuedBy: integer("issued_by").notNull().references(() => appUser.id),
  issuedAt: ts("issued_at").notNull(),
  validFrom: text("valid_from").notNull(),
  validUntil: text("valid_until"),
  purpose: text("purpose"),
  notes: text("notes"),
  createdAt: ts("created_at").notNull(),
});

/* ── NMC audit log ───────────────────────────────────────────────────────── */

/**
 * NMC compliance audit log (0040).
 * Records every verification decision, signing event, and MRR action with
 * who performed it and when. Only ever inserted.
 */
export const nmcAuditLog = pgTable("nmc_audit_log", {
  id: serial("id").primaryKey(),
  eventType: text("event_type").notNull(),
  performedBy: integer("performed_by").references(() => appUser.id),
  patientId: integer("patient_id").references(() => patient.id),
  encounterId: integer("encounter_id").references(() => encounter.id),
  entityType: text("entity_type"),
  entityId: integer("entity_id"),
  details: jsonb("details").$type<Record<string, unknown>>(),
  createdAt: ts("created_at").notNull(),
});

export type MedicalRecordRequest = typeof medicalRecordRequest.$inferSelect;
export type MedicalCertificate = typeof medicalCertificate.$inferSelect;
export type NmcAuditLog = typeof nmcAuditLog.$inferSelect;
