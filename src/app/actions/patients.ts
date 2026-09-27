"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db, patient, encounter, encounterPayer, type Patient } from "@/lib/db";
import {
  ENCOUNTER_STATUS_ORDER,
  UHID_PREFIX,
  UHID_YEAR,
  type EncounterStatus,
} from "@/lib/constants";
import { flash } from "@/lib/flash";

/**
 * Registration (§ step 2) and OPD booking (§ step 3).
 *
 * Forward-only: a patient is registered once and a visit is booked once. There
 * is deliberately no update, cancel or delete path here — an encounter moves
 * forward through its lifecycle and nowhere else.
 */

/** RFH/2026/00042 — the serial is always five digits, zero padded. */
function formatUhid(serial: number): string {
  return `${UHID_PREFIX}/${UHID_YEAR}/${String(serial).padStart(5, "0")}`;
}

/**
 * The head of the forward-only lifecycle. Derived from the canonical ordering
 * rather than written as a string, so this file never disagrees with the badge.
 */
const INITIAL_STATUS: EncounterStatus = ENCOUNTER_STATUS_ORDER[0];

function field(fd: FormData, key: string): string {
  return String(fd.get(key) ?? "").trim();
}

/**
 * Step 2 — register a walk-in and land on their profile.
 *
 * The UHID serial follows the patient id, so the fifty-first registration is
 * RFH/2026/00051 and the number a clerk reads off a file matches the record.
 * Read and insert share one transaction: two clerks registering at the same
 * instant can never be handed the same serial.
 */
export async function registerPatient(formData: FormData) {
  const name = field(formData, "name");
  const age = Number(field(formData, "age"));
  const sex = field(formData, "sex") as Patient["sex"];
  const phone = field(formData, "phone");
  const address = field(formData, "address");
  const bloodGroup = field(formData, "bloodGroup") || null;
  const allergies = field(formData, "allergies") || null;

  const id = db.transaction((tx) => {
    const top = tx.select({ maxId: sql<number | null>`max(${patient.id})` }).from(patient).get();
    let serial = (top?.maxId ?? 0) + 1;

    // Ids are never reused — nothing in this application deletes a patient — so
    // max + 1 is already free. The walk is belt-and-braces against a demo seed
    // that numbers its UHIDs on some other basis.
    while (
      tx.select({ id: patient.id }).from(patient).where(eq(patient.uhid, formatUhid(serial))).get()
    ) {
      serial += 1;
    }

    const created = tx
      .insert(patient)
      .values({
        uhid: formatUhid(serial),
        name,
        age,
        sex,
        phone,
        address,
        bloodGroup,
        allergies,
        createdAt: new Date(),
      })
      .returning({ id: patient.id })
      .get();

    return created.id;
  });

  revalidatePath("/patients");
  await flash("Patient registered successfully.");
  redirect(`/patients/${id}`);
}

/**
 * Step 3 — book an OPD visit and put the patient in today's queue.
 *
 * The `encounter_payer` row is written in the same transaction as the encounter:
 * billing resolves every charge through it, so an encounter without a payer is
 * an encounter that cannot be billed.
 */
export async function bookOpdVisit(formData: FormData) {
  const patientId = Number(field(formData, "patientId"));
  const department = field(formData, "department");
  const consultantId = Number(field(formData, "consultantId"));
  const payerId = Number(field(formData, "payerId"));

  db.transaction((tx) => {
    const created = tx
      .insert(encounter)
      .values({
        patientId,
        type: "opd",
        department,
        consultantId,
        startedAt: new Date(),
        status: INITIAL_STATUS,
      })
      .returning({ id: encounter.id })
      .get();

    tx.insert(encounterPayer).values({ encounterId: created.id, payerId }).run();
  });

  revalidatePath("/opd");
  revalidatePath("/patients");
  revalidatePath(`/patients/${patientId}`);
  await flash("OPD visit booked. The patient has joined today's queue.");
  redirect("/opd");
}
