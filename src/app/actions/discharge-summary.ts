"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import {
  db,
  admission,
  auditLog,
  consultant,
  dischargeMedication,
  dischargeSummary,
  dischargeSummaryAddendum,
  drug,
  encounter,
  first,
  one,
  type DischargeSummary,
} from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { parseId } from "@/lib/ids";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { drugLabel, exactStockMatch } from "@/lib/drug-identity";
import { fmtDateTime } from "@/lib/utils";
import {
  ADDENDUM_MAX,
  ADDENDUM_MIN,
  DISCHARGE_TYPE_LABEL,
  SUMMARY_MESSAGES,
  SUMMARY_TEXT_FIELDS,
  frequencyLabel,
  isAddendumReason,
  readSummaryForm,
  signingGap,
  type DischargeTypeCode,
  type MedicationInput,
  type SummaryValues,
} from "@/lib/discharge";

/**
 * The discharge summary (hospital feedback step 3, owner decisions of 17 Nov
 * 2026; migration 0023). Three doctor's actions, each refused to the
 * administrator (CLINICAL_ACTIONS) and every other role:
 *
 *  - saveDischargeSummaryDraft: creates the stay's one summary as a draft, or
 *    updates its draft in place. Never discharges. Refused once the summary
 *    is signed or the stay discharged.
 *  - signDischargeSummary: signs the draft as it was last saved, locking it.
 *  - addDischargeSummaryAddendum: a signed correction beneath a signed summary.
 *
 * Every write follows one shape: the role check first; the form read and
 * checked; then one transaction that locks the stay's admission row (SELECT
 * ... FOR UPDATE, the lock discharge, bed moves and round notes take) and the
 * summary row, checks the version the form was drawn on (`basis`, the
 * summary's updated_at in ms, or "new"), claims the form's one-time token,
 * writes, and writes its audit_log row in the same transaction.
 */

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "");

/** A refusal inside a transaction: nothing is written, the message is shown on the summary. */
class Refused extends Error {}

const summaryPath = (admissionId: number) => `/summaries/${admissionId}`;

/** The version a form was drawn on: the summary's last save, to the millisecond. */
const basisOf = (s: Pick<DischargeSummary, "updatedAt"> | undefined) => (s ? String(s.updatedAt.getTime()) : "new");

/** The labelled values an audit row compares. */
function auditView(s: Partial<SummaryValues> & { followUpConsultantName?: string | null }, meds: MedicationInput[]): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const f of SUMMARY_TEXT_FIELDS) out[f.label] = s[f.key] ?? null;
  out["Discharge Type"] = s.dischargeType ? DISCHARGE_TYPE_LABEL[s.dischargeType as DischargeTypeCode] : null;
  out["Follow-up Date"] = s.followUpDate ?? null;
  out["Follow-up Consultant"] = s.followUpConsultantName ?? null;
  out["Date and Time of Death"] = s.deathAt ? fmtDateTime(s.deathAt) : null;
  out["Immediate Cause of Death"] = s.deathImmediateCause ?? null;
  out["Underlying Cause of Death"] = s.deathUnderlyingCause ?? null;
  out["Discharge Medication"] = meds.length
    ? meds.map((m) => `${m.drugName} · ${m.dose} · ${frequencyLabel(m.frequency)} · ${m.duration}${m.notes ? ` · ${m.notes}` : ""}`).join("\n")
    : null;
  return out;
}

function diff(before: Record<string, string | null>, after: Record<string, string | null>) {
  return Object.keys(after)
    .filter((k) => (before[k] ?? null) !== (after[k] ?? null))
    .map((k) => ({ field: k, from: before[k] ?? null, to: after[k] ?? null }));
}

/** The stay, locked for this transaction, with its patient. */
async function lockStay(tx: Parameters<Parameters<typeof db.transaction>[0]>[0], admissionId: number) {
  const stay = await tx
    .select({ id: admission.id, dischargedAt: admission.dischargedAt, encounterId: admission.encounterId })
    .from(admission)
    .where(eq(admission.id, admissionId))
    .for("update")
    .then(first);
  if (!stay) throw new Refused(SUMMARY_MESSAGES.noSummary);
  const enc = await tx
    .select({ patientId: encounter.patientId })
    .from(encounter)
    .where(eq(encounter.id, stay.encounterId))
    .then(one);
  return { ...stay, patientId: enc.patientId };
}

/**
 * Save the draft (create it on the first save). Every field is optional on a
 * draft, but what is given must be readable (readSummaryForm). The medicines
 * are replaced as a set: a draft's lines are the doctor's working copy, never
 * a record anyone acted on (nothing is dispensed or printed from a draft).
 */
export async function saveDischargeSummaryDraft(fd: FormData) {
  const user = await authorize(["doctor"], "saveDischargeSummaryDraft");
  const admissionId = parseId(str(fd, "admissionId"));
  if (!admissionId) redirect("/summaries");
  const back = summaryPath(admissionId);
  const basis = str(fd, "basis");
  const sent = submissionOf(fd, "saveDischargeSummaryDraft", user.id);

  const read = readSummaryForm((k) => str(fd, `f_${k}`));
  if (!read.ok) {
    await flash(`Not saved. ${read.error}`, "error");
    redirect(back);
  }
  const values = read.values;

  // The follow-up consultant must be one on record.
  let followUpConsultantName: string | null = null;
  if (values.followUpConsultantId !== null) {
    const c = await db
      .select({ name: consultant.name })
      .from(consultant)
      .where(eq(consultant.id, values.followUpConsultantId))
      .then(first);
    if (!c) {
      await flash("Not saved. Choose the follow-up consultant from the list.", "error");
      redirect(back);
    }
    followUpConsultantName = c.name;
  }

  // A medicine named exactly as a drug-master item carries that item (as the pad does); else it is free text.
  const master = await db.select({ id: drug.id, name: drug.name, form: drug.form, strength: drug.strength }).from(drug);
  const drugIdOf = (name: string): number | null => {
    const lower = name.toLowerCase();
    const byLabel = master.filter((d) => drugLabel(d).toLowerCase() === lower);
    if (byLabel.length === 1) return byLabel[0].id;
    return exactStockMatch(name, master)?.id ?? null;
  };

  let created = false;
  try {
    await sentOnce(back, () =>
      db.transaction(async (tx) => {
        const stay = await lockStay(tx, admissionId);
        if (stay.dischargedAt) throw new Refused(SUMMARY_MESSAGES.stayEnded);
        const current = await tx
          .select()
          .from(dischargeSummary)
          .where(eq(dischargeSummary.admissionId, admissionId))
          .for("update")
          .then(first);
        if (current && current.status !== "draft") throw new Refused(SUMMARY_MESSAGES.locked);
        if (basis !== basisOf(current)) throw new Refused(SUMMARY_MESSAGES.stale);

        await claimSubmission(tx, sent);
        const now = new Date();
        const row = {
          finalDiagnosis: values.finalDiagnosis,
          treatmentGiven: values.treatmentGiven,
          courseInHospital: values.courseInHospital,
          procedures: values.procedures,
          conditionAtDischarge: values.conditionAtDischarge,
          investigationsSummary: values.investigationsSummary,
          advice: values.advice,
          diet: values.diet,
          redFlags: values.redFlags,
          followUpDate: values.followUpDate,
          followUpConsultantId: values.followUpConsultantId,
          dischargeType: values.dischargeType,
          deathAt: values.deathAt,
          deathImmediateCause: values.deathImmediateCause,
          deathUnderlyingCause: values.deathUnderlyingCause,
          updatedBy: user.id,
          updatedAt: now,
        };

        let summaryId: number;
        let before: Record<string, string | null> = {};
        if (current) {
          summaryId = current.id;
          const oldMeds = await tx
            .select()
            .from(dischargeMedication)
            .where(eq(dischargeMedication.dischargeSummaryId, summaryId))
            .orderBy(asc(dischargeMedication.sortOrder));
          const oldConsultant = current.followUpConsultantId
            ? (await tx.select({ name: consultant.name }).from(consultant).where(eq(consultant.id, current.followUpConsultantId)).then(first))?.name ?? null
            : null;
          before = auditView({ ...current, followUpConsultantName: oldConsultant }, oldMeds);
          await tx.update(dischargeSummary).set(row).where(and(eq(dischargeSummary.id, summaryId), eq(dischargeSummary.status, "draft")));
          await tx.delete(dischargeMedication).where(eq(dischargeMedication.dischargeSummaryId, summaryId));
        } else {
          created = true;
          summaryId = (
            await tx
              .insert(dischargeSummary)
              .values({ admissionId, status: "draft", ...row, createdBy: user.id, createdAt: now })
              .returning({ id: dischargeSummary.id })
              .then(one)
          ).id;
        }
        if (values.medications.length) {
          await tx.insert(dischargeMedication).values(
            values.medications.map((m, i) => ({
              dischargeSummaryId: summaryId,
              drugName: m.drugName,
              drugId: drugIdOf(m.drugName),
              dose: m.dose,
              frequency: m.frequency,
              duration: m.duration,
              notes: m.notes,
              sortOrder: i + 1,
            }))
          );
        }

        const changes = diff(before, auditView({ ...values, followUpConsultantName }, values.medications));
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "discharge_summary",
          entityId: summaryId,
          patientId: stay.patientId,
          action: created ? "created" : "updated",
          summary: created ? "Discharge summary draft started" : "Discharge summary draft saved",
          changes,
          reason: null,
        });
      })
    );
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    await flash(e.message, "error");
    redirect(back);
  }

  revalidatePath(back);
  revalidatePath("/summaries");
  await flash(SUMMARY_MESSAGES.draftSaved);
  redirect(back);
}

/**
 * Sign the draft as it was last saved (the form posts the version it was
 * drawn on, so a draft someone saved meanwhile is never signed unseen). The
 * summary is then locked: no draft save changes it, and a correction is an
 * addendum. Refused while what signing needs is missing (signingGap) and on a
 * stay already discharged.
 */
export async function signDischargeSummary(fd: FormData) {
  const user = await authorize(["doctor"], "signDischargeSummary");
  const admissionId = parseId(str(fd, "admissionId"));
  if (!admissionId) redirect("/summaries");
  const back = summaryPath(admissionId);
  const basis = str(fd, "basis");
  const sent = submissionOf(fd, "signDischargeSummary", user.id);

  try {
    await sentOnce(back, () =>
      db.transaction(async (tx) => {
        const stay = await lockStay(tx, admissionId);
        if (stay.dischargedAt) throw new Refused(SUMMARY_MESSAGES.stayEnded);
        const current = await tx
          .select()
          .from(dischargeSummary)
          .where(eq(dischargeSummary.admissionId, admissionId))
          .for("update")
          .then(first);
        if (!current) throw new Refused("Save the discharge summary as a draft before signing it.");
        if (current.status !== "draft") throw new Refused("This discharge summary is already signed. Nothing more was recorded.");
        if (basis !== basisOf(current)) throw new Refused(SUMMARY_MESSAGES.stale);
        const gap = signingGap(current);
        if (gap) throw new Refused(`Not signed. ${gap}`);

        await claimSubmission(tx, sent);
        const now = new Date();
        await tx
          .update(dischargeSummary)
          .set({ status: "signed", signedBy: user.id, signedAt: now, updatedBy: user.id, updatedAt: now })
          .where(and(eq(dischargeSummary.id, current.id), eq(dischargeSummary.status, "draft")));
        await tx.insert(auditLog).values({
          at: now,
          userId: user.id,
          entity: "discharge_summary",
          entityId: current.id,
          patientId: stay.patientId,
          action: "signed",
          summary: `Discharge summary signed (${DISCHARGE_TYPE_LABEL[current.dischargeType as DischargeTypeCode]})`,
          changes: [{ field: "Status", from: "Draft", to: "Signed" }],
          reason: null,
        });
      })
    );
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    await flash(e.message, "error");
    redirect(back);
  }

  revalidatePath(back);
  revalidatePath("/summaries");
  revalidatePath(`/doctor/inpatients/${admissionId}`);
  await flash(SUMMARY_MESSAGES.signed);
  redirect(back);
}

/**
 * A signed correction beneath a signed discharge summary, with its reason.
 * The summary itself never changes. Audited in the same transaction; the same
 * form sent twice adds one addendum.
 */
export async function addDischargeSummaryAddendum(fd: FormData) {
  const user = await authorize(["doctor"], "addDischargeSummaryAddendum");
  const summaryId = parseId(str(fd, "summaryId"));
  if (!summaryId) redirect("/summaries");
  const reason = str(fd, "reason").trim();
  const text = str(fd, "text").replace(/\r\n/g, "\n").trim();

  const summary = await db
    .select({ id: dischargeSummary.id, admissionId: dischargeSummary.admissionId, status: dischargeSummary.status, patientId: encounter.patientId })
    .from(dischargeSummary)
    .innerJoin(admission, eq(admission.id, dischargeSummary.admissionId))
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .where(eq(dischargeSummary.id, summaryId))
    .then(first);
  if (!summary) redirect("/summaries");
  const back = summaryPath(summary.admissionId);
  if (summary.status === "draft") {
    await flash("A draft is corrected by saving it again; an addendum is for a signed summary.", "error");
    redirect(back);
  }
  if (!isAddendumReason(reason)) {
    await flash("Choose the reason for the addendum.", "error");
    redirect(back);
  }
  if (text.length < ADDENDUM_MIN) {
    await flash("Write at least a sentence for the addendum.", "error");
    redirect(back);
  }
  if (text.length > ADDENDUM_MAX) {
    await flash(`Keep the addendum under ${ADDENDUM_MAX} characters.`, "error");
    redirect(back);
  }
  const sent = submissionOf(fd, "addDischargeSummaryAddendum", user.id);

  await sentOnce(back, () =>
    db.transaction(async (tx) => {
      // Held while the addendum is written: a signed summary stays signed, so this only orders addenda.
      await tx.select({ id: dischargeSummary.id }).from(dischargeSummary).where(eq(dischargeSummary.id, summaryId)).for("share");
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.insert(dischargeSummaryAddendum).values({ dischargeSummaryId: summaryId, text, reason, authoredBy: user.id, createdAt: now });
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "discharge_summary",
        entityId: summaryId,
        patientId: summary.patientId,
        action: "addendum",
        summary: "Signed addendum added to a discharge summary",
        changes: [{ field: "Addendum", from: null, to: text }],
        reason,
      });
    })
  );

  revalidatePath(back);
  await flash(SUMMARY_MESSAGES.addendum);
  redirect(back);
}
