"use server";
import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { db, consultant, prescription, encounter, medicalRecordRequest, medicalCertificate, nmcAuditLog, first } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { flash } from "@/lib/flash";

async function requireAdmin() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  if (user.role !== "admin") throw new Error("Administrator only");
  return user;
}

async function requireMrd() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  if (!["mrd", "admin"].includes(user.role)) throw new Error("Medical Records or Administrator only");
  return user;
}

async function requireDoctor() {
  const user = await getCurrentUser();
  if (!user) throw new Error("Not signed in");
  if (user.role !== "doctor") throw new Error("Doctors only");
  return user;
}

async function writeAudit(
  performedBy: number,
  eventType: string,
  opts: { entityType?: string; entityId?: number; patientId?: number; details?: Record<string, unknown> } = {}
) {
  await db.insert(nmcAuditLog).values({
    eventType,
    performedBy,
    entityType: opts.entityType ?? null,
    entityId: opts.entityId ?? null,
    patientId: opts.patientId ?? null,
    encounterId: null,
    details: opts.details ?? null,
    createdAt: new Date(),
  });
}

/* ── Doctor verification ──────────────────────────────────────────────────── */

export async function verifyDoctor(data: FormData) {
  const user = await requireAdmin();
  const consultantId = parseInt(data.get("consultantId") as string, 10);
  const verificationStatus = (data.get("verificationStatus") as string)?.trim() as "pending" | "verified" | "rejected";
  const medicalCouncil = (data.get("medicalCouncil") as string)?.trim() || null;
  const regState = (data.get("regState") as string)?.trim() || null;
  const regExpiry = (data.get("regExpiry") as string)?.trim() || null;
  const verificationNotes = (data.get("verificationNotes") as string)?.trim() || null;

  if (!consultantId || !verificationStatus) {
    await flash("Consultant and verification status are required.", "error");
    return;
  }

  const now = new Date();
  await db.update(consultant).set({
    verificationStatus,
    medicalCouncil,
    regState,
    regExpiry,
    verifiedBy: user.id,
    verifiedAt: now,
    verificationNotes,
  }).where(eq(consultant.id, consultantId));

  await writeAudit(user.id, `doctor_${verificationStatus}`, {
    entityType: "consultant",
    entityId: consultantId,
    details: { verificationStatus, medicalCouncil, regState, regExpiry },
  });

  await flash(
    verificationStatus === "verified" ? "Doctor marked as verified." :
    verificationStatus === "rejected" ? "Doctor marked as rejected." : "Verification status updated."
  );
  revalidatePath("/nmc/doctors");
  revalidatePath("/nmc");
}

/* ── Medical record requests ──────────────────────────────────────────────── */

export async function createMedicalRecordRequest(data: FormData) {
  const user = await requireMrd();
  const patientId = parseInt(data.get("patientId") as string, 10);
  const requestType = (data.get("requestType") as string)?.trim();
  const purpose = (data.get("purpose") as string)?.trim();
  const requestorName = (data.get("requestorName") as string)?.trim();
  const requestorRelationship = (data.get("requestorRelationship") as string)?.trim() || null;

  if (!patientId || !requestType || !purpose || !requestorName) {
    await flash("Patient, request type, purpose and requestor name are required.", "error");
    return;
  }

  const now = new Date();
  const dueAt = new Date(now.getTime() + 72 * 60 * 60 * 1000); // 72 hours

  const [mrr] = await db.insert(medicalRecordRequest).values({
    patientId,
    requestType: requestType as "certified_copy" | "summary" | "referral_letter" | "insurance_report" | "legal_report" | "other",
    purpose,
    requestorName,
    requestorRelationship,
    status: "pending",
    dueAt,
    createdBy: user.id,
    createdAt: now,
  }).returning({ id: medicalRecordRequest.id });

  await writeAudit(user.id, "mrr_created", {
    entityType: "medical_record_request",
    entityId: mrr.id,
    patientId,
    details: { requestType, purpose, requestorName },
  });

  await flash("Medical record request created. Due within 72 hours.");
  revalidatePath("/nmc/records");
}

export async function updateMrrStatus(data: FormData) {
  const user = await requireMrd();
  const id = parseInt(data.get("id") as string, 10);
  const status = (data.get("status") as string)?.trim() as "identity_verified" | "fulfilled" | "rejected";
  const rejectedReason = (data.get("rejectedReason") as string)?.trim() || null;

  const update: Record<string, unknown> = { status };
  if (status === "identity_verified") update.identityVerifiedBy = user.id;
  if (status === "identity_verified") update.identityVerifiedAt = new Date();
  if (status === "fulfilled") update.fulfilledAt = new Date();
  if (status === "rejected") update.rejectedReason = rejectedReason;

  await db.update(medicalRecordRequest).set(update).where(eq(medicalRecordRequest.id, id));

  await writeAudit(user.id, `mrr_${status}`, {
    entityType: "medical_record_request",
    entityId: id,
    details: { status, rejectedReason },
  });

  await flash(
    status === "fulfilled" ? "Request fulfilled." :
    status === "rejected" ? "Request rejected." : "Identity verified."
  );
  revalidatePath("/nmc/records");
}

/* ── Prescription attribution ─────────────────────────────────────────────── */

export async function claimPrescription(data: FormData) {
  const user = await requireDoctor();
  const prescriptionId = parseInt(data.get("prescriptionId") as string, 10);
  if (!prescriptionId) { await flash("Invalid prescription.", "error"); return; }

  const row = await db
    .select({ patientId: encounter.patientId })
    .from(prescription)
    .innerJoin(encounter, eq(prescription.encounterId, encounter.id))
    .where(eq(prescription.id, prescriptionId))
    .then(first);

  const [updated] = await db
    .update(prescription)
    .set({ prescribedBy: user.id })
    .where(and(eq(prescription.id, prescriptionId), isNull(prescription.prescribedBy)))
    .returning({ id: prescription.id });

  if (!updated) { await flash("Prescription already attributed or not found.", "error"); return; }

  await writeAudit(user.id, "prescription_attributed", {
    entityType: "prescription",
    entityId: prescriptionId,
    patientId: row?.patientId ?? undefined,
    details: { prescribedBy: user.id },
  });

  await flash("Prescription attributed to you.");
  revalidatePath("/nmc/prescriptions");
  revalidatePath("/nmc");
}

/* ── Medical certificates ─────────────────────────────────────────────────── */

export async function issueMedicalCertificate(data: FormData) {
  const user = await requireDoctor();
  const patientId = parseInt(data.get("patientId") as string, 10);
  const encounterId = data.get("encounterId") ? parseInt(data.get("encounterId") as string, 10) : null;
  const certType = (data.get("certType") as string)?.trim();
  const validFrom = (data.get("validFrom") as string)?.trim();
  const validUntil = (data.get("validUntil") as string)?.trim() || null;
  const purpose = (data.get("purpose") as string)?.trim() || null;
  const notes = (data.get("notes") as string)?.trim() || null;

  if (!patientId || !certType || !validFrom) {
    await flash("Patient, certificate type and valid-from date are required.", "error");
    return;
  }

  const now = new Date();
  const [cert] = await db.insert(medicalCertificate).values({
    patientId,
    encounterId,
    certType: certType as "fitness_certificate" | "sick_leave_certificate" | "disability_certificate" | "birth_certificate" | "death_certificate" | "medico_legal_certificate" | "other",
    issuedBy: user.id,
    issuedAt: now,
    validFrom,
    validUntil,
    purpose,
    notes,
    createdAt: now,
  }).returning({ id: medicalCertificate.id });

  await writeAudit(user.id, "certificate_issued", {
    entityType: "medical_certificate",
    entityId: cert.id,
    patientId,
    details: { certType, validFrom, validUntil },
  });

  await flash("Medical certificate issued.");
  revalidatePath("/nmc/certificates");
}
