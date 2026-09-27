"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { db, patient, encounter, encounterPayer, type Patient, first, one } from "@/lib/db";
import {
  ENCOUNTER_STATUS_ORDER,
  UHID_PREFIX,
  UHID_YEAR,
  type EncounterStatus,
} from "@/lib/constants";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { diffFields, recordAudit } from "@/lib/audit";
import { BLOOD_GROUPS, EDIT_REASONS, SEXES } from "@/lib/constants";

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
  await authorize(["front_desk"]);
  const name = field(formData, "name");
  const age = Number(field(formData, "age"));
  const sex = field(formData, "sex") as Patient["sex"];
  const phone = field(formData, "phone");
  const address = field(formData, "address");
  const bloodGroup = field(formData, "bloodGroup") || null;
  const allergies = field(formData, "allergies") || null;

  const id = await db.transaction(async (tx) => {
      const top = await tx.select({ maxId: sql<number | null>`max(${patient.id})` }).from(patient).then(first);
      let serial = (top?.maxId ?? 0) + 1;

      // Ids are never reused — nothing in this application deletes a patient — so
      // max + 1 is already free. The walk is belt-and-braces against a demo seed
      // that numbers its UHIDs on some other basis.
      while (
        (await tx.select({ id: patient.id }).from(patient).where(eq(patient.uhid, formatUhid(serial))).then(first))
      ) {
        serial += 1;
      }

      const created = await tx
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
            .returning({ id: patient.id }).then(one);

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
  await authorize(["front_desk"]);
  const patientId = Number(field(formData, "patientId"));
  const department = field(formData, "department");
  const consultantId = Number(field(formData, "consultantId"));
  const payerId = Number(field(formData, "payerId"));

  await db.transaction(async (tx) => {
        const created = await tx
              .insert(encounter)
              .values({
                patientId,
                type: "opd",
                department,
                consultantId,
                startedAt: new Date(),
                status: INITIAL_STATUS,
              })
              .returning({ id: encounter.id }).then(one);

        await tx.insert(encounterPayer).values({ encounterId: created.id, payerId });
      });

  revalidatePath("/opd");
  revalidatePath("/patients");
  revalidatePath(`/patients/${patientId}`);
  await flash("OPD visit booked. The patient has joined today's queue.");
  redirect("/opd");
}

const PATIENT_FIELDS: Record<string, string> = {
  name: "Name",
  age: "Age",
  sex: "Sex",
  phone: "Mobile",
  address: "Address",
  bloodGroup: "Blood group",
  allergies: "Allergies",
};

/**
 * Correct a patient's registration details. The UHID never changes. Only the
 * fields that actually differ are written, and each change goes on the audit
 * trail with the reason given.
 */
export async function updatePatient(formData: FormData) {
  await authorize(["front_desk"]);
  const id = Number(field(formData, "id"));
  const before = await db.select().from(patient).where(eq(patient.id, id)).then(first);
  if (!before) redirect("/patients");
  const back = `/patients/${id}/edit`;

  const reason = field(formData, "reason");
  const sex = field(formData, "sex");
  const bloodGroup = field(formData, "bloodGroup") || null;
  const after = {
    name: field(formData, "name"),
    age: Number(field(formData, "age")),
    sex: sex as Patient["sex"],
    phone: field(formData, "phone"),
    address: field(formData, "address"),
    bloodGroup,
    allergies: field(formData, "allergies") || null,
  };

  if (
    !after.name ||
    !after.phone ||
    !after.address ||
    !Number.isInteger(after.age) ||
    after.age < 0 ||
    after.age > 120 ||
    !(SEXES as readonly string[]).includes(sex) ||
    (bloodGroup !== null && !(BLOOD_GROUPS as readonly string[]).includes(bloodGroup))
  ) {
    await flash("Some details are missing or not valid. Check the form and save again.", "error");
    redirect(back);
  }
  if (!(EDIT_REASONS as readonly string[]).includes(reason)) {
    await flash("Choose a reason for the change.", "error");
    redirect(back);
  }

  const changes = diffFields(before, after, PATIENT_FIELDS);
  if (changes.length === 0) {
    await flash("Nothing was changed.", "info");
    redirect(`/patients/${id}`);
  }

  await db.update(patient).set(after).where(eq(patient.id, id));
  await recordAudit({
    entity: "patient",
    entityId: id,
    patientId: id,
    action: "updated",
    summary: `Registration details corrected (${changes.map((c) => c.field.toLowerCase()).join(", ")})`,
    changes,
    reason,
  });

  revalidatePath("/patients");
  revalidatePath(`/patients/${id}`);
  await flash("Patient details updated. The change is on the record's history.");
  redirect(`/patients/${id}?tab=history`);
}
