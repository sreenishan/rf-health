"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db, admission, encounter, nursingNote, vitals, first } from "@/lib/db";
import type { EncounterStatus } from "@/lib/constants";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { isClosedVisit } from "@/lib/visit-closure";
import { ENDED_VISIT_NO_VITALS, visitEnded } from "@/lib/void-reopen";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/**
 * Nursing mutations — triage vitals off the OPD queue (§5.4) and the two things
 * a ward nurse adds to a chart during a shift (§5.8): an observation note and a
 * set of vitals.
 *
 * Forward-only throughout: nothing here updates or removes a row that already
 * exists, and the single status transition is guarded so a queue can never be
 * pulled backwards.
 *
 * Every vitals set and nursing note records the signed-in login that wrote it
 * (`recorded_by`, the user `authorize` returns), and the charts and the printed
 * prescription show it ("Recorded by ..."). The administrator records none of
 * them (D-09: clinical records are authored by clinical roles only).
 */

/** Status keys are typed, never loose literals — a typo fails the build. */
const WAITING: EncounterStatus = "waiting";
const VITALS_DONE: EncounterStatus = "vitals_done";

/** An empty box means "not taken" — every vitals column is nullable. */
function reading(form: FormData, name: string): string | null {
  const raw = form.get(name);
  const value = typeof raw === "string" ? raw.trim() : "";
  return value === "" ? null : value;
}

/** One set of observations, keyed to the encounter the reading belongs to, and to who took it. */
function vitalsRow(form: FormData, encounterId: number, recordedBy: number) {
  return {
    encounterId,
    recordedBy,
    bp: reading(form, "bp"),
    pulse: reading(form, "pulse"),
    temp: reading(form, "temp"),
    spo2: reading(form, "spo2"),
    weight: reading(form, "weight"),
    recordedAt: new Date(),
  };
}

/**
 * Triage at the OPD desk: file the reading, then hand the patient on to the
 * consulting room. The status update is conditional on `waiting` — if the
 * doctor has already called the patient in, the reading is still filed but the
 * encounter keeps the further-along status it earned.
 *
 * A visit closed without a consultation (Entered in Error, Left Without Being
 * Seen) takes no reading. The check reads the visit under its row lock, the
 * lock closeVisit takes, so a reading and a closure arriving together are
 * decided one after the other: the reading lands first (and Entered in Error
 * is then refused), or the visit is closed first and the reading is refused.
 *
 * Nor does a visit that has ended (owner decision 20 Oct 2026, completing
 * D-06): billed, or its bill voided, which reopens it for billing only, not
 * for care. Read under the same row lock the final bill takes, before the
 * form's token is claimed or anything is written, so a reading and a final
 * bill arriving together are decided one after the other too.
 */
export async function recordOpdVitals(formData: FormData) {
  const user = await authorize(["nurse"], "recordOpdVitals");
  const encounterId = Number(formData.get("encounterId"));
  const sent = submissionOf(formData, "recordOpdVitals", user.id);

  const outcome = await sentOnce("/nurse", () => db.transaction(async (tx) => {
    const enc = Number.isInteger(encounterId) && encounterId > 0
      ? await tx
          .select({ status: encounter.status, endedAt: encounter.endedAt })
          .from(encounter)
          .where(eq(encounter.id, encounterId))
          .for("update")
          .then(first)
      : undefined;
    if (!enc) return "missing" as const;
    if (isClosedVisit(enc.status)) return "closed" as const;
    if (visitEnded(enc)) return "ended" as const;

    // The same vitals form sent twice files one reading (@/lib/submission).
    await claimSubmission(tx, sent);
    await tx.insert(vitals).values(vitalsRow(formData, encounterId, user.id));

    await tx.update(encounter)
          .set({ status: VITALS_DONE })
          .where(and(eq(encounter.id, encounterId), eq(encounter.status, WAITING)));
    return "recorded" as const;
  }));
  if (outcome === "missing") redirect("/nurse");
  if (outcome === "closed") {
    revalidatePath("/nurse");
    await flash("Not recorded. This visit has been closed, so no vitals can be added to it.", "error");
    redirect("/nurse");
  }
  if (outcome === "ended") {
    revalidatePath("/nurse");
    await flash(ENDED_VISIT_NO_VITALS, "error");
    redirect("/nurse");
  }

  revalidatePath("/nurse");
  revalidatePath(`/nurse/vitals/${encounterId}`);
  await flash("Vitals recorded. The patient is ready for consultation.");
  redirect("/nurse");
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Inside a transaction: the admission a ward chart belongs to, while it is
 * still open, with its row locked until commit (SELECT ... FOR UPDATE, the row
 * discharge locks first and bed moves and round notes lock too). So an entry
 * and a discharge arriving together are decided one after the other (GAP-125):
 * the entry takes the lock first and is written, timed before the discharge
 * (which takes its time under the same lock), or it waits, finds the stay
 * discharged and writes nothing.
 */
async function lockOpenStay(tx: Tx, admissionId: number) {
  if (!Number.isInteger(admissionId) || admissionId <= 0) return "missing" as const;
  const row = await tx
      .select({ encounterId: admission.encounterId, dischargedAt: admission.dischargedAt })
      .from(admission)
      .where(eq(admission.id, admissionId))
      .for("update")
      .then(first);
  if (!row) return "missing" as const;
  if (row.dischargedAt) return "closed" as const;
  return row;
}

/**
 * Nothing was written: a stay that does not exist goes back to the ward list;
 * a discharged stay's chart is closed, and the nurse is told so on it.
 */
async function refuseEntry(outcome: "missing" | "closed", chart: string): Promise<never> {
  if (outcome === "missing") redirect("/nurse/inpatients");
  revalidatePath(chart);
  await flash("This patient has been discharged. The ward chart is closed to new entries.", "error");
  redirect(chart);
}

/** A shift observation on a ward chart. The same note form sent twice adds one note. */
export async function addNursingNote(formData: FormData) {
  const user = await authorize(["nurse"], "addNursingNote");
  const admissionId = Number(formData.get("admissionId"));
  const note = String(formData.get("note") ?? "").trim();
  const shift = String(formData.get("shift") ?? "");
  const chart = `/nurse/inpatients/${admissionId}`;
  const sent = submissionOf(formData, "addNursingNote", user.id);
  // An empty note is refused here, not only by the form's `required` (a form sent without its script).
  if (!note) {
    await flash("Nothing was saved. Write the observation first.", "error");
    redirect(chart);
  }

  const outcome = await sentOnce(chart, () =>
    db.transaction(async (tx) => {
      const stay = await lockOpenStay(tx, admissionId);
      if (typeof stay === "string") return stay;
      // Claimed under the stay's lock, just before the write (@/lib/submission).
      await claimSubmission(tx, sent);
      // Timed under the lock, so it is before any discharge that follows.
      await tx.insert(nursingNote).values({ admissionId, note, shift, recordedAt: new Date(), recordedBy: user.id });
      return "recorded" as const;
    })
  );
  if (outcome !== "recorded") await refuseEntry(outcome, chart);

  revalidatePath(chart);
  await flash("Nursing note added to the chart.");
  redirect(chart);
}

/**
 * Ward vitals. `vitals` keys on the encounter rather than the admission, so the
 * admission is resolved back to the encounter it was raised from — that keeps an
 * inpatient's ward readings on the same chart as the OPD triage reading that
 * started the visit.
 *
 * Admission does not touch the encounter status: the patient is already
 * `admitted`, and a set of observations is not a lifecycle event. Written
 * under the admission's row lock, as a nursing note is (GAP-125).
 *
 * The same vitals form sent twice adds one set; a later set, from the form as
 * the chart shows it again, is a new entry.
 */
export async function addWardVitals(formData: FormData) {
  const user = await authorize(["nurse"], "addWardVitals");
  const admissionId = Number(formData.get("admissionId"));
  const chart = `/nurse/inpatients/${admissionId}`;
  const sent = submissionOf(formData, "addWardVitals", user.id);

  const outcome = await sentOnce(chart, () =>
    db.transaction(async (tx) => {
      const stay = await lockOpenStay(tx, admissionId);
      if (typeof stay === "string") return stay;
      // Claimed under the stay's lock, just before the write (@/lib/submission).
      await claimSubmission(tx, sent);
      // Timed under the lock (vitalsRow stamps now), so it is before any discharge that follows.
      await tx.insert(vitals).values(vitalsRow(formData, stay.encounterId, user.id));
      return "recorded" as const;
    })
  );
  if (outcome !== "recorded") await refuseEntry(outcome, chart);

  revalidatePath(chart);
  await flash("Vitals added to the chart.");
  redirect(chart);
}
