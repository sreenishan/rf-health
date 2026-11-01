"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import {
  auditLog,
  db,
  first,
  medicationHistory,
  medicationHistoryRevision,
  one,
  patient,
  patientAllergy,
  patientAllergyRevision,
  type MedicationHistory,
  type PatientAllergy,
} from "@/lib/db";
import { isUniqueViolation } from "@/lib/db/errors";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { parseId } from "@/lib/ids";
import { hasRecordedAllergy } from "@/lib/allergy";
import { clearHistoryDraft, keepHistoryDraft } from "@/lib/history-draft";
import type { Change } from "@/lib/audit";
import {
  ALLERGY_MESSAGES,
  ALLERGY_STATUS_LABEL,
  ALLERGY_TYPE_LABEL,
  SEVERITY_LABEL,
  SOURCE_LABEL,
  allergyInput,
  allergyNo,
  canRefuteAllergy,
  canVerifyAllergy,
  firstFieldError,
  isAllergyEditable,
  isMaterialAllergyChange,
  validateAllergy,
  validateHistoryReason,
  verificationAfterEdit,
  verificationLabel,
  type Verification,
} from "@/lib/allergy-list";
import {
  MEDICATION_MESSAGES,
  MEDICATION_STATUS_LABEL,
  ROUTE_LABEL,
  isMaterialMedicationChange,
  medicationInput,
  medicationLine,
  medicationNo,
  sameCurrentMedication,
  validateDiscontinue,
  validateMedication,
} from "@/lib/medication-history";

/**
 * The allergy list and the medication history (consents plan, Phase 5; owner
 * decisions OD-8, OD-9 and OD-16, 31 Oct 2026). The front desk, doctors and
 * nurses add and correct a row; only a doctor verifies (or refutes) one. The
 * administrator is refused every write (CLINICAL_ACTIONS, D-09).
 *
 * Every write follows the consent actions' shape: the role check first; the
 * form read and validated (refused back to the form with a message, an add
 * form's text kept in a short-lived cookie); then one transaction that locks
 * the row (FOR UPDATE) or the patient (FOR SHARE), checks the patient posted
 * is the row's and the row is as the form saw it (its last change time),
 * claims the form's one-time token after every refusal and before the first
 * write, writes the row, a revision row holding the values before any change
 * (B2), and the audit_log row, together. Nothing is ever deleted: a mistake is
 * marked entered in error.
 *
 * Verification (B2): an added row is unverified unless a doctor ticks
 * "Verified now"; a material edit (substance, type, severity or reaction; a
 * medicine's name, dose, frequency or route) puts a verified or refuted row
 * back to unverified unless the editor is a doctor who ticks it again.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const tab = (patientId: number) => `/patients/${patientId}?tab=consents`;
const allergyPage = (id: number) => `/allergies/${id}`;
const medicationPage = (id: number) => `/medications/${id}`;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Refused = { refused: string; to: string; keepDraft?: boolean };

/** The row's last change, as the form carries it: a stale form is refused, not applied over someone else's edit. */
function stampOf(row: { updatedAt: Date | null; createdAt: Date }): string {
  return (row.updatedAt ?? row.createdAt).toISOString();
}

/** The row's values as they were, for its revision row. */
function snapshot(row: object): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row)) as Record<string, unknown>;
}

function changesOf(fields: [string, string | null, string | null][]): Change[] {
  return fields.filter(([, from, to]) => (from ?? "") !== (to ?? "")).map(([field, from, to]) => ({ field, from, to }));
}

function revalidatePatient(patientId: number, page?: string) {
  revalidatePath(`/patients/${patientId}`);
  if (page) revalidatePath(page);
}

async function refuse(outcome: Refused, sent: ReturnType<typeof submissionOf>): Promise<never> {
  // The same form sent again after it was recorded: "Already recorded", not the refusal.
  if (await alreadySubmitted(sent)) await alreadySent(outcome.to);
  await flash(outcome.refused, "error");
  redirect(outcome.to);
}

const VERIFICATION_WORD: Record<Verification, string> = { unverified: "Not verified", verified: "Verified", refuted: "Refuted" };

/* ── Allergies ──────────────────────────────────────────────────────────── */

async function lockAllergy(tx: Tx, id: number): Promise<PatientAllergy | undefined> {
  return tx.select().from(patientAllergy).where(eq(patientAllergy.id, id)).for("update").then(first);
}

function allergyChanges(before: PatientAllergy, after: Partial<PatientAllergy>): Change[] {
  const v = <K extends keyof PatientAllergy>(k: K) => (k in after ? after[k] : before[k]) as PatientAllergy[K];
  return changesOf([
    ["Substance", before.substance, v("substance")],
    ["Type", ALLERGY_TYPE_LABEL[before.allergyType], ALLERGY_TYPE_LABEL[v("allergyType")]],
    ["Reaction", before.reaction, v("reaction")],
    ["Severity", SEVERITY_LABEL[before.severity], SEVERITY_LABEL[v("severity")]],
    ["Started", before.onsetDate, v("onsetDate")],
    ["Reported by", SOURCE_LABEL[before.source], SOURCE_LABEL[v("source")]],
    ["Reporter's name", before.reportedByName, v("reportedByName")],
    ["Notes", before.doctorNotes, v("doctorNotes")],
    ["Status", ALLERGY_STATUS_LABEL[before.status], ALLERGY_STATUS_LABEL[v("status")]],
    ["Verification", VERIFICATION_WORD[before.verification], VERIFICATION_WORD[v("verification")]],
  ]);
}

/**
 * Add an allergy to a patient's list, as reported (OD-9: the front desk,
 * doctors and nurses). Unverified unless a doctor ticks "Verified now". A
 * second active row of the same substance is refused and the existing row
 * opened ("update it instead"); the partial unique index holds the same rule
 * for two added at the same moment. A doctor may convert the registration
 * text into a row (OD-8): the text posted must still be the patient's, and is
 * kept as the row's snapshot.
 */
export async function addAllergy(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "addAllergy");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const form = `/patients/${patientId}/allergies/new`;
  const sent = submissionOf(fd, "addAllergy", user.id);
  const input = allergyInput(fd);
  const converting = input.source === "legacy_registration";
  const legacyText = String(fd.get("legacyText") ?? "").trim();
  const isDoctor = user.role === "doctor";
  // Forced to unverified for anyone but a doctor who ticks it (B4).
  const verifyNow = isDoctor && str(fd, "verifiedNow") === "yes";
  const draft = { ...input, verifiedNow: verifyNow ? "yes" : "" };

  if (converting && !isDoctor) {
    await flash(ALLERGY_MESSAGES.legacyDoctorOnly, "error");
    redirect(form);
  }
  const now = new Date();
  const checked = validateAllergy(input, now, { allowLegacy: converting });
  if (!checked.ok) {
    await keepHistoryDraft("allergies", patientId, draft);
    await flash(`Not saved. ${firstFieldError(checked.errors)}`, "error");
    redirect(converting ? `${form}?from=registration` : form);
  }
  const a = checked.value;

  let outcome: { id: number } | Refused;
  try {
    outcome = await sentOnce(tab(patientId), () =>
      db.transaction(async (tx): Promise<{ id: number } | Refused> => {
        // The patient, under a share lock: the registration text a conversion is made from cannot change meanwhile.
        const person = await tx
          .select({ id: patient.id, allergies: patient.allergies })
          .from(patient)
          .where(eq(patient.id, patientId))
          .for("share")
          .then(first);
        if (!person) return { refused: ALLERGY_MESSAGES.notFound, to: "/patients" };
        if (converting && ((person.allergies ?? "").trim() !== legacyText || !hasRecordedAllergy(legacyText))) {
          return { refused: ALLERGY_MESSAGES.legacyChanged, to: tab(patientId) };
        }
        const same = await tx
          .select({ id: patientAllergy.id, substance: patientAllergy.substance })
          .from(patientAllergy)
          .where(and(eq(patientAllergy.patientId, patientId), eq(patientAllergy.substanceKey, a.substanceKey), eq(patientAllergy.status, "active")))
          .then(first);
        if (same) return { refused: ALLERGY_MESSAGES.duplicate(same.substance), to: allergyPage(same.id) };
        await claimSubmission(tx, sent);
        const row = await tx
          .insert(patientAllergy)
          .values({
            patientId,
            createdAt: now,
            createdBy: user.id,
            allergyType: a.allergyType,
            substance: a.substance,
            substanceKey: a.substanceKey,
            reaction: a.reaction,
            severity: a.severity,
            onsetDate: a.onsetDate,
            status: "active",
            source: converting ? "legacy_registration" : a.source,
            reportedByName: a.reportedByName,
            verification: verifyNow ? "verified" : "unverified",
            verifiedBy: verifyNow ? user.id : null,
            verifiedAt: verifyNow ? now : null,
            doctorNotes: a.notes,
            legacyTextSnapshot: converting ? legacyText : null,
          })
          .returning({ id: patientAllergy.id })
          .then(one);
        const label = verificationLabel({ verification: verifyNow ? "verified" : "unverified", source: converting ? "legacy_registration" : a.source, verifiedByName: user.name });
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "allergy",
          entityId: row.id,
          patientId,
          action: "created",
          summary: `Allergy ${allergyNo(row.id)} added: ${a.substance} (${ALLERGY_TYPE_LABEL[a.allergyType]}, ${SEVERITY_LABEL[a.severity]})${
            converting ? ", converted from the registration text" : ""
          }; ${label}`,
          changes: [],
          reason: null,
        });
        return { id: row.id };
      })
    );
  } catch (e) {
    // Added by someone else at the same moment: the one-active-row index refused the second.
    if (!isUniqueViolation(e)) throw e;
    outcome = { refused: ALLERGY_MESSAGES.duplicateUnknown, to: tab(patientId) };
  }
  if ("refused" in outcome) await refuse(outcome, sent);
  await clearHistoryDraft("allergies", patientId);
  revalidatePatient(patientId);
  await flash(ALLERGY_MESSAGES.added);
  redirect(tab(patientId));
}

/**
 * Correct an allergy (the front desk, doctors and nurses): every field of the
 * form, Active or No longer active (that one a doctor only: it takes the
 * allergy off the banner), with the reason. A material change resets
 * verification (unless a doctor ticks "Verified now"). Refused once entered in
 * error, for another patient, or when the row changed since the form opened.
 */
export async function updateAllergy(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "updateAllergy");
  const allergyId = parseId(str(fd, "allergyId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!allergyId || !patientId) redirect("/patients");
  const back = allergyPage(allergyId);
  const sent = submissionOf(fd, "updateAllergy", user.id);
  const stamp = str(fd, "stamp");
  const reason = str(fd, "reason");
  const status = str(fd, "status");
  const verifyNow = user.role === "doctor" && str(fd, "verifiedNow") === "yes";
  const now = new Date();
  const input = allergyInput(fd);
  const checked = validateAllergy(input, now, { allowLegacy: true });
  const reasonError = validateHistoryReason(reason, "the reason for the change");
  const statusError = status !== "active" && status !== "inactive" ? "Choose Active or No longer active." : null;
  if (!checked.ok || reasonError || statusError) {
    await flash(`Not saved. ${!checked.ok ? firstFieldError(checked.errors) : (statusError ?? reasonError)}`, "error");
    redirect(back);
  }
  const a = checked.value;

  let outcome: "done" | "unchanged" | Refused;
  try {
    outcome = await sentOnce(back, () =>
      db.transaction(async (tx): Promise<"done" | "unchanged" | Refused> => {
        const row = await lockAllergy(tx, allergyId);
        if (!row || row.patientId !== patientId) return { refused: ALLERGY_MESSAGES.notFound, to: row ? back : tab(patientId) };
        if (!isAllergyEditable(row)) return { refused: ALLERGY_MESSAGES.enteredInErrorLocked, to: back };
        if (stampOf(row) !== stamp) return { refused: ALLERGY_MESSAGES.stale, to: back };
        // Off the banner as no longer active: a doctor's decision (a crafted post from another role is refused).
        if (row.status === "active" && status === "inactive" && user.role !== "doctor") {
          return { refused: ALLERGY_MESSAGES.inactiveDoctorOnly, to: back };
        }
        // Who reported a row is kept: the registration text stays its source, and no other row becomes one.
        if ((a.source === "legacy_registration") !== (row.source === "legacy_registration")) {
          return { refused: "Choose who reported it.", to: back };
        }
        const material = isMaterialAllergyChange(row, a);
        const verification = verificationAfterEdit(row.verification, material, verifyNow);
        const set: Partial<PatientAllergy> = {
          allergyType: a.allergyType,
          substance: a.substance,
          substanceKey: a.substanceKey,
          reaction: a.reaction,
          severity: a.severity,
          onsetDate: a.onsetDate,
          source: a.source,
          reportedByName: a.reportedByName,
          doctorNotes: a.notes,
          status: status as "active" | "inactive",
          verification,
          ...(verification === "unverified"
            ? { verifiedBy: null, verifiedAt: null }
            : verifyNow
              ? { verifiedBy: user.id, verifiedAt: now }
              : {}),
        };
        const changes = allergyChanges(row, set);
        if (changes.length === 0) return "unchanged";
        // A refuted row's notes say why; they stay until a doctor changes the verdict.
        if (verification === "refuted" && !a.notes) return { refused: "Keep the doctor's notes on a refuted allergy.", to: back };
        await claimSubmission(tx, sent);
        await tx.update(patientAllergy).set({ ...set, updatedAt: now, updatedBy: user.id }).where(eq(patientAllergy.id, allergyId));
        await tx.insert(patientAllergyRevision).values({ allergyId, snapshot: snapshot(row), reason, at: now, byUser: user.id });
        const reset = row.verification !== "unverified" && verification === "unverified";
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "allergy",
          entityId: allergyId,
          patientId,
          action: "updated",
          summary: `Allergy ${allergyNo(allergyId)} (${a.substance}) updated${reset ? "; changed after verification, so it is not verified again" : ""}`,
          changes,
          reason,
        });
        return "done";
      })
    );
  } catch (e) {
    if (!isUniqueViolation(e)) throw e;
    outcome = { refused: ALLERGY_MESSAGES.duplicateUnknown, to: back };
  }
  if (outcome === "unchanged") {
    await flash(ALLERGY_MESSAGES.unchanged, "info");
    redirect(back);
  }
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(ALLERGY_MESSAGES.updated);
  redirect(back);
}

/** A doctor's verdict on an allergy: verified (notes optional) or refuted (notes required). */
async function decideAllergy(fd: FormData, verdict: "verified" | "refuted", user: { id: number; name: string }) {
  const allergyId = parseId(str(fd, "allergyId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!allergyId || !patientId) redirect("/patients");
  const back = allergyPage(allergyId);
  const action = verdict === "verified" ? "verifyAllergy" : "refuteAllergy";
  const sent = submissionOf(fd, action, user.id);
  const stamp = str(fd, "stamp");
  const notes = str(fd, "notes");
  const notesError =
    verdict === "refuted" ? validateHistoryReason(notes, "the reason it is refuted") : notes.length > 500 ? "Keep the notes to 500 characters." : null;
  if (notesError) {
    await flash(`Not saved. ${notesError}`, "error");
    redirect(back);
  }

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | Refused> => {
      const row = await lockAllergy(tx, allergyId);
      if (!row || row.patientId !== patientId) return { refused: ALLERGY_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (!isAllergyEditable(row)) return { refused: ALLERGY_MESSAGES.enteredInErrorLocked, to: back };
      if (stampOf(row) !== stamp) return { refused: ALLERGY_MESSAGES.stale, to: back };
      if (verdict === "verified" ? !canVerifyAllergy(row) : !canRefuteAllergy(row)) return { refused: ALLERGY_MESSAGES.stale, to: back };
      await claimSubmission(tx, sent);
      const now = new Date();
      const set: Partial<PatientAllergy> = {
        verification: verdict,
        verifiedBy: user.id,
        verifiedAt: now,
        doctorNotes: notes || row.doctorNotes,
      };
      await tx.update(patientAllergy).set({ ...set, updatedAt: now, updatedBy: user.id }).where(eq(patientAllergy.id, allergyId));
      await tx.insert(patientAllergyRevision).values({
        allergyId,
        snapshot: snapshot(row),
        reason: notes || (verdict === "verified" ? "Verified by the doctor" : "Refuted by the doctor"),
        at: now,
        byUser: user.id,
      });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "allergy",
        entityId: allergyId,
        patientId,
        action: verdict,
        summary:
          verdict === "verified"
            ? `Allergy ${allergyNo(allergyId)} (${row.substance}) verified by ${user.name}`
            : `Allergy ${allergyNo(allergyId)} (${row.substance}) refuted by ${user.name}; it no longer shows on the banner`,
        changes: allergyChanges(row, set),
        reason: notes || null,
      });
      return "done";
    })
  );
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(verdict === "verified" ? ALLERGY_MESSAGES.verified : ALLERGY_MESSAGES.refuted);
  redirect(back);
}

/** A doctor verifies an allergy (B5: doctors only). */
export async function verifyAllergy(fd: FormData) {
  const user = await authorize(["doctor"], "verifyAllergy");
  await decideAllergy(fd, "verified", user);
}

/** A doctor refutes an allergy, with the reason (B5: doctors only). Kept on the list struck through; off the banner. */
export async function refuteAllergy(fd: FormData) {
  const user = await authorize(["doctor"], "refuteAllergy");
  await decideAllergy(fd, "refuted", user);
}

/** An allergy recorded by mistake: marked entered in error with the reason (never deleted). It then shows only in the history. */
export async function markAllergyEnteredInError(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "markAllergyEnteredInError");
  const allergyId = parseId(str(fd, "allergyId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!allergyId || !patientId) redirect("/patients");
  const back = allergyPage(allergyId);
  const sent = submissionOf(fd, "markAllergyEnteredInError", user.id);
  const stamp = str(fd, "stamp");
  const reason = str(fd, "reason");
  const reasonError = validateHistoryReason(reason, "the reason it was entered in error");
  if (reasonError) {
    await flash(`Not saved. ${reasonError}`, "error");
    redirect(back);
  }
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | Refused> => {
      const row = await lockAllergy(tx, allergyId);
      if (!row || row.patientId !== patientId) return { refused: ALLERGY_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (!isAllergyEditable(row)) return { refused: ALLERGY_MESSAGES.enteredInErrorLocked, to: back };
      if (stampOf(row) !== stamp) return { refused: ALLERGY_MESSAGES.stale, to: back };
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx
        .update(patientAllergy)
        .set({ status: "entered_in_error", updatedAt: now, updatedBy: user.id })
        .where(eq(patientAllergy.id, allergyId));
      await tx.insert(patientAllergyRevision).values({ allergyId, snapshot: snapshot(row), reason, at: now, byUser: user.id });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "allergy",
        entityId: allergyId,
        patientId,
        action: "entered_in_error",
        summary: `Allergy ${allergyNo(allergyId)} (${row.substance}) marked as entered in error`,
        changes: allergyChanges(row, { status: "entered_in_error" }),
        reason,
      });
      return "done";
    })
  );
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(ALLERGY_MESSAGES.enteredInError);
  redirect(tab(patientId));
}

/* ── Medication history ─────────────────────────────────────────────────── */

async function lockMedication(tx: Tx, id: number): Promise<MedicationHistory | undefined> {
  return tx.select().from(medicationHistory).where(eq(medicationHistory.id, id)).for("update").then(first);
}

function medicationChanges(before: MedicationHistory, after: Partial<MedicationHistory>): Change[] {
  const v = <K extends keyof MedicationHistory>(k: K) => (k in after ? after[k] : before[k]) as MedicationHistory[K];
  const route = (r: MedicationHistory["route"]) => (r ? ROUTE_LABEL[r] : null);
  return changesOf([
    ["Medicine", before.drugName, v("drugName")],
    ["Dose", before.dose, v("dose")],
    ["Frequency", before.frequency, v("frequency")],
    ["Route", route(before.route), route(v("route"))],
    ["Started", before.startDate, v("startDate")],
    ["Stopped", before.endDate, v("endDate")],
    ["Prescribed by", before.prescriberText, v("prescriberText")],
    ["Reported by", SOURCE_LABEL[before.source], SOURCE_LABEL[v("source")]],
    ["Status", MEDICATION_STATUS_LABEL[before.status], MEDICATION_STATUS_LABEL[v("status")]],
    ["Verification", VERIFICATION_WORD[before.verification], VERIFICATION_WORD[v("verification")]],
  ]);
}

/**
 * Add a medicine the patient takes or took outside this hospital's
 * prescriptions (OD-16; the front desk, doctors and nurses). Unverified unless
 * a doctor ticks "Verified now". A medicine already on the current list asks
 * for confirmation ("Add it again"), as a second prescription line does: the
 * same drug can legitimately recur at another dose.
 */
export async function addMedicationHistory(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "addMedicationHistory");
  const patientId = parseId(str(fd, "patientId"));
  if (!patientId) redirect("/patients");
  const form = `/patients/${patientId}/medications/new`;
  const sent = submissionOf(fd, "addMedicationHistory", user.id);
  const input = medicationInput(fd);
  const verifyNow = user.role === "doctor" && str(fd, "verifiedNow") === "yes";
  const confirmed = str(fd, "confirmDuplicate") === "yes";
  const draft = { ...input, verifiedNow: verifyNow ? "yes" : "" };
  const now = new Date();
  const checked = validateMedication(input, now);
  if (!checked.ok) {
    await keepHistoryDraft("medications", patientId, draft);
    await flash(`Not saved. ${firstFieldError(checked.errors)}`, "error");
    redirect(form);
  }
  const m = checked.value;

  const outcome = await sentOnce(tab(patientId), () =>
    db.transaction(async (tx): Promise<{ id: number } | Refused> => {
      const person = await tx.select({ id: patient.id }).from(patient).where(eq(patient.id, patientId)).for("share").then(first);
      if (!person) return { refused: MEDICATION_MESSAGES.notFound, to: "/patients" };
      if (!confirmed) {
        const current = await tx
          .select({ id: medicationHistory.id, drugName: medicationHistory.drugName, status: medicationHistory.status })
          .from(medicationHistory)
          .where(and(eq(medicationHistory.patientId, patientId), eq(medicationHistory.status, "current")));
        const same = sameCurrentMedication(m.drugName, current);
        if (same) return { refused: MEDICATION_MESSAGES.duplicate(same.drugName), to: form, keepDraft: true };
      }
      await claimSubmission(tx, sent);
      const row = await tx
        .insert(medicationHistory)
        .values({
          patientId,
          createdAt: now,
          createdBy: user.id,
          drugName: m.drugName,
          dose: m.dose,
          frequency: m.frequency,
          route: m.route,
          startDate: m.startDate,
          endDate: m.endDate,
          prescriberText: m.prescriberText,
          status: "current",
          source: m.source,
          verification: verifyNow ? "verified" : "unverified",
          verifiedBy: verifyNow ? user.id : null,
          verifiedAt: verifyNow ? now : null,
        })
        .returning({ id: medicationHistory.id })
        .then(one);
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medication_history",
        entityId: row.id,
        patientId,
        action: "created",
        summary: `Medicine ${medicationNo(row.id)} added to the medication history: ${medicationLine(m)}; ${
          verifyNow ? `verified by ${user.name}` : "not verified"
        }`,
        changes: [],
        reason: null,
      });
      return { id: row.id };
    })
  );
  if ("refused" in outcome) {
    if (outcome.keepDraft && !(await alreadySubmitted(sent))) await keepHistoryDraft("medications", patientId, draft);
    await refuse(outcome, sent);
  }
  await clearHistoryDraft("medications", patientId);
  revalidatePatient(patientId);
  await flash(MEDICATION_MESSAGES.added);
  redirect(tab(patientId));
}

/**
 * Correct a medicine (the front desk, doctors and nurses), with the reason. A
 * material change (name, dose, frequency or route) resets verification unless
 * a doctor ticks "Verified now".
 */
export async function updateMedicationHistory(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "updateMedicationHistory");
  const medicationId = parseId(str(fd, "medicationId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!medicationId || !patientId) redirect("/patients");
  const back = medicationPage(medicationId);
  const sent = submissionOf(fd, "updateMedicationHistory", user.id);
  const stamp = str(fd, "stamp");
  const reason = str(fd, "reason");
  const verifyNow = user.role === "doctor" && str(fd, "verifiedNow") === "yes";
  const now = new Date();
  const checked = validateMedication(medicationInput(fd), now);
  const reasonError = validateHistoryReason(reason, "the reason for the change");
  if (!checked.ok || reasonError) {
    await flash(`Not saved. ${!checked.ok ? firstFieldError(checked.errors) : reasonError}`, "error");
    redirect(back);
  }
  const m = checked.value;

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | "unchanged" | Refused> => {
      const row = await lockMedication(tx, medicationId);
      if (!row || row.patientId !== patientId) return { refused: MEDICATION_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (row.status === "entered_in_error") return { refused: MEDICATION_MESSAGES.locked, to: back };
      if (stampOf(row) !== stamp) return { refused: MEDICATION_MESSAGES.stale, to: back };
      const material = isMaterialMedicationChange(row, m);
      const verification = verificationAfterEdit(row.verification, material, verifyNow);
      const set: Partial<MedicationHistory> = {
        drugName: m.drugName,
        dose: m.dose,
        frequency: m.frequency,
        route: m.route,
        startDate: m.startDate,
        endDate: m.endDate,
        prescriberText: m.prescriberText,
        source: m.source,
        verification,
        ...(verification === "unverified"
          ? { verifiedBy: null, verifiedAt: null }
          : verifyNow
            ? { verifiedBy: user.id, verifiedAt: now }
            : {}),
      };
      const changes = medicationChanges(row, set);
      if (changes.length === 0) return "unchanged";
      await claimSubmission(tx, sent);
      await tx.update(medicationHistory).set({ ...set, updatedAt: now, updatedBy: user.id }).where(eq(medicationHistory.id, medicationId));
      await tx.insert(medicationHistoryRevision).values({ medicationId, snapshot: snapshot(row), reason, at: now, byUser: user.id });
      const reset = row.verification !== "unverified" && verification === "unverified";
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medication_history",
        entityId: medicationId,
        patientId,
        action: "updated",
        summary: `Medicine ${medicationNo(medicationId)} (${m.drugName}) updated${reset ? "; changed after verification, so it is not verified again" : ""}`,
        changes,
        reason,
      });
      return "done";
    })
  );
  if (outcome === "unchanged") {
    await flash(MEDICATION_MESSAGES.unchanged, "info");
    redirect(back);
  }
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(MEDICATION_MESSAGES.updated);
  redirect(back);
}

/** A current medicine stopped: the reason (required) and the date it stopped (blank is today). */
export async function discontinueMedication(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "discontinueMedication");
  const medicationId = parseId(str(fd, "medicationId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!medicationId || !patientId) redirect("/patients");
  const back = medicationPage(medicationId);
  const sent = submissionOf(fd, "discontinueMedication", user.id);
  const stamp = str(fd, "stamp");
  const input = { reason: str(fd, "reason"), endDate: str(fd, "endDate") };
  const now = new Date();

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | Refused> => {
      const row = await lockMedication(tx, medicationId);
      if (!row || row.patientId !== patientId) return { refused: MEDICATION_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (row.status === "entered_in_error") return { refused: MEDICATION_MESSAGES.locked, to: back };
      if (stampOf(row) !== stamp) return { refused: MEDICATION_MESSAGES.stale, to: back };
      if (row.status !== "current") return { refused: MEDICATION_MESSAGES.notCurrent, to: back };
      const checked = validateDiscontinue(input, row, now);
      if (!checked.ok) return { refused: `Not saved. ${firstFieldError(checked.errors)}`, to: back };
      await claimSubmission(tx, sent);
      const set: Partial<MedicationHistory> = { status: "discontinued", discontinuedReason: checked.value.reason, endDate: checked.value.endDate };
      await tx.update(medicationHistory).set({ ...set, updatedAt: now, updatedBy: user.id }).where(eq(medicationHistory.id, medicationId));
      await tx.insert(medicationHistoryRevision).values({ medicationId, snapshot: snapshot(row), reason: checked.value.reason, at: now, byUser: user.id });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medication_history",
        entityId: medicationId,
        patientId,
        action: "discontinued",
        summary: `Medicine ${medicationNo(medicationId)} (${row.drugName}) discontinued`,
        changes: medicationChanges(row, set),
        reason: checked.value.reason,
      });
      return "done";
    })
  );
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(MEDICATION_MESSAGES.discontinued);
  redirect(back);
}

/** A doctor verifies a medicine (B5: doctors only). */
export async function verifyMedication(fd: FormData) {
  const user = await authorize(["doctor"], "verifyMedication");
  const medicationId = parseId(str(fd, "medicationId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!medicationId || !patientId) redirect("/patients");
  const back = medicationPage(medicationId);
  const sent = submissionOf(fd, "verifyMedication", user.id);
  const stamp = str(fd, "stamp");

  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | Refused> => {
      const row = await lockMedication(tx, medicationId);
      if (!row || row.patientId !== patientId) return { refused: MEDICATION_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (row.status === "entered_in_error") return { refused: MEDICATION_MESSAGES.locked, to: back };
      if (stampOf(row) !== stamp) return { refused: MEDICATION_MESSAGES.stale, to: back };
      if (row.verification === "verified") return { refused: MEDICATION_MESSAGES.alreadyVerified, to: back };
      await claimSubmission(tx, sent);
      const now = new Date();
      const set: Partial<MedicationHistory> = { verification: "verified", verifiedBy: user.id, verifiedAt: now };
      await tx.update(medicationHistory).set({ ...set, updatedAt: now, updatedBy: user.id }).where(eq(medicationHistory.id, medicationId));
      await tx.insert(medicationHistoryRevision).values({ medicationId, snapshot: snapshot(row), reason: "Verified by the doctor", at: now, byUser: user.id });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medication_history",
        entityId: medicationId,
        patientId,
        action: "verified",
        summary: `Medicine ${medicationNo(medicationId)} (${row.drugName}) verified by ${user.name}`,
        changes: medicationChanges(row, set),
        reason: null,
      });
      return "done";
    })
  );
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(MEDICATION_MESSAGES.verified);
  redirect(back);
}

/** A medicine recorded by mistake: marked entered in error with the reason (never deleted). */
export async function markMedicationEnteredInError(fd: FormData) {
  const user = await authorize(["front_desk", "doctor", "nurse"], "markMedicationEnteredInError");
  const medicationId = parseId(str(fd, "medicationId"));
  const patientId = parseId(str(fd, "patientId"));
  if (!medicationId || !patientId) redirect("/patients");
  const back = medicationPage(medicationId);
  const sent = submissionOf(fd, "markMedicationEnteredInError", user.id);
  const stamp = str(fd, "stamp");
  const reason = str(fd, "reason");
  const reasonError = validateHistoryReason(reason, "the reason it was entered in error");
  if (reasonError) {
    await flash(`Not saved. ${reasonError}`, "error");
    redirect(back);
  }
  const outcome = await sentOnce(back, () =>
    db.transaction(async (tx): Promise<"done" | Refused> => {
      const row = await lockMedication(tx, medicationId);
      if (!row || row.patientId !== patientId) return { refused: MEDICATION_MESSAGES.notFound, to: row ? back : tab(patientId) };
      if (row.status === "entered_in_error") return { refused: MEDICATION_MESSAGES.locked, to: back };
      if (stampOf(row) !== stamp) return { refused: MEDICATION_MESSAGES.stale, to: back };
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx
        .update(medicationHistory)
        .set({ status: "entered_in_error", updatedAt: now, updatedBy: user.id })
        .where(eq(medicationHistory.id, medicationId));
      await tx.insert(medicationHistoryRevision).values({ medicationId, snapshot: snapshot(row), reason, at: now, byUser: user.id });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "medication_history",
        entityId: medicationId,
        patientId,
        action: "entered_in_error",
        summary: `Medicine ${medicationNo(medicationId)} (${row.drugName}) marked as entered in error`,
        changes: medicationChanges(row, { status: "entered_in_error" }),
        reason,
      });
      return "done";
    })
  );
  if (outcome !== "done") await refuse(outcome, sent);
  revalidatePatient(patientId, back);
  await flash(MEDICATION_MESSAGES.enteredInError);
  redirect(tab(patientId));
}
