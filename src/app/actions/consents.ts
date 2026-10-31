"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { auditLog, consentEvent, db, first, generalConsent, one, patient } from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { AlreadySubmitted, alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { parseId } from "@/lib/ids";
import { fmtDateTime } from "@/lib/utils";
import {
  CONSENT_MESSAGES,
  FULL_SCOPE,
  GENERAL_CONSENT,
  GUARDIAN_REASON_LABEL,
  LIVE_STATUSES,
  NO_SCOPE,
  SIGNER_LABEL,
  STATUS_LABEL,
  canReconsent,
  canRecordDecision,
  canRevoke,
  canTransition,
  decisionInput,
  effectiveStatus,
  firstError,
  generalConsentNo,
  supersedesOnReconsent,
  validateDecision,
  validateRevocation,
} from "@/lib/consents";

/**
 * General consent (Phase 2 of the consents plan; owner decisions OD-2, OD-3,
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
            ? { signerType: d.signerType, guardianReason: d.guardianReason, signedAt: d.signedAt.toISOString(), paperFormRef: d.paperFormRef }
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
        await claimSubmission(tx, sent);
        const was = effectiveStatus(old, now);
        if (supersedesOnReconsent(old)) {
          if (!canTransition(old.status, "superseded")) return "stale";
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
 * nothing for a consent that does not exist. Each click carries its own
 * token, so a request sent again by the network is logged once.
 */
export async function recordConsentPrinted(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse", "mrd"]);
  const consentId = parseId(str(fd, "consentId"));
  if (!consentId || str(fd, "kind") !== "general") return;
  const sent = submissionOf(fd, "recordConsentPrinted", user.id);
  try {
    await db.transaction(async (tx) => {
      const row = await tx
        .select({ id: generalConsent.id, patientId: generalConsent.patientId, status: generalConsent.status, validUntil: generalConsent.validUntil })
        .from(generalConsent)
        .where(eq(generalConsent.id, consentId))
        .for("share")
        .then(first);
      if (!row) return;
      await claimSubmission(tx, sent);
      const now = new Date();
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
    });
  } catch (e) {
    // The same click sent twice: logged once already.
    if (!(e instanceof AlreadySubmitted)) throw e;
  }
}
