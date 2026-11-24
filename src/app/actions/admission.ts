"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull, or, sql } from "drizzle-orm";
import { authorize } from "@/lib/auth";
import { admission, bed, bedOccupancy, db, encounter, first } from "@/lib/db";
import { ENDED_VISIT_NO_ADMISSION, visitEnded } from "@/lib/void-reopen";
import { isDeadlock } from "@/lib/db/errors";
import type { EncounterStatus } from "@/lib/constants";
import { flash } from "@/lib/flash";
import { lockPatient } from "@/lib/open-visits";
import { openStays } from "@/lib/open-stay";

const ADMISSION_ADVISED: EncounterStatus = "admission_advised";
const ADMITTED: EncounterStatus = "admitted";

/**
 * How far back "Admitted On" may reach. A sanity limit that catches a mistyped
 * date, not a policy. The admit page offers the same bound as the input's
 * `min` (MAX_BACKDATE_DAYS there), so keep the two in step.
 */
const MAX_BACKDATE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/**
 * "Admitted On" as typed on the form. Patients are routinely entered into the
 * system after they physically reached the ward, so the clerk may back-date the
 * stay; the value is captured once, at creation, and never edited afterwards.
 *
 * `<input type="datetime-local">` submits `YYYY-MM-DDTHH:mm` with no offset,
 * which `Date.parse` reads as local time — the same clock the ward runs on.
 * A future instant is clamped to now, and anything blank or unparseable falls
 * back to now, so the stay can never open in the future.
 */
function parseAdmittedAt(raw: FormDataEntryValue | null, now: Date): Date {
  const value = String(raw ?? "").trim();
  if (!value) return now;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return now;
  return ms > now.getTime() ? now : new Date(ms);
}

/**
 * The form carries whole minutes only, so a time in the same minute as a lower
 * bound counts as "at" the bound, not before it.
 */
function before(at: Date, bound: Date): boolean {
  return at.getTime() < Math.floor(bound.getTime() / MINUTE_MS) * MINUTE_MS;
}

/**
 * Thrown inside the transaction to roll the admission back. `to` is where the
 * clerk is sent; null means the encounter itself was no longer admittable.
 */
class AdmissionRefused extends Error {
  constructor(
    readonly to: string | null,
    /** Said to the clerk on the Admission Requests list, when `to` is null. */
    readonly refusal: string | null = null
  ) {
    super("Admission refused");
  }
}

/**
 * Step 6 — allocate a bed and open the inpatient stay.
 *
 * Writes four rows in one transaction: the encounter's move to IPD/admitted, the
 * bed's own status flag, the admission, and the bed occupancy that points at it.
 * Forward-only: there is no un-admit, and nothing here edits an existing stay.
 *
 * Two clerks can confirm at the same moment, and Postgres runs these at READ
 * COMMITTED, so nothing is read first and trusted later. Each claim names the
 * state it expects in its WHERE clause and must match exactly one row, or the
 * whole admission rolls back: the encounter must still be awaiting admission
 * (so it is admitted once), and the bed must still be vacant or reserved for
 * this request (so it holds one patient).
 *
 * One open stay per patient (HMIS-011). The patient's row is locked first
 * (`lockPatient`, the lock the OPD booking and arrival writers take too), then
 * the patient's open stays are read: if one is open, on this encounter or any
 * other, nothing is written and the clerk is sent back to the form, which names
 * the ward and bed the patient is in. Two clerks admitting two encounters of the
 * same patient at once queue on that lock, so the second sees the first's stay
 * and is refused.
 */
export async function admitPatient(formData: FormData) {
  await authorize(["front_desk"]);
  const encounterId = Number(formData.get("encounterId"));
  const bedId = Number(formData.get("bedId"));
  const admissionType = String(formData.get("admissionType") ?? "").trim();
  const attendantName = String(formData.get("attendantName") ?? "").trim();
  const attendantPhone = String(formData.get("attendantPhone") ?? "").trim();
  // The advance is taken as a Deposit receipt after admission (billing
  // payments, owner 24 Nov 2026), never typed here: advance_amount is written
  // as 0, and a posted advanceAmount is ignored. Stays admitted before keep
  // theirs, counted in their balance.
  const advanceAmount = 0;
  const now = new Date();
  const typedAt = parseAdmittedAt(formData.get("admittedAt"), now);

  if (!Number.isInteger(encounterId)) redirect("/admissions");
  const form = `/admissions/${encounterId}/admit`;
  if (!Number.isInteger(bedId)) redirect(`${form}?bed=missing`);
  if (before(typedAt, new Date(now.getTime() - MAX_BACKDATE_DAYS * DAY_MS))) {
    redirect(`${form}?when=old`);
  }

  // An encounter's patient never changes, so this read only names the row to
  // lock; the encounter's state is claimed under the lock below.
  const owner = await db
      .select({ patientId: encounter.patientId })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .then(first);
  if (!owner) redirect("/admissions");

  try {
    await db.transaction(async (tx) => {
          // The patient first: every admission of this patient, and every OPD
          // booking or arrival for them, waits here until this one commits.
          if (!(await lockPatient(tx, owner.patientId))) throw new AdmissionRefused(null);

          // Then the encounter. A second confirm of the same request (another
          // tab, a double click) waits on the lock above until the first
          // commits, then finds the status moved on and matches nothing. A
          // visit that has ended is never admitted (its bill was raised, or
          // raised and voided: reopened for billing only, D-06; the stay would
          // start already ended and refuse its own orders and round notes).
          const claimed = await tx
                .update(encounter)
                .set({ type: "ipd", status: ADMITTED })
                .where(
                  and(
                    eq(encounter.id, encounterId),
                    eq(encounter.patientId, owner.patientId),
                    eq(encounter.status, ADMISSION_ADVISED),
                    isNull(encounter.endedAt)
                  )
                )
                .returning({ id: encounter.id });
          if (claimed.length !== 1) {
            const current = await tx
                  .select({ status: encounter.status, endedAt: encounter.endedAt })
                  .from(encounter)
                  .where(eq(encounter.id, encounterId))
                  .then(first);
            const ended = current?.status === ADMISSION_ADVISED && visitEnded(current);
            throw new AdmissionRefused(null, ended ? ENDED_VISIT_NO_ADMISSION : null);
          }

          const existing = await tx
                .select({ id: admission.id })
                .from(admission)
                .where(eq(admission.encounterId, encounterId));
          if (existing.length > 0) throw new AdmissionRefused(null);

          // One open stay per patient: read under the patient's lock, so a stay
          // opened by another clerk a moment ago is seen here.
          if ((await openStays(owner.patientId, tx)).length > 0) {
            throw new AdmissionRefused(`${form}?stay=open`);
          }

          // Any bed this request was holding goes back to the ward (it may be
          // admitted into a different one), then the chosen bed is taken, but
          // only while it is still vacant or still reserved for this request.
          await tx.update(bed)
                  .set({ status: "vacant", reservedEncounterId: null, statusSince: typedAt })
                  .where(and(eq(bed.reservedEncounterId, encounterId), eq(bed.status, "reserved")));
          const taken = await tx
                .update(bed)
                .set({ status: "occupied", reservedEncounterId: null, statusNote: null, statusSince: typedAt })
                .where(
                  and(
                    eq(bed.id, bedId),
                    or(
                      eq(bed.status, "vacant"),
                      and(eq(bed.status, "reserved"), eq(bed.reservedEncounterId, encounterId))
                    )
                  )
                );
          if (taken.rowCount !== 1) throw new AdmissionRefused(`${form}?bed=taken`);

          // The bed row is held until commit, so its ledger cannot move under us.
          // An open occupancy means someone is still in the bed whatever its flag
          // says; otherwise this stay may not begin before the last one ended.
          const last = await tx
                .select({ toTs: bedOccupancy.toTs })
                .from(bedOccupancy)
                .where(eq(bedOccupancy.bedId, bedId))
                .orderBy(sql`${bedOccupancy.toTs} desc nulls first`)
                .limit(1)
                .then(first);
          if (last && !last.toTs) throw new AdmissionRefused(`${form}?bed=taken`);
          if (last?.toTs && before(typedAt, last.toTs)) {
            throw new AdmissionRefused(`${form}?when=bed&after=${last.toTs.getTime()}`);
          }
          // Same minute as the last discharge: start exactly where it ended.
          const admittedAt = last?.toTs && typedAt < last.toTs ? last.toTs : typedAt;

          // `admittedAt` and the occupancy's `fromTs` are deliberately the same
          // instant: bed-days on the bill count from `fromTs` and day-of-stay on
          // the board counts from `admittedAt`, and the two must never disagree.
          const inserted = await tx
                .insert(admission)
                .values({
                  encounterId,
                  admittedAt,
                  admissionType,
                  attendantName: attendantName || null,
                  attendantPhone: attendantPhone || null,
                  advanceAmount,
                })
                .returning({ id: admission.id });
          const admissionId = inserted[0].id;

          await tx.insert(bedOccupancy).values({ admissionId, bedId, fromTs: admittedAt, toTs: null });
        });
  } catch (e) {
    // Crossed with another clerk's bed change and lost: nothing was written.
    if (isDeadlock(e)) redirect(`${form}?bed=taken`);
    if (!(e instanceof AdmissionRefused)) throw e;
    revalidatePath("/admissions");
    revalidatePath("/beds");
    if (e.to) redirect(e.to);
    if (e.refusal) {
      await flash(e.refusal, "error");
      redirect("/admissions");
    }
    // Already admitted from another tab? Send the presenter to the board rather
    // than opening a second stay on the same encounter.
    const stay = await db
        .select({ id: admission.id })
        .from(admission)
        .where(eq(admission.encounterId, encounterId))
        .then(first);
    if (stay) redirect("/beds");
    await flash("This visit is no longer awaiting admission, so no bed was allotted.", "error");
    redirect("/admissions");
  }

  revalidatePath("/admissions");
  revalidatePath("/beds");
  redirect(`/beds?admitted=${bedId}`);
}
