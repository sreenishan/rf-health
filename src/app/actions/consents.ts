"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import {
  admission,
  appUser,
  auditLog,
  consentEvent,
  db,
  encounter,
  first,
  generalConsent,
  one,
  patient,
  procedureConsent,
  reportDeliveryConsent,
  surgery,
  valuablesDeclaration,
  valuablesItem,
} from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { authorize } from "@/lib/auth";
import { REPORT_DELIVERY_PRINT_ROLES, VALUABLES_CUSTODIAN_ROLES, VALUABLES_PRINT_ROLES, canViewProcedureConsents } from "@/lib/access";
import { flash } from "@/lib/flash";
import { AlreadySubmitted, alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { parseId } from "@/lib/ids";
import { patientIdByUhid } from "@/app/(app)/consents/_lib/dashboard";
import { fmtDateTime } from "@/lib/utils";
import {
  CONSENT_MESSAGES,
  FULL_SCOPE,
  GENERAL_CONSENT,
  GUARDIAN_REASON_LABEL,
  LIVE_STATUSES,
  NO_SCOPE,
  PROCEDURE_CONSENT_ACK,
  PROCEDURE_MESSAGES,
  SIGNER_LABEL,
  STATUS_LABEL,
  canReconsent,
  canRecordDecision,
  canRecordProcedureDecision,
  canRevoke,
  canRevokeProcedure,
  canSignProcedure,
  canTransition,
  decisionInput,
  effectiveStatus,
  firstError,
  generalConsentNo,
  isProcedureSigner,
  procedureChanged,
  procedureConsentNo,
  procedureContentInput,
  procedureDecisionInput,
  procedureReplaceable,
  procedureShownStatus,
  PROCEDURE_STATUS_LABEL,
  sameProcedure,
  supersedesOnReconsent,
  surgeryConsentRefusal,
  validateDecision,
  validateProcedureContent,
  validateProcedureDecision,
  validateRevocation,
  DISPOSITION_LABEL,
  VALUABLES_ACK,
  VALUABLES_MESSAGES,
  VALUABLES_SIGNER_LABEL,
  VALUABLES_STATUS_LABEL,
  allCustodyReturned,
  canReturnItem,
  canVoidValuables,
  itemLine,
  validateReturn,
  validateValuables,
  validateVoid,
  valuablesInput,
  valuablesNo,
  DELIVERY_METHOD_LABEL,
  DELIVERY_SCOPE_LABEL,
  DELIVERY_STATUS_LABEL,
  REPORT_DELIVERY_CONSENT,
  REPORT_DELIVERY_MESSAGES,
  canRevokeDelivery,
  reportDeliveryInput,
  reportDeliveryNo,
  scopesOverlap,
  validateDeliveryRevocation,
  validateReportDelivery,
  DASHBOARD_MESSAGES,
  dashboardHref,
  parseDashboardFilters,
} from "@/lib/consents";

/**
 * Consents. General consent (Phase 2 of the consents plan; owner decisions OD-2, OD-3,
 * OD-7, OD-13, OD-19 to OD-21, 31 Oct 2026). The front desk, doctors and
 * nurses create a pending consent, record the patient's (or guardian's)
 * decision on the signed paper form, revoke it, and start a new one in place
 * of a declined, revoked or expired one. The administrator is refused all four
 * (CLINICAL_ACTIONS, OD-2b). Printing a consent form is logged (OD-13) by
 * recordConsentPrinted, which the print page's Print button calls; opening the
 * print page writes nothing.
 *
 * Every write follows one shape: the role check first; the form read and
 * validated (refused back to the form with a message); then one transaction
 * that locks the consent row (FOR UPDATE), checks the status the form was
 * opened on and the patient it was opened for, claims the form's one-time
 * token, writes the row, its consent_event and its audit_log row together.
 * Nothing is ever deleted: a revocation or a re-consent is a new status or a
 * new row, with its history.
 *
 * Procedure consent (Phase 3, OD-10, OD-11, B5), further down: a
 * doctor writes it for one surgery and signs it; a doctor or a nurse records
 * the patient's signature and the witness; a doctor revokes it. Every write
 * re-reads the surgery and checks it is the posted patient's.
 *
 * Valuables declaration (Phase 4, B5), at the end of this file: the front desk
 * or a nurse records the list with the signed receipt and returns an item in
 * the hospital's custody; a nurse voids a declaration recorded in error. Its
 * history is the audit log (there is no consent_event for it).
 *
 * Report delivery consent (Phase 7, OD-6, B5, B9), after it: the front desk or
 * a doctor records how the patient agrees to receive laboratory and imaging
 * reports, and revokes it. Collect in person is the only method accepted;
 * nothing is ever sent. Its history is the audit log too.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const tab = (patientId: number) => `/patients/${patientId}?tab=consents`;
const detail = (consentId: number) => `/consents/general/${consentId}`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function revalidateConsent(patientId: number, consentId?: number) {
  revalidatePath(`/patients/${patientId}`);
  if (consentId) revalidatePath(detail(consentId));
}

/** The consent row, locked for the move, with the fields the actions compare. */
async function lockConsent(tx: Tx, consentId: number) {
  return tx
    .select({
      id: generalConsent.id,
      patientId: generalConsent.patientId,
      status: generalConsent.status,
      validUntil: generalConsent.validUntil,
      consentVersion: generalConsent.consentVersion,
      createdAt: generalConsent.createdAt,
    })
    .from(generalConsent)
    .where(eq(generalConsent.id, consentId))
    .for("update")
    .then(first);
}

/**
 * Create a pending general consent for a patient: the wording of the day,
 * nothing ticked, no signature. Refused while the patient has one pending or
 * accepted (one live consent per patient, also held by the partial unique
 * index, so two created at the same moment give one row and a message). When
 * the latest consent was declined or revoked, the new one names it
 * (supersedes_id), as a re-consent does.
 */
export async function createGeneralConsent(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "createGeneralConsent");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const sent = submissionOf(fd, "createGeneralConsent", user.id);

  let outcome: { id: number } | { refused: string; to: string };
  try {
    outcome = await sentOnce(tab(patientId), () =>
      db.transaction(async (tx): Promise<{ id: number } | { refused: string; to: string }> => {
        // The patient, under a share lock: their consents are decided against this row.
        const person = await tx.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).for("share").then(first);
        if (!person) return { refused: CONSENT_MESSAGES.notFound, to: "/patients" };
        const latest = await tx
          .select({ id: generalConsent.id, status: generalConsent.status, validUntil: generalConsent.validUntil })
          .from(generalConsent)
          .where(eq(generalConsent.patientId, patientId))
          .orderBy(desc(generalConsent.createdAt), desc(generalConsent.id))
          .limit(1)
          .for("update")
          .then(first);
        const live = await tx
          .select({ id: generalConsent.id, status: generalConsent.status, validUntil: generalConsent.validUntil })
          .from(generalConsent)
          .where(and(eq(generalConsent.patientId, patientId), inArray(generalConsent.status, [...LIVE_STATUSES])))
          .then(first);
        if (live) {
          return {
            refused: effectiveStatus(live) === "expired" ? CONSENT_MESSAGES.expiredOnFile : CONSENT_MESSAGES.alreadyOnFile,
            to: detail(live.id),
          };
        }
        await claimSubmission(tx, sent);
        const now = new Date();
        const row = await tx
          .insert(generalConsent)
          .values({
            patientId,
            createdAt: now,
            createdBy: user.id,
            consentVersion: GENERAL_CONSENT.version,
            consentText: GENERAL_CONSENT.text,
            scope: NO_SCOPE,
            status: "pending",
            supersedesId: latest && (latest.status === "declined" || latest.status === "revoked") ? latest.id : null,
          })
          .returning({ id: generalConsent.id })
          .then(one);
        await tx.insert(consentEvent).values({
          consentKind: "general",
          generalConsentId: row.id,
          event: "created",
          fromStatus: null,
          toStatus: "pending",
          detail: { version: GENERAL_CONSENT.version, supersedes: latest?.id ?? null },
          at: now,
          byUser: user.id,
        });
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "general_consent",
          entityId: row.id,
          patientId,
          action: "created",
          summary: `General consent ${generalConsentNo(row.id)} created, pending signature (wording ${GENERAL_CONSENT.version})`,
          changes: [],
          reason: null,
        });
        return { id: row.id };
      })
    );
  } catch (e) {
    // Created by someone else at the same moment: the one-live-consent index refused the second.
    if (!isUniqueViolation(e)) throw e;
    outcome = { refused: CONSENT_MESSAGES.alreadyOnFile, to: tab(patientId) };
  }
  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(outcome.to);
    await flash(outcome.refused, "error");
    redirect(outcome.to);
  }
  revalidateConsent(patientId, outcome.id);
  await flash(CONSENT_MESSAGES.created);
  redirect(detail(outcome.id));
}

/**
 * Record the decision on a pending consent, from the signed paper form:
 * accepted (every scope item ticked, who signed, a guardian's relationship and
 * reason where a guardian signed, the witness, when it was signed, the staff
 * attestation, the paper form's reference) or declined (with the reason). The
 * consent must still be pending, on the current wording, and the patient's
 * own; anything else is refused with nothing written.
 */
export async function recordGeneralConsentDecision(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "recordGeneralConsentDecision");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = detail(consentId);
  const sent = submissionOf(fd, "recordGeneralConsentDecision", user.id);

  const found = await db
    .select({ patientId: generalConsent.patientId, version: generalConsent.consentVersion, createdAt: generalConsent.createdAt, age: patient.age })
    .from(generalConsent)
    .innerJoin(patient, eq(patient.id, generalConsent.patientId))
    .where(eq(generalConsent.id, consentId))
    .then(first);
  if (!found || found.patientId !== patientId) {
    await flash(CONSENT_MESSAGES.notFound, "error");
    redirect(found ? back : tab(patientId));
  }
  const now = new Date();
  const checked = validateDecision(decisionInput(fd), {
    consentVersion: found.version,
    patientAge: found.age,
    createdAt: found.createdAt,
    now,
  });
  if (!checked.ok) {
    await flash(`Not recorded. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }
  const d = checked.value;
  const to = d.decision === "accept" ? ("accepted" as const) : ("declined" as const);

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | "stale" | "missing"> => {
      const row = await lockConsent(tx, consentId);
      if (!row || row.patientId !== patientId) return "missing";
      if (!canRecordDecision(row) || !canTransition(row.status, to)) return "stale";
      await claimSubmission(tx, sent);
      if (d.decision === "accept") {
        await tx
          .update(generalConsent)
          .set({
            status: "accepted",
            scope: FULL_SCOPE,
            signerType: d.signerType,
            signerName: d.signerName,
            guardianRelationship: d.guardianRelationship,
            guardianReason: d.guardianReason,
            patientAgeAtSigning: d.patientAgeAtSigning,
            lacksCapacity: d.lacksCapacity,
            witnessName: d.witnessName,
            signedAt: d.signedAt,
            attestedBy: user.id,
            paperFormRef: d.paperFormRef,
            validUntil: d.validUntil,
            decidedAt: now,
            decidedBy: user.id,
          })
          .where(and(eq(generalConsent.id, consentId), eq(generalConsent.status, "pending")));
      } else {
        await tx
          .update(generalConsent)
          .set({ status: "declined", declineReason: d.declineReason, decidedAt: now, decidedBy: user.id })
          .where(and(eq(generalConsent.id, consentId), eq(generalConsent.status, "pending")));
      }
      await tx.insert(consentEvent).values({
        consentKind: "general",
        generalConsentId: consentId,
        event: to,
        fromStatus: "pending",
        toStatus: to,
        reason: d.decision === "decline" ? d.declineReason : null,
        detail:
          d.decision === "accept"
            ? {
                signerType: d.signerType,
                guardianReason: d.guardianReason,
                patientAgeAtSigning: d.patientAgeAtSigning,
                lacksCapacity: d.lacksCapacity,
                signedAt: d.signedAt.toISOString(),
                paperFormRef: d.paperFormRef,
              }
            : null,
        at: now,
        byUser: user.id,
      });
      const signer =
        d.decision === "accept"
          ? `${SIGNER_LABEL[d.signerType]} ${d.signerName}${d.guardianRelationship ? ` (${d.guardianRelationship}${d.guardianReason ? `, ${GUARDIAN_REASON_LABEL[d.guardianReason]}` : ""})` : ""}`
          : "";
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "general_consent",
        entityId: consentId,
        patientId,
        action: to,
        summary:
          d.decision === "accept"
            ? `General consent ${generalConsentNo(consentId)} accepted: signed by ${signer} on ${fmtDateTime(d.signedAt)}, witnessed by ${d.witnessName}`
            : `General consent ${generalConsentNo(consentId)} declined`,
        changes: [{ field: "Status", from: STATUS_LABEL.pending, to: STATUS_LABEL[to] }],
        reason: d.decision === "decline" ? d.declineReason : null,
      });
      return "done";
    })
  );

  if (outcome !== "done") {
    // The same form sent again after it was recorded: "Already recorded", not a conflict.
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome === "missing" ? CONSENT_MESSAGES.notFound : CONSENT_MESSAGES.stale, "error");
    redirect(back);
  }
  revalidateConsent(patientId, consentId);
  await flash(to === "accepted" ? CONSENT_MESSAGES.accepted : CONSENT_MESSAGES.declined);
  redirect(back);
}

/**
 * Revoke an accepted consent that is still valid, with the reason and the name
 * of the person revoking it (OD-21: recorded and shown only; it applies from
 * now, care already given stands and no record is deleted or hidden).
 */
export async function revokeGeneralConsent(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "revokeGeneralConsent");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = detail(consentId);
  const sent = submissionOf(fd, "revokeGeneralConsent", user.id);
  const reason = str(fd, "revokeReason");
  const signerName = str(fd, "revocationSignerName");
  const checked = validateRevocation({ reason, signerName });
  if (!checked.ok) {
    await flash(`Not revoked. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }

  const now = new Date();
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | "stale" | "missing"> => {
      const row = await lockConsent(tx, consentId);
      if (!row || row.patientId !== patientId) return "missing";
      if (!canRevoke(row, now) || !canTransition(row.status, "revoked")) return "stale";
      await claimSubmission(tx, sent);
      await tx
        .update(generalConsent)
        .set({ status: "revoked", revokedAt: now, revokedBy: user.id, revokeReason: reason, revocationSignerName: signerName })
        .where(and(eq(generalConsent.id, consentId), eq(generalConsent.status, "accepted")));
      await tx.insert(consentEvent).values({
        consentKind: "general",
        generalConsentId: consentId,
        event: "revoked",
        fromStatus: "accepted",
        toStatus: "revoked",
        reason,
        detail: { revocationSignerName: signerName },
        at: now,
        byUser: user.id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "general_consent",
        entityId: consentId,
        patientId,
        action: "revoked",
        summary: `General consent ${generalConsentNo(consentId)} revoked at the request of ${signerName}`,
        changes: [{ field: "Status", from: STATUS_LABEL.accepted, to: STATUS_LABEL.revoked }],
        reason,
      });
      return "done";
    })
  );

  if (outcome !== "done") {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome === "missing" ? CONSENT_MESSAGES.notFound : CONSENT_MESSAGES.stale, "error");
    redirect(back);
  }
  revalidateConsent(patientId, consentId);
  await flash(CONSENT_MESSAGES.revoked);
  redirect(back);
}

/**
 * Start a new pending consent in place of one that was declined, revoked or
 * has expired (or is pending on a wording since replaced). In one
 * transaction: the old row locked; when it still holds the one-live-consent
 * index (expired, or pending on an old wording) it is set to superseded, with
 * its event; then the new pending row names it (supersedes_id, unique, so two
 * re-consents at once give one new row and a message).
 */
export async function reconsentGeneral(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "reconsentGeneral");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = detail(consentId);
  const sent = submissionOf(fd, "reconsentGeneral", user.id);
  const now = new Date();

  let outcome: { id: number } | "stale" | "missing" | "taken";
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<{ id: number } | "stale" | "missing" | "taken"> => {
        const old = await lockConsent(tx, consentId);
        if (!old || old.patientId !== patientId) return "missing";
        if (!canReconsent(old, now)) return "stale";
        const successor = await tx
          .select({ id: generalConsent.id })
          .from(generalConsent)
          .where(eq(generalConsent.supersedesId, consentId))
          .then(first);
        if (successor) return "taken";
        // Every refusal before the one-time token is claimed.
        if (supersedesOnReconsent(old) && !canTransition(old.status, "superseded")) return "stale";
        await claimSubmission(tx, sent);
        const was = effectiveStatus(old, now);
        if (supersedesOnReconsent(old)) {
          await tx
            .update(generalConsent)
            .set({ status: "superseded" })
            .where(and(eq(generalConsent.id, consentId), eq(generalConsent.status, old.status)));
          await tx.insert(consentEvent).values({
            consentKind: "general",
            generalConsentId: consentId,
            event: "superseded",
            fromStatus: old.status,
            toStatus: "superseded",
            reason: was === "expired" ? "Expired; replaced by a new consent" : "Wording replaced; replaced by a new consent",
            detail: null,
            at: now,
            byUser: user.id,
          });
        }
        const row = await tx
          .insert(generalConsent)
          .values({
            patientId,
            createdAt: now,
            createdBy: user.id,
            consentVersion: GENERAL_CONSENT.version,
            consentText: GENERAL_CONSENT.text,
            scope: NO_SCOPE,
            status: "pending",
            supersedesId: consentId,
          })
          .returning({ id: generalConsent.id })
          .then(one);
        await tx.insert(consentEvent).values({
          consentKind: "general",
          generalConsentId: row.id,
          event: "created",
          fromStatus: null,
          toStatus: "pending",
          detail: { version: GENERAL_CONSENT.version, supersedes: consentId },
          at: now,
          byUser: user.id,
        });
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "general_consent",
          entityId: row.id,
          patientId,
          action: "reconsented",
          summary: `General consent ${generalConsentNo(row.id)} created, pending signature, in place of ${generalConsentNo(consentId)} (${STATUS_LABEL[was]})`,
          changes: supersedesOnReconsent(old) ? [{ field: `Status of ${generalConsentNo(consentId)}`, from: STATUS_LABEL[was], to: STATUS_LABEL.superseded }] : [],
          reason: null,
        });
        return { id: row.id };
      })
    );
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    outcome = "taken";
  }

  if (outcome === "missing" || outcome === "stale" || outcome === "taken") {
    // This very form, sent again after it made the new consent: say so, not a refusal.
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(
      outcome === "missing" ? CONSENT_MESSAGES.notFound : outcome === "taken" ? CONSENT_MESSAGES.alreadyOnFile : CONSENT_MESSAGES.notReconsentable,
      "error"
    );
    redirect(back);
  }
  revalidateConsent(patientId, consentId);
  revalidatePath(detail(outcome.id));
  await flash(CONSENT_MESSAGES.reconsented);
  redirect(detail(outcome.id));
}

/**
 * A consent form was printed (OD-13): called by the Print button on the print
 * page, just before the browser's print dialog, never by opening the page (a
 * GET writes nothing; a prefetch or a refresh is not a print). One
 * consent_event "printed" (its status unchanged) and one audit row. Writes
 * nothing for a consent that does not exist, nor for a procedure consent a
 * role may not view (the front desk, B5). A valuables receipt (Phase 4,
 * kind "valuables") is logged in the audit log only, for the roles that print
 * one (VALUABLES_PRINT_ROLES); a report delivery consent (Phase 7, kind
 * "report_delivery") likewise, for REPORT_DELIVERY_PRINT_ROLES. Each click
 * carries its own token, so a request
 * sent again by the network is logged once.
 */
export async function recordConsentPrinted(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse", "mrd"]);
  const consentId = parseId(str(fd, "consentId"));
  const kind = str(fd, "kind");
  if (!consentId || (kind !== "general" && kind !== "procedure" && kind !== "valuables" && kind !== "report_delivery")) return;
  if (kind === "procedure" && !canViewProcedureConsents(user.role)) return;
  // A valuables receipt (Phase 4): logged for the roles that print one (B5), in the audit log only.
  if (kind === "valuables" && !(VALUABLES_PRINT_ROLES as readonly string[]).includes(user.role)) return;
  // A report delivery consent (Phase 7): logged for the roles that print one (B5), in the audit log only.
  if (kind === "report_delivery" && !(REPORT_DELIVERY_PRINT_ROLES as readonly string[]).includes(user.role)) return;
  const sent = submissionOf(fd, "recordConsentPrinted", user.id);
  try {
    await db.transaction(async (tx) => {
      const now = new Date();
      if (kind === "general") {
        const row = await tx
          .select({ id: generalConsent.id, patientId: generalConsent.patientId, status: generalConsent.status, validUntil: generalConsent.validUntil })
          .from(generalConsent)
          .where(eq(generalConsent.id, consentId))
          .for("share")
          .then(first);
        if (!row) return;
        await claimSubmission(tx, sent);
        const shown = effectiveStatus(row, now);
        await tx.insert(consentEvent).values({
          consentKind: "general",
          generalConsentId: consentId,
          event: "printed",
          fromStatus: row.status,
          toStatus: row.status,
          detail: { printedAs: shown },
          at: now,
          byUser: user.id,
        });
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "general_consent",
          entityId: consentId,
          patientId: row.patientId,
          action: "printed",
          summary: `General consent ${generalConsentNo(consentId)} printed (${STATUS_LABEL[shown]})`,
          changes: [],
          reason: null,
        });
        return;
      }
      if (kind === "valuables") {
        const row = await tx
          .select({ id: valuablesDeclaration.id, patientId: valuablesDeclaration.patientId, status: valuablesDeclaration.status })
          .from(valuablesDeclaration)
          .where(eq(valuablesDeclaration.id, consentId))
          .for("share")
          .then(first);
        if (!row) return;
        await claimSubmission(tx, sent);
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "valuables_declaration",
          entityId: consentId,
          patientId: row.patientId,
          action: "printed",
          summary: `Valuables receipt ${valuablesNo(consentId)} printed (${VALUABLES_STATUS_LABEL[row.status]})`,
          changes: [],
          reason: null,
        });
        return;
      }
      if (kind === "report_delivery") {
        const row = await tx
          .select({ id: reportDeliveryConsent.id, patientId: reportDeliveryConsent.patientId, status: reportDeliveryConsent.status })
          .from(reportDeliveryConsent)
          .where(eq(reportDeliveryConsent.id, consentId))
          .for("share")
          .then(first);
        if (!row) return;
        await claimSubmission(tx, sent);
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "report_delivery_consent",
          entityId: consentId,
          patientId: row.patientId,
          action: "printed",
          summary: `Report delivery consent ${reportDeliveryNo(consentId)} printed (${DELIVERY_STATUS_LABEL[row.status]})`,
          changes: [],
          reason: null,
        });
        return;
      }
      const row = await tx
        .select({
          id: procedureConsent.id,
          patientId: procedureConsent.patientId,
          status: procedureConsent.status,
          validUntil: procedureConsent.validUntil,
          sStatus: surgery.status,
          sProcedure: surgery.procedureName,
        })
        .from(procedureConsent)
        .innerJoin(surgery, eq(surgery.id, procedureConsent.surgeryId))
        .where(eq(procedureConsent.id, consentId))
        .for("share", { of: procedureConsent })
        .then(first);
      if (!row) return;
      await claimSubmission(tx, sent);
      const shown = procedureShownStatus(row, { status: row.sStatus, procedureName: row.sProcedure }, now);
      await tx.insert(consentEvent).values({
        consentKind: "procedure",
        procedureConsentId: consentId,
        event: "printed",
        fromStatus: row.status,
        toStatus: row.status,
        detail: { printedAs: shown },
        at: now,
        byUser: user.id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "procedure_consent",
        entityId: consentId,
        patientId: row.patientId,
        action: "printed",
        summary: `Procedure consent ${procedureConsentNo(consentId)} printed (${PROCEDURE_STATUS_LABEL[shown]})`,
        changes: [],
        reason: null,
      });
    });
  } catch (e) {
    // The same click sent twice: logged once already.
    if (!(e instanceof AlreadySubmitted)) throw e;
  }
}

/* ── Procedure consent (Phase 3; OD-10, OD-11, B5) ──────────────────────── */

const pcDetail = (consentId: number) => `/consents/procedure/${consentId}`;
const pcNew = (patientId: number, surgeryId: number) => `/patients/${patientId}/consents/procedure/new?surgery=${surgeryId}`;

function revalidateProcedure(patientId: number, surgeryId: number, consentId?: number) {
  revalidatePath(`/patients/${patientId}`);
  revalidatePath(`/surgeries/${surgeryId}`);
  if (consentId) revalidatePath(pcDetail(consentId));
}

/** The procedure consent, locked for the move, and its surgery (share-locked), with what the actions compare. */
async function lockProcedure(tx: Tx, consentId: number) {
  const row = await tx
    .select({
      id: procedureConsent.id,
      patientId: procedureConsent.patientId,
      surgeryId: procedureConsent.surgeryId,
      status: procedureConsent.status,
      validUntil: procedureConsent.validUntil,
      consentVersion: procedureConsent.consentVersion,
      procedureName: procedureConsent.procedureName,
      doctorUserId: procedureConsent.doctorUserId,
      doctorSignedAt: procedureConsent.doctorSignedAt,
      createdAt: procedureConsent.createdAt,
    })
    .from(procedureConsent)
    .where(eq(procedureConsent.id, consentId))
    .for("update")
    .then(first);
  if (!row) return undefined;
  const s = await tx
    .select({ patientId: surgery.patientId, status: surgery.status, procedureName: surgery.procedureName, surgeonId: surgery.surgeonId })
    .from(surgery)
    .where(eq(surgery.id, row.surgeryId))
    .for("share")
    .then(first);
  if (!s) return undefined;
  return { row, surgery: s };
}

/**
 * A doctor writes a procedure consent for one surgery of the patient (OD-11):
 * the purpose, the expected benefits, the risks and the alternatives (each
 * required), the patient's questions and the answers given. Refused for a
 * surgery that is not this patient's, one that is cancelled, completed or
 * found not fit, a procedure that changed since the form was opened, and a
 * doctor login without a consultant. When the surgery's latest consent no
 * longer covers it (declined, revoked, expired, or written for a procedure
 * since changed) the new one replaces it: a live one is set superseded first,
 * and the new row names it (supersedes_id). A live consent that still covers
 * the surgery stands, and nothing is created ("already on file"; the
 * one-live-consent-per-surgery index gives the same answer to two doctors at
 * the same moment). The clinical text is never edited afterwards.
 */
export async function createProcedureConsent(fd: FormData) {
  const user = await authorize(["doctor"], "createProcedureConsent");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const surgeryId = parseId(str(fd, "surgeryId"));
  if (!surgeryId) {
    // A post without a surgery (a general consent cannot stand in for one): nothing is created.
    await flash(PROCEDURE_MESSAGES.surgeryNotFound, "error");
    redirect(tab(patientId));
  }
  const form = pcNew(patientId, surgeryId);
  if (!user.consultantId) {
    await flash(PROCEDURE_MESSAGES.noConsultant, "error");
    redirect(form);
  }
  const input = procedureContentInput(fd);
  const checked = validateProcedureContent(input);
  if (!checked.ok) {
    await flash(`Not created. ${firstError(checked.errors)}`, "error");
    redirect(form);
  }
  const sent = submissionOf(fd, "createProcedureConsent", user.id);
  const now = new Date();

  let outcome: { id: number } | { refused: string; to: string };
  try {
    outcome = await sentOnce(form, () =>
      db.transaction(async (tx): Promise<{ id: number } | { refused: string; to: string }> => {
        // The surgery, under a share lock: the consent is written against this row.
        const s = await tx
          .select({ id: surgery.id, patientId: surgery.patientId, encounterId: surgery.encounterId, status: surgery.status, procedureName: surgery.procedureName })
          .from(surgery)
          .where(eq(surgery.id, surgeryId))
          .for("share")
          .then(first);
        if (!s || s.patientId !== patientId) return { refused: PROCEDURE_MESSAGES.surgeryNotFound, to: tab(patientId) };
        const closed = surgeryConsentRefusal(s);
        if (closed) return { refused: closed, to: form };
        if (!sameProcedure(input.procedureName, s.procedureName)) return { refused: PROCEDURE_MESSAGES.procedureChangedOnForm, to: form };
        const latest = await tx
          .select({
            id: procedureConsent.id,
            status: procedureConsent.status,
            validUntil: procedureConsent.validUntil,
            consentVersion: procedureConsent.consentVersion,
            procedureName: procedureConsent.procedureName,
          })
          .from(procedureConsent)
          .where(eq(procedureConsent.surgeryId, surgeryId))
          .orderBy(desc(procedureConsent.createdAt), desc(procedureConsent.id))
          .limit(1)
          .for("update")
          .then(first);
        if (latest && !procedureReplaceable(latest, s, now)) return { refused: PROCEDURE_MESSAGES.alreadyOnFile, to: pcDetail(latest.id) };
        // Every refusal before the one-time token is claimed.
        if (latest && supersedesOnReconsent(latest) && !canTransition(latest.status, "superseded")) {
          return { refused: PROCEDURE_MESSAGES.stale, to: pcDetail(latest.id) };
        }
        await claimSubmission(tx, sent);

        const replaces = latest ? { id: latest.id, was: effectiveStatus(latest, now), changed: procedureChanged(latest, s) } : null;
        if (latest && supersedesOnReconsent(latest)) {
          await tx
            .update(procedureConsent)
            .set({ status: "superseded" })
            .where(and(eq(procedureConsent.id, latest.id), eq(procedureConsent.status, latest.status)));
          await tx.insert(consentEvent).values({
            consentKind: "procedure",
            procedureConsentId: latest.id,
            event: "superseded",
            fromStatus: latest.status,
            toStatus: "superseded",
            reason: replaces?.changed
              ? `Procedure changed to "${s.procedureName}"; replaced by a new consent`
              : replaces?.was === "expired"
                ? "Expired; replaced by a new consent"
                : "Wording replaced; replaced by a new consent",
            detail: null,
            at: now,
            byUser: user.id,
          });
        }
        const row = await tx
          .insert(procedureConsent)
          .values({
            patientId,
            encounterId: s.encounterId,
            createdAt: now,
            createdBy: user.id,
            surgeryId,
            procedureName: s.procedureName,
            purpose: input.purpose,
            benefits: input.benefits,
            risks: input.risks,
            alternatives: input.alternatives,
            patientQuestions: input.patientQuestions || null,
            answersGiven: input.answersGiven || null,
            consentVersion: PROCEDURE_CONSENT_ACK.version,
            consentText: PROCEDURE_CONSENT_ACK.text,
            doctorUserId: user.id,
            status: "pending",
            supersedesId: latest?.id ?? null,
          })
          .returning({ id: procedureConsent.id })
          .then(one);
        await tx.insert(consentEvent).values({
          consentKind: "procedure",
          procedureConsentId: row.id,
          event: "created",
          fromStatus: null,
          toStatus: "pending",
          detail: { version: PROCEDURE_CONSENT_ACK.version, surgeryId, supersedes: latest?.id ?? null },
          at: now,
          byUser: user.id,
        });
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "procedure_consent",
          entityId: row.id,
          patientId,
          action: replaces ? "reconsented" : "created",
          summary:
            `Procedure consent ${procedureConsentNo(row.id)} for ${s.procedureName} (surgery #${surgeryId}) created, pending signatures (wording ${PROCEDURE_CONSENT_ACK.version})` +
            (replaces ? `, in place of ${procedureConsentNo(replaces.id)} (${replaces.changed ? "procedure changed" : STATUS_LABEL[replaces.was]})` : ""),
          changes:
            latest && supersedesOnReconsent(latest)
              ? [{ field: `Status of ${procedureConsentNo(latest.id)}`, from: STATUS_LABEL[replaces!.was], to: STATUS_LABEL.superseded }]
              : [],
          reason: null,
        });
        return { id: row.id };
      })
    );
  } catch (e) {
    // Written by another doctor at the same moment: the one-live-consent-per-surgery index refused the second.
    if (!isUniqueViolation(e)) throw e;
    outcome = { refused: PROCEDURE_MESSAGES.alreadyOnFile, to: form };
  }
  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(outcome.to);
    await flash(outcome.refused, "error");
    redirect(outcome.to);
  }
  revalidateProcedure(patientId, surgeryId, outcome.id);
  await flash(PROCEDURE_MESSAGES.created);
  redirect(pcDetail(outcome.id));
}

/**
 * The doctor signs the consent (their login, consultant name and
 * registration number, as SignatureBlock prints them), confirming they
 * explained the procedure to the patient. Only the doctor who wrote it or the
 * surgery's surgeon; only while it is pending, unsigned, on the current
 * wording and procedure, and the surgery is still open. The patient's
 * acceptance is recorded only after this.
 */
export async function signProcedureConsent(fd: FormData) {
  const user = await authorize(["doctor"], "signProcedureConsent");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = pcDetail(consentId);
  if (str(fd, "explainedByMe") !== "on") {
    await flash("Not signed. Confirm that you explained the procedure, its risks and the alternatives to the patient.", "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "signProcedureConsent", user.id);
  const now = new Date();

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<{ done: number } | { refused: string }> => {
      const locked = await lockProcedure(tx, consentId);
      if (!locked || locked.row.patientId !== patientId || locked.surgery.patientId !== patientId) return { refused: PROCEDURE_MESSAGES.notFound };
      const { row, surgery: s } = locked;
      if (!isProcedureSigner(user, row, s)) return { refused: PROCEDURE_MESSAGES.notSigner };
      if (!canSignProcedure(row, s)) return { refused: surgeryConsentRefusal(s) ?? PROCEDURE_MESSAGES.stale };
      await claimSubmission(tx, sent);
      await tx
        .update(procedureConsent)
        .set({ doctorSignedAt: now })
        .where(and(eq(procedureConsent.id, consentId), eq(procedureConsent.status, "pending"), isNull(procedureConsent.doctorSignedAt)));
      await tx.insert(consentEvent).values({
        consentKind: "procedure",
        procedureConsentId: consentId,
        event: "signed",
        fromStatus: "pending",
        toStatus: "pending",
        reason: null,
        detail: { signedBy: "doctor", consultantId: user.consultantId },
        at: now,
        byUser: user.id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "procedure_consent",
        entityId: consentId,
        patientId,
        action: "signed",
        summary: `Procedure consent ${procedureConsentNo(consentId)} signed by the doctor, ${user.name}`,
        changes: [],
        reason: null,
      });
      return { done: row.surgeryId };
    })
  );
  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome.refused, "error");
    redirect(back);
  }
  revalidateProcedure(patientId, outcome.done, consentId);
  await flash(PROCEDURE_MESSAGES.signed);
  redirect(back);
}

/**
 * Record the patient's (or guardian's) decision on a pending procedure
 * consent, from the signed paper form (a doctor or a nurse, B5): accepted
 * (the doctor has signed first; the explanation confirmed; who signed, the
 * witness, when, an interpreter if one was used, the staff attestation) or
 * declined (with the reason). Refused when the surgery is cancelled, completed
 * or not fit, or its procedure has changed since the consent was written.
 */
export async function recordProcedureConsentDecision(fd: FormData) {
  const user = await authorize(["doctor", "nurse"], "recordProcedureConsentDecision");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = pcDetail(consentId);
  const sent = submissionOf(fd, "recordProcedureConsentDecision", user.id);

  const found = await db
    .select({ patientId: procedureConsent.patientId, version: procedureConsent.consentVersion, createdAt: procedureConsent.createdAt, age: patient.age })
    .from(procedureConsent)
    .innerJoin(patient, eq(patient.id, procedureConsent.patientId))
    .where(eq(procedureConsent.id, consentId))
    .then(first);
  if (!found || found.patientId !== patientId) {
    await flash(PROCEDURE_MESSAGES.notFound, "error");
    redirect(found ? back : tab(patientId));
  }
  const now = new Date();
  const checked = validateProcedureDecision(procedureDecisionInput(fd), {
    consentVersion: found.version,
    patientAge: found.age,
    createdAt: found.createdAt,
    now,
  });
  if (!checked.ok) {
    await flash(`Not recorded. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }
  const d = checked.value;
  const to = d.decision === "accept" ? ("accepted" as const) : ("declined" as const);

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<{ done: number } | { refused: string }> => {
      const locked = await lockProcedure(tx, consentId);
      if (!locked || locked.row.patientId !== patientId || locked.surgery.patientId !== patientId) return { refused: PROCEDURE_MESSAGES.notFound };
      const { row, surgery: s } = locked;
      if (!canRecordProcedureDecision(row, s) || !canTransition(row.status, to)) {
        return {
          refused:
            row.status === "pending" && procedureChanged(row, s)
              ? `${PROCEDURE_MESSAGES.procedureChanged}. Nothing was recorded.`
              : row.status === "pending"
                ? (surgeryConsentRefusal(s) ?? PROCEDURE_MESSAGES.stale)
                : PROCEDURE_MESSAGES.stale,
        };
      }
      if (d.decision === "accept" && !row.doctorSignedAt) return { refused: PROCEDURE_MESSAGES.doctorNotSigned };
      await claimSubmission(tx, sent);
      if (d.decision === "accept") {
        await tx
          .update(procedureConsent)
          .set({
            status: "accepted",
            signerType: d.signerType,
            signerName: d.signerName,
            guardianRelationship: d.guardianRelationship,
            guardianReason: d.guardianReason,
            patientAgeAtSigning: d.patientAgeAtSigning,
            lacksCapacity: d.lacksCapacity,
            witnessName: d.witnessName,
            interpreterName: d.interpreterName,
            signedAt: d.signedAt,
            attestedBy: user.id,
            paperFormRef: d.paperFormRef,
            validUntil: d.validUntil,
            decidedAt: now,
            decidedBy: user.id,
          })
          .where(and(eq(procedureConsent.id, consentId), eq(procedureConsent.status, "pending")));
      } else {
        await tx
          .update(procedureConsent)
          .set({ status: "declined", declineReason: d.declineReason, decidedAt: now, decidedBy: user.id })
          .where(and(eq(procedureConsent.id, consentId), eq(procedureConsent.status, "pending")));
      }
      await tx.insert(consentEvent).values({
        consentKind: "procedure",
        procedureConsentId: consentId,
        event: to,
        fromStatus: "pending",
        toStatus: to,
        reason: d.decision === "decline" ? d.declineReason : null,
        detail:
          d.decision === "accept"
            ? {
                signerType: d.signerType,
                guardianReason: d.guardianReason,
                patientAgeAtSigning: d.patientAgeAtSigning,
                lacksCapacity: d.lacksCapacity,
                signedAt: d.signedAt.toISOString(),
                paperFormRef: d.paperFormRef,
                interpreter: d.interpreterName !== null,
              }
            : null,
        at: now,
        byUser: user.id,
      });
      const signer =
        d.decision === "accept"
          ? `${SIGNER_LABEL[d.signerType]} ${d.signerName}${d.guardianRelationship ? ` (${d.guardianRelationship}${d.guardianReason ? `, ${GUARDIAN_REASON_LABEL[d.guardianReason]}` : ""})` : ""}`
          : "";
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "procedure_consent",
        entityId: consentId,
        patientId,
        action: to,
        summary:
          d.decision === "accept"
            ? `Procedure consent ${procedureConsentNo(consentId)} accepted: signed by ${signer} on ${fmtDateTime(d.signedAt)}, witnessed by ${d.witnessName}`
            : `Procedure consent ${procedureConsentNo(consentId)} declined`,
        changes: [{ field: "Status", from: STATUS_LABEL.pending, to: STATUS_LABEL[to] }],
        reason: d.decision === "decline" ? d.declineReason : null,
      });
      return { done: row.surgeryId };
    })
  );

  if ("refused" in outcome) {
    // The same form sent again after it was recorded: "Already recorded", not a conflict.
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome.refused, "error");
    redirect(back);
  }
  revalidateProcedure(patientId, outcome.done, consentId);
  await flash(to === "accepted" ? PROCEDURE_MESSAGES.accepted : PROCEDURE_MESSAGES.declined);
  redirect(back);
}

/**
 * Revoke an accepted procedure consent before its surgery (a doctor, B5), with
 * the reason and who asked for it (OD-21: recorded and shown only; it applies
 * from now). Not once the surgery is completed or cancelled, nor once expired.
 */
export async function revokeProcedureConsent(fd: FormData) {
  const user = await authorize(["doctor"], "revokeProcedureConsent");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = pcDetail(consentId);
  const sent = submissionOf(fd, "revokeProcedureConsent", user.id);
  const reason = str(fd, "revokeReason");
  const signerName = str(fd, "revocationSignerName");
  const checked = validateRevocation({ reason, signerName });
  if (!checked.ok) {
    await flash(`Not revoked. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }

  const now = new Date();
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<{ done: number } | { refused: string }> => {
      const locked = await lockProcedure(tx, consentId);
      if (!locked || locked.row.patientId !== patientId || locked.surgery.patientId !== patientId) return { refused: PROCEDURE_MESSAGES.notFound };
      const { row, surgery: s } = locked;
      if (!canRevokeProcedure(row, s, now) || !canTransition(row.status, "revoked")) return { refused: PROCEDURE_MESSAGES.stale };
      await claimSubmission(tx, sent);
      await tx
        .update(procedureConsent)
        .set({ status: "revoked", revokedAt: now, revokedBy: user.id, revokeReason: reason, revocationSignerName: signerName })
        .where(and(eq(procedureConsent.id, consentId), eq(procedureConsent.status, "accepted")));
      await tx.insert(consentEvent).values({
        consentKind: "procedure",
        procedureConsentId: consentId,
        event: "revoked",
        fromStatus: "accepted",
        toStatus: "revoked",
        reason,
        detail: { revocationSignerName: signerName },
        at: now,
        byUser: user.id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "procedure_consent",
        entityId: consentId,
        patientId,
        action: "revoked",
        summary: `Procedure consent ${procedureConsentNo(consentId)} revoked at the request of ${signerName}`,
        changes: [{ field: "Status", from: STATUS_LABEL.accepted, to: STATUS_LABEL.revoked }],
        reason,
      });
      return { done: row.surgeryId };
    })
  );

  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome.refused, "error");
    redirect(back);
  }
  revalidateProcedure(patientId, outcome.done, consentId);
  await flash(PROCEDURE_MESSAGES.revoked);
  redirect(back);
}

/* ── Valuables declaration (Phase 4; B5) ─────────────────────────────────── */

const vdDetail = (declarationId: number) => `/valuables/${declarationId}`;
const vdNew = (patientId: number) => `/patients/${patientId}/valuables/new`;

function revalidateValuables(patientId: number, declarationId?: number) {
  revalidatePath(`/patients/${patientId}`);
  if (declarationId) revalidatePath(vdDetail(declarationId));
}

/** The declaration, locked for a return or a void, with its items (each locked too). */
async function lockValuables(tx: Tx, declarationId: number) {
  const row = await tx
    .select({ id: valuablesDeclaration.id, patientId: valuablesDeclaration.patientId, status: valuablesDeclaration.status })
    .from(valuablesDeclaration)
    .where(eq(valuablesDeclaration.id, declarationId))
    .for("update")
    .then(first);
  if (!row) return undefined;
  const items = await tx
    .select({
      id: valuablesItem.id,
      itemType: valuablesItem.itemType,
      description: valuablesItem.description,
      quantity: valuablesItem.quantity,
      disposition: valuablesItem.disposition,
      returnedAt: valuablesItem.returnedAt,
    })
    .from(valuablesItem)
    .where(eq(valuablesItem.declarationId, declarationId))
    .orderBy(valuablesItem.id)
    .for("update");
  return { row, items };
}

/**
 * Record a valuables declaration (the front desk or a nurse, B5) from the
 * checked list and the signed paper receipt: every item with its type,
 * description, quantity and who has it now (kept by the patient, handed to a
 * named relative, or in the hospital's custody under a named staff
 * custodian); who signed (the patient, a guardian, or staff on behalf of a
 * patient who cannot sign, then with two witnesses); the witness; when; the
 * staff attestation. The admission it belongs to, when the form names one,
 * must be the patient's. Items are written with the declaration, in one
 * transaction with its audit row; nothing on them is edited later.
 */
export async function recordValuables(fd: FormData) {
  const user = await authorize(["front_desk", "nurse"], "recordValuables");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const back = vdNew(patientId);
  const sent = submissionOf(fd, "recordValuables", user.id);
  const rawAdmission = str(fd, "admissionId");
  const admissionId = rawAdmission ? parseId(rawAdmission) : null;

  const person = await db.select({ id: patient.id, age: patient.age }).from(patient).where(eq(patient.id, patientId)).then(first);
  if (!person) {
    await flash(VALUABLES_MESSAGES.notFound, "error");
    redirect("/patients");
  }
  if (rawAdmission && !admissionId) {
    await flash(VALUABLES_MESSAGES.admissionNotFound, "error");
    redirect(back);
  }
  const now = new Date();
  const checked = validateValuables(valuablesInput(fd), { patientAge: person.age, now });
  if (!checked.ok) {
    await flash(`Not recorded. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }
  const v = checked.value;

  const outcome = await sentOnce(tab(patientId), () =>
    db.transaction(async (tx): Promise<{ id: number } | { refused: string; to: string }> => {
      // The patient, under a share lock: the declaration is theirs.
      const locked = await tx.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).for("share").then(first);
      if (!locked) return { refused: VALUABLES_MESSAGES.notFound, to: "/patients" };
      if (admissionId) {
        // The admission, re-read through its encounter: it must be this patient's.
        const stay = await tx
          .select({ id: admission.id, patientId: encounter.patientId })
          .from(admission)
          .innerJoin(encounter, eq(encounter.id, admission.encounterId))
          .where(eq(admission.id, admissionId))
          .for("share", { of: admission })
          .then(first);
        if (!stay || stay.patientId !== patientId) return { refused: VALUABLES_MESSAGES.admissionNotFound, to: back };
      }
      if (v.custodianUserId) {
        const custodian = await tx
          .select({ id: appUser.id, role: appUser.role, active: appUser.active })
          .from(appUser)
          .where(eq(appUser.id, v.custodianUserId))
          .for("share")
          .then(first);
        if (!custodian || !custodian.active || !(VALUABLES_CUSTODIAN_ROLES as readonly string[]).includes(custodian.role)) {
          return { refused: VALUABLES_MESSAGES.badCustodian, to: back };
        }
      }
      await claimSubmission(tx, sent);
      const row = await tx
        .insert(valuablesDeclaration)
        .values({
          patientId,
          admissionId,
          createdAt: now,
          createdBy: user.id,
          signerType: v.signerType,
          signerName: v.signerName,
          guardianRelationship: v.guardianRelationship,
          guardianReason: v.guardianReason,
          witnessName: v.witnessName,
          witness2Name: v.witness2Name,
          signedAt: v.signedAt,
          attestedBy: user.id,
          paperFormRef: v.paperFormRef,
          acknowledgementVersion: VALUABLES_ACK.version,
          acknowledgementText: VALUABLES_ACK.text,
          status: "recorded",
        })
        .returning({ id: valuablesDeclaration.id })
        .then(one);
      await tx.insert(valuablesItem).values(
        v.items.map((i) => ({
          declarationId: row.id,
          itemType: i.itemType,
          description: i.description,
          quantity: i.quantity,
          disposition: i.disposition,
          receiverName: i.receiverName,
          receiverRelationship: i.receiverRelationship,
          receiverPhone: i.receiverPhone,
          custodianUserId: i.disposition === "hospital_custody" ? v.custodianUserId : null,
        }))
      );
      const counts = (["retained_by_patient", "handed_to_relative", "hospital_custody"] as const)
        .map((d) => [d, v.items.filter((i) => i.disposition === d).length] as const)
        .filter(([, n]) => n > 0)
        .map(([d, n]) => `${n} ${DISPOSITION_LABEL[d].toLowerCase()}`);
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "valuables_declaration",
        entityId: row.id,
        patientId,
        action: "created",
        summary: `Valuables declaration ${valuablesNo(row.id)} recorded: ${v.items.length} item${v.items.length === 1 ? "" : "s"} (${counts.join(", ")}), signed by ${VALUABLES_SIGNER_LABEL[v.signerType]} ${v.signerName} on ${fmtDateTime(v.signedAt)}, witnessed by ${v.witnessName}${v.witness2Name ? ` and ${v.witness2Name}` : ""}`,
        changes: v.items.map((i, n) => ({ field: `Item ${n + 1}`, from: null, to: `${itemLine(i)} (${DISPOSITION_LABEL[i.disposition]})` })),
        reason: null,
      });
      return { id: row.id };
    })
  );

  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(tab(patientId));
    await flash(outcome.refused, "error");
    redirect(outcome.to);
  }
  revalidateValuables(patientId, outcome.id);
  await flash(VALUABLES_MESSAGES.recorded);
  redirect(vdDetail(outcome.id));
}

/**
 * Return an item kept in the hospital's custody (the front desk or a nurse,
 * B5), to the person named, with the staff confirmation. Only an item in
 * custody, not yet returned, on a declaration that stands; once every item
 * in custody is back, the declaration reads "All returned".
 */
export async function returnValuablesItem(fd: FormData) {
  const user = await authorize(["front_desk", "nurse"], "returnValuablesItem");
  const declarationId = parseId(str(fd, "declarationId"));
  const itemId = parseId(str(fd, "itemId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!declarationId || !itemId || !patientId) redirect("/patients");
  const back = vdDetail(declarationId);
  const sent = submissionOf(fd, "returnValuablesItem", user.id);
  const returnedTo = str(fd, "returnedTo");
  const checked = validateReturn({ returnedTo, attested: str(fd, "attested") });
  if (!checked.ok) {
    await flash(`Not returned. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }

  const now = new Date();
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<{ done: boolean } | { refused: string }> => {
      const locked = await lockValuables(tx, declarationId);
      if (!locked || locked.row.patientId !== patientId) return { refused: VALUABLES_MESSAGES.notFound };
      const item = locked.items.find((i) => i.id === itemId);
      if (!item) return { refused: VALUABLES_MESSAGES.notFound };
      if (!canReturnItem(locked.row, item)) {
        return { refused: locked.row.status !== "recorded" || item.returnedAt ? VALUABLES_MESSAGES.stale : VALUABLES_MESSAGES.notReturnable };
      }
      await claimSubmission(tx, sent);
      await tx
        .update(valuablesItem)
        .set({ returnedAt: now, returnedTo, returnedBy: user.id })
        .where(and(eq(valuablesItem.id, itemId), eq(valuablesItem.declarationId, declarationId), isNull(valuablesItem.returnedAt)));
      const after = locked.items.map((i) => (i.id === itemId ? { ...i, returnedAt: now } : i));
      const all = allCustodyReturned(after);
      if (all) {
        await tx
          .update(valuablesDeclaration)
          .set({ status: "returned" })
          .where(and(eq(valuablesDeclaration.id, declarationId), eq(valuablesDeclaration.status, "recorded")));
      }
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "valuables_declaration",
        entityId: declarationId,
        patientId,
        action: "returned",
        summary: `Valuables declaration ${valuablesNo(declarationId)}: ${itemLine(item)} returned to ${returnedTo}`,
        changes: [
          { field: itemLine(item), from: DISPOSITION_LABEL.hospital_custody, to: `Returned to ${returnedTo}` },
          ...(all ? [{ field: "Status", from: VALUABLES_STATUS_LABEL.recorded, to: VALUABLES_STATUS_LABEL.returned }] : []),
        ],
        reason: null,
      });
      return { done: all };
    })
  );

  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome.refused, "error");
    redirect(back);
  }
  revalidateValuables(patientId, declarationId);
  await flash(outcome.done ? VALUABLES_MESSAGES.allReturned : VALUABLES_MESSAGES.returned);
  redirect(back);
}

/**
 * Void a declaration recorded in error (a nurse, B5), with the reason. It stays
 * on record, with its items, and prints as VOIDED; a correct list is recorded
 * as a new declaration. Not once an item has been returned.
 */
export async function voidValuables(fd: FormData) {
  const user = await authorize(["nurse"], "voidValuables");
  const declarationId = parseId(str(fd, "declarationId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!declarationId || !patientId) redirect("/patients");
  const back = vdDetail(declarationId);
  const sent = submissionOf(fd, "voidValuables", user.id);
  const reason = str(fd, "voidReason");
  const checked = validateVoid({ reason });
  if (!checked.ok) {
    await flash(`Not voided. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }

  const now = new Date();
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | { refused: string }> => {
      const locked = await lockValuables(tx, declarationId);
      if (!locked || locked.row.patientId !== patientId) return { refused: VALUABLES_MESSAGES.notFound };
      if (!canVoidValuables(locked.row, locked.items)) {
        return { refused: locked.row.status === "recorded" ? VALUABLES_MESSAGES.notVoidable : VALUABLES_MESSAGES.stale };
      }
      await claimSubmission(tx, sent);
      await tx
        .update(valuablesDeclaration)
        .set({ status: "voided", voidedAt: now, voidedBy: user.id, voidReason: reason })
        .where(and(eq(valuablesDeclaration.id, declarationId), eq(valuablesDeclaration.status, "recorded")));
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "valuables_declaration",
        entityId: declarationId,
        patientId,
        action: "voided",
        summary: `Valuables declaration ${valuablesNo(declarationId)} voided`,
        changes: [{ field: "Status", from: VALUABLES_STATUS_LABEL.recorded, to: VALUABLES_STATUS_LABEL.voided }],
        reason,
      });
      return "done";
    })
  );

  if (outcome !== "done") {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome.refused, "error");
    redirect(back);
  }
  revalidateValuables(patientId, declarationId);
  await flash(VALUABLES_MESSAGES.voided);
  redirect(back);
}

/* ── Report delivery consent (Phase 7; OD-6, OD-7, B5, B9) ──────────────── */

const rdDetail = (consentId: number) => `/report-delivery/${consentId}`;
const rdNew = (patientId: number) => `/patients/${patientId}/report-delivery/new`;

function revalidateDelivery(patientId: number, consentId?: number) {
  revalidatePath(`/patients/${patientId}`);
  if (consentId) revalidatePath(rdDetail(consentId));
}

/**
 * Record how the patient agrees to receive their reports (the front desk or a
 * doctor, B5), from the signed paper form: which reports (laboratory, imaging,
 * or all), the method, who signed (a guardian under 18 or for a patient who
 * cannot consent, OD-20), when, and the staff attestation. Only an approved
 * method is accepted (OD-6: collect in person); a post naming any other is
 * refused with nothing written. Nothing is sent anywhere. The mobile number
 * registered on the patient's record is kept with it, read here, never posted.
 * One active consent per patient for each kind of report: refused while an
 * active one covers any of the same reports ("all" covers both), under a lock
 * on the patient's row so two at once give one, and the partial unique index
 * holds the same.
 */
export async function recordReportDeliveryConsent(fd: FormData) {
  const user = await authorize(["front_desk", "doctor"], "recordReportDeliveryConsent");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const back = rdNew(patientId);
  const sent = submissionOf(fd, "recordReportDeliveryConsent", user.id);

  const person = await db.select({ id: patient.id, age: patient.age }).from(patient).where(eq(patient.id, patientId)).then(first);
  if (!person) {
    await flash(REPORT_DELIVERY_MESSAGES.notFound, "error");
    redirect("/patients");
  }
  const now = new Date();
  const checked = validateReportDelivery(reportDeliveryInput(fd), { patientAge: person.age, now });
  if (!checked.ok) {
    const message = firstError(checked.errors);
    await flash(message === REPORT_DELIVERY_MESSAGES.methodNotAvailable ? message : `Not recorded. ${message}`, "error");
    redirect(back);
  }
  const v = checked.value;

  let outcome: { id: number } | { refused: string; to: string };
  try {
    outcome = await sentOnce(tab(patientId), () =>
      db.transaction(async (tx): Promise<{ id: number } | { refused: string; to: string }> => {
        // The patient, locked against a second report delivery consent recorded at the same moment
        // (no key update: it never blocks a row that only refers to the patient).
        const locked = await tx
          .select({ id: patient.id, phone: patient.phone })
          .from(patient)
          .where(eq(patient.id, patientId))
          .for("no key update")
          .then(first);
        if (!locked) return { refused: REPORT_DELIVERY_MESSAGES.notFound, to: "/patients" };
        const active = await tx
          .select({ id: reportDeliveryConsent.id, scope: reportDeliveryConsent.scope })
          .from(reportDeliveryConsent)
          .where(and(eq(reportDeliveryConsent.patientId, patientId), eq(reportDeliveryConsent.status, "active")));
        const clash = active.find((a) => scopesOverlap(a.scope, v.scope));
        if (clash) return { refused: REPORT_DELIVERY_MESSAGES.scopeOnFile, to: rdDetail(clash.id) };
        await claimSubmission(tx, sent);
        const contact = locked.phone.trim() || null;
        const row = await tx
          .insert(reportDeliveryConsent)
          .values({
            patientId,
            createdAt: now,
            createdBy: user.id,
            scope: v.scope,
            method: v.method,
            contactSnapshot: contact,
            status: "active",
            consentVersion: REPORT_DELIVERY_CONSENT.version,
            consentText: REPORT_DELIVERY_CONSENT.text,
            signerType: v.signerType,
            signerName: v.signerName,
            guardianRelationship: v.guardianRelationship,
            guardianReason: v.guardianReason,
            patientAgeAtSigning: v.patientAgeAtSigning,
            lacksCapacity: v.lacksCapacity,
            signedAt: v.signedAt,
            attestedBy: user.id,
          })
          .returning({ id: reportDeliveryConsent.id })
          .then(one);
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "report_delivery_consent",
          entityId: row.id,
          patientId,
          action: "created",
          summary: `Report delivery consent ${reportDeliveryNo(row.id)} recorded: ${DELIVERY_SCOPE_LABEL[v.scope]}, ${DELIVERY_METHOD_LABEL[v.method]}, signed by ${SIGNER_LABEL[v.signerType]} ${v.signerName} on ${fmtDateTime(v.signedAt)} (wording ${REPORT_DELIVERY_CONSENT.version})`,
          changes: [
            { field: "Reports", from: null, to: DELIVERY_SCOPE_LABEL[v.scope] },
            { field: "Method", from: null, to: DELIVERY_METHOD_LABEL[v.method] },
            ...(v.guardianReason ? [{ field: "Guardian", from: null, to: `${v.guardianRelationship} (${GUARDIAN_REASON_LABEL[v.guardianReason]})` }] : []),
          ],
          reason: null,
        });
        return { id: row.id };
      })
    );
  } catch (e) {
    // Recorded by someone else for the same reports at the same moment: the one-active-scope index refused the second.
    if (!isUniqueViolation(e)) throw e;
    outcome = { refused: REPORT_DELIVERY_MESSAGES.scopeOnFile, to: tab(patientId) };
  }

  if ("refused" in outcome) {
    if (await alreadySubmitted(sent)) await alreadySent(tab(patientId));
    await flash(outcome.refused, "error");
    redirect(outcome.to);
  }
  revalidateDelivery(patientId, outcome.id);
  await flash(REPORT_DELIVERY_MESSAGES.recorded);
  redirect(rdDetail(outcome.id));
}

/**
 * Revoke a report delivery consent (the front desk or a doctor, B5), with the
 * reason. It applies from that moment; the consent stays on record, revoked,
 * and prints with REVOKED across it. Reports are still handed over in person.
 */
export async function revokeReportDeliveryConsent(fd: FormData) {
  const user = await authorize(["front_desk", "doctor"], "revokeReportDeliveryConsent");
  const consentId = parseId(str(fd, "consentId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!consentId || !patientId) redirect("/patients");
  const back = rdDetail(consentId);
  const sent = submissionOf(fd, "revokeReportDeliveryConsent", user.id);
  const reason = str(fd, "revokeReason");
  const checked = validateDeliveryRevocation({ reason });
  if (!checked.ok) {
    await flash(`Not revoked. ${firstError(checked.errors)}`, "error");
    redirect(back);
  }

  const now = new Date();
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | "stale" | "missing"> => {
      const row = await tx
        .select({ id: reportDeliveryConsent.id, patientId: reportDeliveryConsent.patientId, status: reportDeliveryConsent.status })
        .from(reportDeliveryConsent)
        .where(eq(reportDeliveryConsent.id, consentId))
        .for("update")
        .then(first);
      if (!row || row.patientId !== patientId) return "missing";
      if (!canRevokeDelivery(row)) return "stale";
      await claimSubmission(tx, sent);
      await tx
        .update(reportDeliveryConsent)
        .set({ status: "revoked", revokedAt: now, revokedBy: user.id, revokeReason: reason })
        .where(and(eq(reportDeliveryConsent.id, consentId), eq(reportDeliveryConsent.status, "active")));
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "report_delivery_consent",
        entityId: consentId,
        patientId,
        action: "revoked",
        summary: `Report delivery consent ${reportDeliveryNo(consentId)} revoked`,
        changes: [{ field: "Status", from: DELIVERY_STATUS_LABEL.active, to: DELIVERY_STATUS_LABEL.revoked }],
        reason,
      });
      return "done";
    })
  );

  if (outcome !== "done") {
    if (await alreadySubmitted(sent)) await alreadySent(back);
    await flash(outcome === "missing" ? REPORT_DELIVERY_MESSAGES.notFound : REPORT_DELIVERY_MESSAGES.stale, "error");
    redirect(back);
  }
  revalidateDelivery(patientId, consentId);
  await flash(REPORT_DELIVERY_MESSAGES.revoked);
  redirect(back);
}

/**
 * The consents dashboard's filters (B6), sent by POST so that a UHID typed in
 * the patient filter never reaches the address, the history or a request log:
 * the address carries ids, enums and days only. Read-only: it looks up one
 * patient id by UHID and redirects to the filtered dashboard, so there is no
 * token to claim and no audit row. A UHID that names no patient: a notice,
 * and the other filters kept.
 */
export async function applyConsentFilters(fd: FormData) {
  await authorize(["front_desk", "doctor", "nurse", "mrd"], "applyConsentFilters");
  const s = (k: string) => String(fd.get(k) ?? "").trim() || undefined;
  const f = parseDashboardFilters(
    { patient: s("patient"), doctor: s("doctor"), type: s("type"), status: s("status"), from: s("from"), to: s("to") },
    parseId
  );
  const uhid = (s("uhid") ?? "").slice(0, 40);
  if (uhid && !f.patientId) {
    const id = await patientIdByUhid(uhid);
    if (!id) {
      await flash(DASHBOARD_MESSAGES.unknownUhid, "warning");
      redirect(dashboardHref(f));
    }
    f.patientId = id;
  }
  redirect(dashboardHref(f));
}
