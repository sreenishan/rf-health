import "server-only";
import { and, desc, eq, isNull, sql, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  db, consultant, appUser, clinicalNote, prescription, encounter, patient, admission,
  medicalRecordRequest, medicalCertificate, nmcAuditLog, generalConsent, type MrrStatus,
} from "@/lib/db";

/* ── Doctor verification ──────────────────────────────────────────────────── */

export async function doctorVerificationList() {
  return db
    .select({
      id: consultant.id,
      name: consultant.name,
      regNo: consultant.regNo,
      qualification: consultant.qualification,
      department: consultant.department,
      medicalCouncil: consultant.medicalCouncil,
      regState: consultant.regState,
      regExpiry: consultant.regExpiry,
      verificationStatus: consultant.verificationStatus,
      verifiedAt: consultant.verifiedAt,
      verifiedByName: appUser.name,
      verificationNotes: consultant.verificationNotes,
      active: consultant.active,
    })
    .from(consultant)
    .leftJoin(appUser, eq(consultant.verifiedBy, appUser.id))
    .orderBy(consultant.name);
}

export type DoctorVerificationRow = Awaited<ReturnType<typeof doctorVerificationList>>[number];

/* ── Unsigned notes ───────────────────────────────────────────────────────── */

const enteredByUser = alias(appUser, "entered_by_user");

export async function unsignedNotesList(limit = 50) {
  return db
    .select({
      noteId: clinicalNote.id,
      encounterId: clinicalNote.encounterId,
      templateKey: clinicalNote.templateKey,
      createdAt: clinicalNote.createdAt,
      enteredByName: enteredByUser.name,
      patientId: encounter.patientId,
      patientName: patient.name,
      uhid: patient.uhid,
      admissionId: admission.id,
    })
    .from(clinicalNote)
    .leftJoin(enteredByUser, eq(clinicalNote.enteredBy, enteredByUser.id))
    .innerJoin(encounter, eq(clinicalNote.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .leftJoin(admission, eq(admission.encounterId, clinicalNote.encounterId))
    .where(eq(clinicalNote.signed, false))
    .orderBy(desc(clinicalNote.createdAt))
    .limit(limit);
}

export type UnsignedNoteRow = Awaited<ReturnType<typeof unsignedNotesList>>[number];

/* ── Prescription exceptions ──────────────────────────────────────────────── */

export async function prescriptionExceptionsList(limit = 50) {
  return db
    .select({
      prescriptionId: prescription.id,
      encounterId: prescription.encounterId,
      drugName: prescription.drugName,
      orderedAt: prescription.orderedAt,
      patientName: patient.name,
      uhid: patient.uhid,
    })
    .from(prescription)
    .innerJoin(encounter, eq(prescription.encounterId, encounter.id))
    .innerJoin(patient, eq(encounter.patientId, patient.id))
    .where(isNull(prescription.prescribedBy))
    .orderBy(desc(prescription.orderedAt))
    .limit(limit);
}

/* ── Medical record requests ──────────────────────────────────────────────── */

export async function medicalRecordRequestList(statusFilter?: MrrStatus) {
  const now = new Date();
  const rows = await db
    .select({
      id: medicalRecordRequest.id,
      requestType: medicalRecordRequest.requestType,
      purpose: medicalRecordRequest.purpose,
      requestorName: medicalRecordRequest.requestorName,
      requestorRelationship: medicalRecordRequest.requestorRelationship,
      status: medicalRecordRequest.status,
      dueAt: medicalRecordRequest.dueAt,
      fulfilledAt: medicalRecordRequest.fulfilledAt,
      createdAt: medicalRecordRequest.createdAt,
      patientName: patient.name,
      uhid: patient.uhid,
      assignedToName: appUser.name,
      identityVerifiedAt: medicalRecordRequest.identityVerifiedAt,
    })
    .from(medicalRecordRequest)
    .innerJoin(patient, eq(medicalRecordRequest.patientId, patient.id))
    .leftJoin(appUser, eq(medicalRecordRequest.assignedTo, appUser.id))
    .where(statusFilter ? eq(medicalRecordRequest.status, statusFilter) : undefined)
    .orderBy(desc(medicalRecordRequest.createdAt));

  return rows.map((r) => ({
    ...r,
    isOverdue:
      (r.status === "pending" || r.status === "identity_verified") && r.dueAt < now,
  }));
}

export type MrrRow = Awaited<ReturnType<typeof medicalRecordRequestList>>[number];

/* ── Medical certificates ─────────────────────────────────────────────────── */

export async function medicalCertificateList(limit = 100) {
  return db
    .select({
      id: medicalCertificate.id,
      certType: medicalCertificate.certType,
      issuedAt: medicalCertificate.issuedAt,
      validFrom: medicalCertificate.validFrom,
      validUntil: medicalCertificate.validUntil,
      purpose: medicalCertificate.purpose,
      patientName: patient.name,
      uhid: patient.uhid,
      issuedByName: appUser.name,
    })
    .from(medicalCertificate)
    .innerJoin(patient, eq(medicalCertificate.patientId, patient.id))
    .innerJoin(appUser, eq(medicalCertificate.issuedBy, appUser.id))
    .orderBy(desc(medicalCertificate.issuedAt))
    .limit(limit);
}

/* ── Compliance dashboard summary ─────────────────────────────────────────── */

export async function nmcDashboardSummary() {
  const now = new Date();

  const [
    unverifiedDoctors,
    unsignedNotes,
    prescriptionExceptions,
    openMrr,
    overdueMrr,
    consentPending,
  ] = await Promise.all([
    db.select({ n: sql<number>`count(*)::int` }).from(consultant)
      .where(sql`${consultant.verificationStatus} != 'verified'`)
      .then((r) => r[0]?.n ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(clinicalNote)
      .where(eq(clinicalNote.signed, false))
      .then((r) => r[0]?.n ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(prescription)
      .where(isNull(prescription.prescribedBy))
      .then((r) => r[0]?.n ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(medicalRecordRequest)
      .where(sql`${medicalRecordRequest.status} IN ('pending','identity_verified')`)
      .then((r) => r[0]?.n ?? 0),
    db.select({ n: sql<number>`count(*)::int` }).from(medicalRecordRequest)
      .where(and(
        sql`${medicalRecordRequest.status} IN ('pending','identity_verified')`,
        lte(medicalRecordRequest.dueAt, now),
      ))
      .then((r) => r[0]?.n ?? 0),
    // generalConsent pending rows
    db.select({ n: sql<number>`count(*)::int` })
      .from(generalConsent)
      .where(eq(generalConsent.status, "pending"))
      .then((r) => r[0]?.n ?? 0).catch(() => 0),
  ]);

  return { unverifiedDoctors, unsignedNotes, prescriptionExceptions, openMrr, overdueMrr, consentPending };
}

/* ── Audit log ────────────────────────────────────────────────────────────── */

export async function nmcAuditList(limit = 50) {
  return db
    .select({
      id: nmcAuditLog.id,
      eventType: nmcAuditLog.eventType,
      entityType: nmcAuditLog.entityType,
      entityId: nmcAuditLog.entityId,
      createdAt: nmcAuditLog.createdAt,
      performedByName: appUser.name,
    })
    .from(nmcAuditLog)
    .leftJoin(appUser, eq(nmcAuditLog.performedBy, appUser.id))
    .orderBy(desc(nmcAuditLog.createdAt))
    .limit(limit);
}
