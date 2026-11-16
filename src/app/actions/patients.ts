"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, desc, eq, getTableName, or, sql } from "drizzle-orm";
import { db, auditLog, formSubmission, patient, patientConsent, encounter, encounterPayer, type Patient, first, one } from "@/lib/db";
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { formatUhid } from "@/lib/numbering";
import { retryOnUhidClash } from "@/lib/uhid-allocation";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { diffFields } from "@/lib/audit";
import { clearRegistrationDraft, saveRegistrationDraft } from "@/lib/registration-draft";
import { REGISTRATION_CONSENT } from "@/lib/consent";
import { BLOOD_GROUPS, EDIT_REASONS, SEXES } from "@/lib/constants";
import { consultant } from "@/lib/db";
import { specialtyIsActive } from "@/lib/specialties";
import { inactiveConsultant, visitSpecialtyFor } from "@/lib/consultant-specialties";
import {
  acknowledgedVisits,
  awaitingAppointmentsToday,
  lockPatient,
  openVisitsToday,
  secondVisitConfirmed,
} from "@/lib/open-visits";
import { isDeadlock } from "@/lib/db/errors";
import { withParams } from "@/app/(app)/appointments/_lib/scheduling";
import { alreadySent, alreadySubmitted, claimSubmission, sentOnce, submissionOf, type Submission } from "@/lib/submission";

/**
 * Registration (§ step 2) and OPD booking (§ step 3).
 *
 * Forward-only: a patient is registered once and a visit is booked once. There
 * is deliberately no update, cancel or delete path here — an encounter moves
 * forward through its lifecycle and nowhere else.
 */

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
 * The year is the registration's own, in India time (formatUhid): a patient
 * registered at 00:10 IST on 1 January is a new year's UHID. Stored once,
 * never recomputed.
 *
 * The id is drawn first from the table's own sequence (`nextval`) and the row
 * is inserted with that id and the UHID made from it. A sequence hands every
 * caller a different number, so two clerks registering at the same instant get
 * different serials; reading max(id) + 1 instead would give both the same one,
 * even inside a transaction, because Postgres runs READ COMMITTED and neither
 * sees the other's uncommitted row.
 *
 * Consent: refused unless the clerk ticked the consent box. When ticked, the
 * consent row (wording, version, who, when) is written in the same transaction
 * as the patient. This is the only place the application creates a patient
 * (scheduling and casualty pick an existing one), so it is the only place
 * consent is taken.
 */
export async function registerPatient(formData: FormData) {
  const user = await authorize(["front_desk"]);
  const name = field(formData, "name");
  const age = Number(field(formData, "age"));
  const sex = field(formData, "sex") as Patient["sex"];
  const phone = field(formData, "phone");
  const address = field(formData, "address");
  const bloodGroup = field(formData, "bloodGroup") || null;
  const allergies = field(formData, "allergies") || null;

  // The consent box carries the version id of the wording it showed. Anything
  // else (unticked, a form from before consent was asked, another wording) is
  // no consent, and no patient is written without it.
  const consentGiven = formData.get("consent") === REGISTRATION_CONSENT.version;
  const draft = (consent: boolean) => ({
    name,
    age: field(formData, "age"),
    sex: field(formData, "sex"),
    phone,
    address,
    bloodGroup: bloodGroup ?? "",
    allergies: allergies ?? "",
    consent,
  });

  // The browser's `required` stops an unticked submit; this is the server's own
  // refusal for anything that gets past it. What was typed comes back with the
  // form (cookie, never the URL); the box stays unticked for the clerk to tick.
  if (!consentGiven) {
    await saveRegistrationDraft(draft(false));
    redirect("/patients/new?consent=required");
  }

  // The form's one-time token: the same registration form sent twice (back to
  // back or at the same moment, either path) registers one patient. A form
  // already sent lands on the patient it registered: the one written with its
  // token (registeredWith). Should that not be found, the record the path it
  // took would have written: on the confirmed "Register as a new patient"
  // path a further record of a known name and mobile (the newest), on the
  // plain path the first record of them (the earliest).
  const sent = submissionOf(formData, "registerPatient", user.id);
  const confirmed = formData.get("confirmDuplicate") === "1";
  const registeredBefore = async () => {
    await clearRegistrationDraft();
    const own = await registeredWith(sent);
    const match = own ? { id: own } : await findLikelyDuplicate(name, phone, confirmed ? "newest" : "earliest");
    return match ? `/patients/${match.id}` : "/patients";
  };

  // Likely the same person already registered (same name, same mobile number)?
  // Ask before creating a second record. Nothing is blocked or merged: the
  // clerk sees the match and either opens it or confirms a new registration.
  if (!confirmed) {
    const match = await findLikelyDuplicate(name, phone);
    if (match) {
      // The match is this very form's own registration, sent once already.
      if (await alreadySubmitted(sent)) await alreadySent(await registeredBefore());
      // The clerk did tick consent on this submission; the form puts their
      // tick back so "Register as a new patient" submits what they confirmed.
      await saveRegistrationDraft(draft(true));
      redirect(`/patients/new?duplicate=${match.id}`);
    }
  }

  // A clash on the patient's id or UHID (a row written outside the sequence
  // at the same moment) rolls the transaction back, token claim included, and
  // it is tried again with a new serial (retryOnUhidClash).
  const id = await sentOnce(registeredBefore, () => retryOnUhidClash(() => db.transaction(async (tx) => {
      // Claimed first: nothing below can refuse, and a second submission of
      // this form waits here for the first and then writes nothing.
      await claimSubmission(tx, sent);
      // The registration time: the record's created_at and its UHID's year.
      const now = new Date();
      // A sequence value is never handed out twice, so no other registration
      // can be given this serial. The check passes over a serial some earlier
      // row already holds, as its id or as its UHID (a seed, import or restore
      // that wrote rows outside the sequence), in one round trip; a skipped
      // sequence value is harmless. Register Patient's expected number passes
      // over the same serials (@/lib/uhid-allocation).
      let serial: number;
      for (;;) {
        const { rows } = await tx.execute<{ n: number }>(
          sql`select nextval(pg_get_serial_sequence(${getTableName(patient)}, 'id'))::int as n`
        );
        serial = Number(rows[0]?.n);
        if (!Number.isInteger(serial)) throw new Error("patient id sequence returned no value");
        const taken = await tx
              .select({ id: patient.id })
              .from(patient)
              .where(or(eq(patient.uhid, formatUhid(serial, now)), eq(patient.id, serial)))
              .limit(1)
              .then(first);
        if (!taken) break;
      }

      const created = await tx
            .insert(patient)
            .values({
              id: serial,
              uhid: formatUhid(serial, now),
              name,
              age,
              sex,
              phone,
              address,
              bloodGroup,
              allergies,
              createdAt: now,
            })
            .returning({ id: patient.id }).then(one);

      // The consent the clerk just confirmed, in the same transaction: the
      // patient and their consent commit together or not at all.
      await tx.insert(patientConsent).values({
        patientId: created.id,
        purpose: REGISTRATION_CONSENT.purpose,
        textVersion: REGISTRATION_CONSENT.version,
        consentText: REGISTRATION_CONSENT.text,
        given: true,
        recordedAt: now,
        recordedBy: user.id,
      });

      return created.id;
    })));

  await clearRegistrationDraft();
  revalidatePath("/patients");
  await flash("Patient registered successfully.");
  redirect(`/patients/${id}`);
}

/**
 * The patient a registration form's one-time token was claimed for. The claim
 * and the registration commit in one transaction, so the token's row and the
 * patient's consent row (written once, never updated) carry the same
 * inserting transaction id (xmin): that pairs a form with exactly the record
 * it wrote, whatever else was registered under the same name and mobile since.
 * Null without a token, or when no such row is found.
 */
async function registeredWith(sent: Submission): Promise<number | null> {
  if (!sent) return null;
  const { rows } = await db.execute<{ id: number }>(sql`
    select pc.patient_id as id
    from ${formSubmission} fs
    join ${patientConsent} pc on pc.xmin = fs.xmin and pc.recorded_by = fs.user_id
    where fs.token = ${sent.token} and fs.action = ${sent.action}
    limit 1
  `);
  const id = Number(rows[0]?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * An existing patient with the same name (ignoring case and spacing) and the
 * same mobile number (ignoring spaces and punctuation), or undefined. A soft
 * check for the counter, not identity resolution: different people can share
 * both, which is why the clerk can still register anyway. The earliest such
 * record, or with "newest" the latest (the one a form sent twice registered).
 */
async function findLikelyDuplicate(name: string, phone: string, which: "earliest" | "newest" = "earliest") {
  const digits = phone.replace(/\D/g, "");
  if (!name || !digits) return undefined;
  return await db
      .select({ id: patient.id })
      .from(patient)
      .where(
        and(
          sql`lower(regexp_replace(trim(${patient.name}), '\\s+', ' ', 'g')) = ${name.replace(/\s+/g, " ").toLowerCase()}`,
          sql`regexp_replace(${patient.phone}, '\\D', '', 'g') = ${digits}`
        )
      )
      .orderBy(which === "newest" ? desc(patient.id) : patient.id)
      .limit(1)
      .then(first);
}

/**
 * Step 3 — book an OPD visit and put the patient in today's queue.
 *
 * The `encounter_payer` row is written in the same transaction as the encounter:
 * billing resolves every charge through it, so an encounter without a payer is
 * an encounter that cannot be billed.
 *
 * Same-day visits (owner decision, see @/lib/open-visits). The patient's row is
 * locked first, then today's open visits are read:
 * - one with this consultant: refused, nothing written (this is also what makes
 *   a double click book one visit, not two: the second submission waits on the
 *   lock and then finds the first visit open);
 * - an appointment today with this consultant, still booked or confirmed:
 *   refused, nothing written. The patient reports for that appointment (Mark
 *   arrived), so the appointment and any follow-up it carries are kept, rather
 *   than a walk-in opened beside it;
 * - one with another consultant: refused back to the form with a warning naming
 *   it, unless the form posts confirmSecondVisit=1 from that warning together
 *   with the ids of the visits it named (acknowledgedVisits), and those still
 *   cover every open visit.
 */
export async function bookOpdVisit(formData: FormData) {
  await authorize(["front_desk"]);
  const patientId = Number(field(formData, "patientId"));
  const consultantId = Number(field(formData, "consultantId"));
  const payerId = Number(field(formData, "payerId"));
  const confirmedSecond = field(formData, "confirmSecondVisit") === "1";
  const acknowledged = acknowledgedVisits(field(formData, "acknowledgedVisits"));
  if (!Number.isInteger(patientId) || patientId <= 0) redirect("/patients");

  // The visit is filed under one of the consultant's own specialties (0020):
  // the department tab it was booked from when the consultant practises it,
  // else their primary. Never a posted department they do not hold: the
  // specialty decides the note template, the consultation fee and whether the
  // visit can go to surgery.
  const doctor = await db
      .select({ id: consultant.id, name: consultant.name, department: consultant.department, active: consultant.active })
      .from(consultant)
      .where(eq(consultant.id, consultantId))
      .then(first);
  if (doctor && !doctor.active) {
    await flash(inactiveConsultant(doctor.name), "error");
    redirect(`/patients/${patientId}/book-opd`);
  }
  const visitSpecialty = doctor ? await visitSpecialtyFor(doctor, field(formData, "department")) : null;
  if (!doctor || !visitSpecialty || !(await specialtyIsActive(visitSpecialty))) {
    await flash("Choose a consultant in a specialty that is offered for booking.", "error");
    redirect(`/patients/${patientId}/book-opd`);
  }
  const department = visitSpecialty;

  // Back to the form with what was chosen (ids only, nothing clinical).
  const back = (extra: Record<string, string | number | undefined>) =>
    withParams(`/patients/${patientId}/book-opd`, { department, consultantId, payerId: payerId || undefined, ...extra });

  type Outcome =
    | { kind: "no_patient" }
    | { kind: "same_consultant"; encounterId: number }
    | { kind: "appointment"; appointmentId: number }
    | { kind: "confirm" }
    | { kind: "retry" }
    | { kind: "booked"; second: boolean };

  let outcome: Outcome;
  try {
    outcome = await db.transaction(async (tx): Promise<Outcome> => {
        if (!(await lockPatient(tx, patientId))) return { kind: "no_patient" };

        const now = new Date();
        const open = await openVisitsToday(patientId, tx, now);
        const same = open.find((v) => v.consultantId === consultantId);
        if (same) return { kind: "same_consultant", encounterId: same.id };
        const booked = (await awaitingAppointmentsToday(patientId, tx, now)).find((a) => a.consultantId === consultantId);
        if (booked) return { kind: "appointment", appointmentId: booked.id };
        if (!secondVisitConfirmed(open, confirmedSecond, acknowledged)) return { kind: "confirm" };

        const created = await tx
              .insert(encounter)
              .values({
                patientId,
                type: "opd",
                department,
                consultantId,
                startedAt: now,
                status: INITIAL_STATUS,
              })
              .returning({ id: encounter.id }).then(one);

        await tx.insert(encounterPayer).values({ encounterId: created.id, payerId });
        return { kind: "booked", second: open.length > 0 };
      });
  } catch (e) {
    // Crossed with another write on this patient and lost: nothing was written.
    if (!isDeadlock(e)) throw e;
    outcome = { kind: "retry" };
  }

  if (outcome.kind === "no_patient") redirect("/patients");
  // Refusals come back to the form, which names the open visit (or today's
  // appointment) on the page.
  if (outcome.kind === "same_consultant") redirect(back({ openVisit: outcome.encounterId }));
  if (outcome.kind === "appointment") redirect(back({ appointment: outcome.appointmentId }));
  if (outcome.kind === "confirm") redirect(back({ confirmSecond: 1 }));
  if (outcome.kind === "retry") {
    await flash("This patient's record was being changed at the same moment. Nothing was booked; book the visit again.", "error");
    redirect(back({}));
  }

  revalidatePath("/opd");
  revalidatePath("/patients");
  revalidatePath(`/patients/${patientId}`);
  await flash(
    outcome.second
      ? "Second OPD visit booked. The patient has joined today's queue for this consultant as well."
      : "OPD visit booked. The patient has joined today's queue."
  );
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

/** How a value compares: blank and null are the same, everything else as text. */
const shown = (v: unknown): string | null =>
  v === null || v === undefined || v === "" ? null : String(v);

/**
 * Correct a patient's registration details. The UHID never changes. Only the
 * fields that actually differ are written, and each change goes on the audit
 * trail with the reason given.
 *
 * The form carries the values it was loaded with (`orig_*`). Only the fields
 * the user changed from those are written, and only if the record still holds
 * exactly what the form was loaded with: if anyone saved this patient since,
 * nothing is written and the user is asked to reload, so a stale tab can never
 * silently put back an older value. That condition is part of the UPDATE's
 * WHERE, and the update and its audit row commit together.
 */
export async function updatePatient(formData: FormData) {
  const user = await authorize(["front_desk"]);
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

  type Field = keyof typeof after;
  const fields = Object.keys(PATIENT_FIELDS) as Field[];
  const stale = async (): Promise<never> => {
    await flash(
      "These details were changed by someone else after you opened this form. Reload the page to see the current details, then make your change again.",
      "error"
    );
    redirect(back);
  };

  // A form without the loaded values predates this check; it cannot be trusted
  // not to overwrite a newer change.
  if (!fields.every((k) => formData.has(`orig_${k}`))) await stale();
  const loaded = Object.fromEntries(
    fields.map((k) => [k, shown(String(formData.get(`orig_${k}`) ?? ""))])
  ) as Record<Field, string | null>;

  const edited = fields.filter((k) => shown(after[k]) !== loaded[k]);
  if (edited.length === 0) {
    await flash("Nothing was changed.", "info");
    redirect(`/patients/${id}`);
  }
  if (diffFields(before, loaded, PATIENT_FIELDS).length > 0) await stale();

  const changes = diffFields(loaded, after, PATIENT_FIELDS);
  const set = Object.fromEntries(edited.map((k) => [k, after[k]])) as Partial<typeof after>;
  const column = (k: Field) => patient[k];

  const saved = await db.transaction(async (tx) => {
      const row = await tx
            .update(patient)
            .set(set)
            .where(
              and(
                eq(patient.id, id),
                // Still exactly what the form was loaded with, field by field.
                ...fields.map((k) => sql`coalesce(${column(k)}::text, '') = ${loaded[k] ?? ""}`)
              )
            )
            .returning({ id: patient.id }).then(first);
      if (!row) return false;

      // Written on this transaction rather than through recordAudit() (which
      // uses its own connection), so the correction and its history commit
      // together. Same row recordAudit() would write.
      await tx.insert(auditLog).values({
        at: new Date(),
        userId: user.id,
        entity: "patient",
        entityId: id,
        patientId: id,
        action: "updated",
        summary: `Registration details corrected (${changes.map((c) => c.field.toLowerCase()).join(", ")})`,
        changes,
        reason,
      });
      return true;
    });
  if (!saved) await stale();

  revalidatePath("/patients");
  revalidatePath(`/patients/${id}`);
  await flash("Patient details updated. The change is on the record's history.");
  redirect(`/patients/${id}?tab=history`);
}
