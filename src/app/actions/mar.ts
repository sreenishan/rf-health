"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db, admission, auditLog, encounter, medicationAdministration, medicationStop, prescription, first } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf } from "@/lib/submission";
import { checkDose, checkStopReason, istDayKey, lineStatus, marKind, marLine, OUTCOME_LABEL } from "@/lib/mar";
import { consultedAt } from "@/lib/mar-data";
import { fmtTime } from "@/lib/utils";

/**
 * The Medication Administration Record's two writes (owner decisions,
 * 28 Nov 2026; migration 0032; rules in @/lib/mar):
 *  - recordDose: a nurse or a doctor records a dose as given (with the time it
 *    was given), held, refused or missed (with a reason). Only ever inserted:
 *    one record per scheduled dose, and a recorded dose is never changed.
 *  - stopMedication: a doctor stops an inpatient medicine before its duration
 *    ends, with a reason, audited. Doses due after the stop leave the chart.
 * The administrator does neither (clinical, D-09: CLINICAL_ACTIONS).
 *
 * Both are written under the admission's row lock, the lock discharge takes
 * first (as nursing notes and ward vitals are, GAP-125), so a dose and a
 * discharge arriving together are decided one after the other. Neither
 * charges anything or moves stock.
 */

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** The chart the form came from: the ward chart or the inpatient chart of this stay, nothing else. */
function chartOf(formData: FormData, admissionId: number, role: string): string {
  const raw = String(formData.get("returnTo") ?? "");
  const day = String(formData.get("day") ?? "");
  const base =
    raw === `/doctor/inpatients/${admissionId}` || raw === `/nurse/inpatients/${admissionId}`
      ? raw
      : role === "doctor"
        ? `/doctor/inpatients/${admissionId}`
        : `/nurse/inpatients/${admissionId}`;
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${base}?day=${day}` : base;
}

/** The open stay and the line, both checked, under the admission's lock. */
async function lockLine(tx: Tx, admissionId: number, prescriptionId: number) {
  if (!Number.isInteger(admissionId) || admissionId <= 0 || !Number.isInteger(prescriptionId) || prescriptionId <= 0)
    return "missing" as const;
  const adm = await tx
    .select({ encounterId: admission.encounterId, admittedAt: admission.admittedAt, dischargedAt: admission.dischargedAt })
    .from(admission)
    .where(eq(admission.id, admissionId))
    .for("update")
    .then(first);
  if (!adm) return "missing" as const;
  if (adm.dischargedAt) return "closed" as const;
  const rx = await tx.select().from(prescription).where(eq(prescription.id, prescriptionId)).then(first);
  if (!rx || rx.encounterId !== adm.encounterId || !marLine(rx, adm, await consultedAt(tx, adm.encounterId))) return "not_on_chart" as const;
  const stop = await tx.select().from(medicationStop).where(eq(medicationStop.prescriptionId, prescriptionId)).then(first);
  return { adm, rx, stop: stop ?? null };
}

const REFUSED = {
  missing: "That stay or medicine was not found.",
  closed: "This patient has been discharged. The medication chart is closed to new entries.",
  not_on_chart: "That medicine is not on this patient's medication chart.",
} as const;

async function refuse(message: string, chart: string): Promise<never> {
  revalidatePath(chart.split("?")[0]);
  await flash(message, "error");
  redirect(chart);
}

/** A dose given, held, refused or missed. The same form sent twice records one. */
export async function recordDose(formData: FormData) {
  const user = await authorize(["nurse", "doctor"], "recordDose");
  const admissionId = Number(formData.get("admissionId"));
  const prescriptionId = Number(formData.get("prescriptionId"));
  const chart = chartOf(formData, admissionId, user.role);
  const sent = submissionOf(formData, "recordDose", user.id);
  const input = {
    dueAt: String(formData.get("dueAt") ?? ""),
    outcome: String(formData.get("outcome") ?? ""),
    administeredAt: String(formData.get("administeredAt") ?? ""),
    reason: String(formData.get("reason") ?? ""),
    note: String(formData.get("note") ?? ""),
  };

  const outcome = await sentOnce(chart, () =>
    db.transaction(async (tx) => {
      const found = await lockLine(tx, admissionId, prescriptionId);
      if (typeof found === "string") return { refused: REFUSED[found] };
      // The clock is read under the lock, so the dose is timed before any discharge that follows.
      const now = new Date();
      const checked = checkDose(input, found.rx, found.adm, found.stop?.stoppedAt ?? null, now);
      if (!checked.ok) return { refused: checked.error };
      await claimSubmission(tx, sent);
      const written = await tx
        .insert(medicationAdministration)
        .values({ ...checked.value, prescriptionId, admissionId, recordedBy: user.id, recordedAt: now })
        .onConflictDoNothing()
        .returning({ id: medicationAdministration.id });
      if (written.length === 0) return { refused: "That dose has already been recorded. The chart shows what was recorded." };
      return { done: checked.value, drug: found.rx.drugName };
    }),
  );
  if (typeof outcome.refused === "string") await refuse(outcome.refused, chart);
  const done = (outcome as { done: { dueAt: Date | null; outcome: keyof typeof OUTCOME_LABEL }; drug: string });

  revalidatePath(`/nurse/inpatients/${admissionId}`);
  revalidatePath(`/doctor/inpatients/${admissionId}`);
  const when = done.done.dueAt ? ` (due ${fmtTime(done.done.dueAt)})` : "";
  await flash(`${done.drug}${when}: recorded as ${OUTCOME_LABEL[done.done.outcome].toLowerCase()}.`);
  redirect(chart);
}

/** A doctor stops an inpatient medicine early, with a reason. Audited. */
export async function stopMedication(formData: FormData) {
  const user = await authorize(["doctor"], "stopMedication");
  const admissionId = Number(formData.get("admissionId"));
  const prescriptionId = Number(formData.get("prescriptionId"));
  const chart = chartOf(formData, admissionId, user.role);
  const sent = submissionOf(formData, "stopMedication", user.id);
  const reason = checkStopReason(String(formData.get("reason") ?? ""));
  if (!reason.ok) await refuse(reason.error, chart);

  const outcome = await sentOnce(chart, () =>
    db.transaction(async (tx) => {
      const found = await lockLine(tx, admissionId, prescriptionId);
      if (typeof found === "string") return { refused: REFUSED[found] };
      const now = new Date();
      // The same stop form sent again is "already sent", not a refusal.
      if (found.stop) return (await alreadySubmitted(sent)) ? { resent: true } : { refused: "This medicine has already been stopped." };
      if (marKind(found.rx.frequency) === "stat") return { refused: "A STAT dose is a single dose and is not stopped." };
      if (lineStatus(found.rx, found.adm, null, now) !== "active")
        return { refused: "This medicine's course has already ended." };
      await claimSubmission(tx, sent);
      const written = await tx
        .insert(medicationStop)
        .values({ prescriptionId, reason: (reason as { value: string }).value, stoppedBy: user.id, stoppedAt: now })
        .onConflictDoNothing()
        .returning({ id: medicationStop.id });
      if (written.length === 0) return { refused: "This medicine has already been stopped." };
      const enc = await tx.select({ patientId: encounter.patientId }).from(encounter).where(eq(encounter.id, found.adm.encounterId)).then(first);
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "prescription",
        entityId: prescriptionId,
        patientId: enc?.patientId ?? null,
        action: "discontinued",
        summary: `Inpatient medicine stopped: ${found.rx.drugName} ${found.rx.dose} ${found.rx.frequency}`,
        changes: [{ field: "Status", from: "Active", to: "Stopped" }],
        reason: (reason as { value: string }).value,
      });
      return { done: found.rx.drugName, day: istDayKey(now) };
    }),
  );
  if ("resent" in outcome) await alreadySent(chart);
  if (typeof outcome.refused === "string") await refuse(outcome.refused, chart);

  revalidatePath(`/nurse/inpatients/${admissionId}`);
  revalidatePath(`/doctor/inpatients/${admissionId}`);
  await flash(`${(outcome as { done: string }).done} stopped. Doses due after now are off the chart.`);
  redirect(chart);
}
