"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { desc, eq } from "drizzle-orm";
import { consultant, db, encounter, encounterPayer, patient, triage, first, one } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { keepCasualtyComplaint } from "@/lib/casualty-draft";
import { ARRIVAL_MODES, ENCOUNTER_STATUS_ORDER, TRIAGE_LEVELS, type EncounterStatus } from "@/lib/constants";
import { withParams, type TriageLevel } from "@/lib/scheduling";
import { flash } from "@/lib/flash";
import { inactiveConsultant } from "@/lib/consultant-specialties";
import { specialtyIsActive } from "@/lib/specialties";
import { lockPatient } from "@/lib/open-visits";
import { isDeadlock } from "@/lib/db/errors";
import { openArrivalRefusal, openCasualtyArrival } from "@/lib/casualty";
import { claimSubmission, sentOnce, submissionOf } from "@/lib/submission";

/** Refusal shown when a consultant's specialty has been deactivated in the master. */
const notOffered = (department: string) =>
  `${department} is inactive in the Specialties master and is not offered for booking. Choose another consultant.`;

/**
 * Casualty mutations: the arrival at the casualty door with its triage, which
 * opens an encounter.
 *
 * Patient appointments were retired on 17 Nov 2026 (hospital feedback step 2,
 * owner decision): patients come in person and join the OPD queue through
 * Book OPD Visit (bookOpdVisit). Booking, confirming, rescheduling,
 * cancelling, no-show, arrival and Mark Seen are no longer offered; the
 * appointment rows already on file stay as they are, read on the patient
 * record only. Doctors' non-patient events are the Calendar's
 * (`./calendar`).
 *
 * **An encounter is never written without its payer.** Billing inner-joins
 * `encounter_payer`; an encounter without one is invisible to the billing
 * counter and can never be collected on. The arrival writes the pair inside
 * one transaction, exactly as `bookOpdVisit` does, so the two rows land
 * together or not at all.
 */

/** The head of the encounter lifecycle, read from the canonical ordering. */
const INITIAL_STATUS: EncounterStatus = ENCOUNTER_STATUS_ORDER[0];

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

function field(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

function id(fd: FormData, key: string): number {
  const n = Number(field(fd, key));
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * The encounter and the payer that will settle it, written as one unit.
 * The casualty arrival opens its encounter through here, so the
 * billing contract is stated once and cannot be half-kept.
 */
async function openEncounter(
  tx: Tx,
  input: { patientId: number; department: string; consultantId: number; payerId: number; startedAt: Date }
): Promise<number> {
  const created = await tx
      .insert(encounter)
      .values({
        patientId: input.patientId,
        type: "opd",
        department: input.department,
        consultantId: input.consultantId,
        startedAt: input.startedAt,
        status: INITIAL_STATUS,
      })
      .returning({ id: encounter.id }).then(one);

  await tx.insert(encounterPayer).values({ encounterId: created.id, payerId: input.payerId });

  return created.id;
}

/* ── Casualty ─────────────────────────────────────────────────────────────── */

const LEVEL_VALUES = TRIAGE_LEVELS.map((l) => l.value) as readonly string[];

/** Thrown inside an arrival's transaction to roll it back: where to go, and the refusal to show (if any). */
class ArrivalRefused extends Error {
  constructor(
    readonly to: string,
    readonly refusal: string | null
  ) {
    super(refusal ?? "Not registered.");
  }
}

/**
 * Triage at the casualty door. An emergency arrival is an encounter like any
 * other — same payer contract, same forward-only status — with the acuity
 * assessment recorded against it. The board then reads red before amber before
 * green, whoever walked in first.
 *
 * One open arrival per patient (GAP-023, `openCasualtyArrival`): the patient's
 * row is locked first (`lockPatient`, as every writer of a same-day visit
 * does), then their casualty arrivals are read. One still to be seen and not
 * closed refuses this one, and the board opens with it highlighted. So two
 * staff triaging the same patient at the same moment, from two forms, open
 * one arrival: the second waits on the lock and then finds the first.
 *
 * The same form sent twice (back to back or at the same moment) is caught by
 * its one-time token first and told "Already recorded" (@/lib/submission).
 */
export async function registerCasualtyArrival(formData: FormData) {
  const staff = await authorize(["front_desk", "nurse"], "registerCasualtyArrival");
  const patientId = id(formData, "patientId");
  const consultantId = id(formData, "consultantId");
  const payerId = id(formData, "payerId");
  const level = field(formData, "level");
  const complaint = field(formData, "complaint");
  const arrivalModeRaw = field(formData, "arrivalMode");

  // Back to the intake after a refusal, with what was chosen (ids and the
  // acuity). The typed complaint goes back in a short-lived cookie, never the
  // URL (HMIS-106, owner decision D-21; see keepCasualtyComplaint).
  const back = withParams("/emergency/new", { refused: 1, patientId, consultantId, level });
  const backToIntake = async (): Promise<never> => {
    await keepCasualtyComplaint(complaint, patientId);
    redirect(back);
  };
  if (!patientId || !consultantId || !payerId) return backToIntake();
  if (!LEVEL_VALUES.includes(level) || !complaint) return backToIntake();
  // Only an arrival mode on the list (CR-P1, with D-35): one missing or off the
  // list is refused and nothing is written, never recorded as a walk-in.
  const arrivalMode = (ARRIVAL_MODES as readonly string[]).find((m) => m === arrivalModeRaw);
  if (!arrivalMode) return backToIntake();

  const doctor = await db.select().from(consultant).where(eq(consultant.id, consultantId)).then(first);
  if (!doctor) return backToIntake();
  if (!doctor.active) {
    await flash(inactiveConsultant(doctor.name), "error");
    return backToIntake();
  }
  if (!(await specialtyIsActive(doctor.department))) {
    await flash(notOffered(doctor.department), "error");
    return backToIntake();
  }

  const arrivedAt = new Date();
  const sent = submissionOf(formData, "registerCasualtyArrival", staff.id);

  let triageId: number;
  try {
    triageId = await sentOnce("/emergency", () =>
      db.transaction(async (tx) => {
        // The patient's row first: two arrivals for one patient are decided one
        // after the other, and the second sees the first.
        if (!(await lockPatient(tx, patientId))) throw new ArrivalRefused(back, null);
        // A replay of this very form stops here, before the refusal below
        // (which its own first submission would otherwise trigger).
        await claimSubmission(tx, sent);

        const open = (
          await tx
            .select({
              triageId: triage.id,
              level: triage.level,
              arrivedAt: triage.arrivedAt,
              status: encounter.status,
              patientName: patient.name,
            })
            .from(triage)
            .innerJoin(encounter, eq(encounter.id, triage.encounterId))
            .innerJoin(patient, eq(patient.id, encounter.patientId))
            .where(eq(encounter.patientId, patientId))
            .orderBy(desc(triage.arrivedAt), desc(triage.id))
        ).find((a) => openCasualtyArrival(a.status));
        // Thrown, so the claim of this form's token rolls back with the rest:
        // the form, sent again, is refused for the same reason, not "already
        // recorded".
        if (open) {
          throw new ArrivalRefused(withParams("/emergency", { arrived: open.triageId }), openArrivalRefusal(open, arrivedAt));
        }

        const encounterId = await openEncounter(tx, {
                patientId,
                department: doctor.department,
                consultantId,
                payerId,
                startedAt: arrivedAt,
              });

        const row = await tx
              .insert(triage)
              .values({
                encounterId,
                level: level as TriageLevel,
                complaint,
                arrivalMode,
                arrivedAt,
                triagedBy: staff.id,
              })
              .returning({ id: triage.id }).then(one);

        return row.id;
      })
    );
  } catch (e) {
    if (e instanceof ArrivalRefused) {
      if (e.refusal) {
        revalidatePath("/emergency");
        await flash(e.refusal, "error");
      }
      if (e.to === back) return backToIntake();
      redirect(e.to);
    }
    // Crossed with another write on this patient and lost: nothing was written.
    if (!isDeadlock(e)) throw e;
    await flash("This patient's record was being changed at the same moment. Nothing was registered; register the arrival again.", "error");
    return backToIntake();
  }

  // Registered: no complaint kept from an earlier refusal comes back.
  await keepCasualtyComplaint("");
  revalidatePath("/emergency");
  revalidatePath("/opd");
  revalidatePath("/nurse");
  revalidatePath("/doctor");
  revalidatePath("/patients");
  redirect(withParams("/emergency", { arrived: triageId }));
}
