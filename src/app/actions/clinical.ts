"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, asc, eq, inArray, isNotNull, isNull, ne, type SQL } from "drizzle-orm";
import {
  db,
  admission,
  appUser,
  auditLog,
  bed,
  bedOccupancy,
  billLine,
  clinicalNote,
  consultant,
  dischargeSummary,
  noteAddendum,
  encounter,
  appointment,
  labOrder,
  prescription,
  radiologyOrder,
  drug,
  service, first, type Drug } from "@/lib/db";
import { BILL_CATEGORIES, ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { composeNoteForDepartment, encounterNoteTemplate } from "@/lib/specialties";
import {
  SHOWN_FIELDS_INPUT,
  checkTemplateValues,
  getTemplate,
  isNoteTemplateKey,
  specialtyValues,
  type ClinicalTemplate,
  type ComposedNote,
} from "@/lib/templates";
import { templateVersionId } from "@/lib/template-versions";
import { specialtiesOf } from "@/lib/consultant-specialties";
import { NOTE_MODE_KEY } from "@/lib/templates/payload";
import { authorize, getCurrentUser } from "@/lib/auth";
import { DISCHARGE_TEMPLATE_KEY, collectTemplatePayload } from "@/app/(app)/doctor/_lib/notes";
import { DISCHARGE_TYPE_LABEL, SUMMARY_MESSAGES } from "@/lib/discharge";
import { flash } from "@/lib/flash";
import { drugLabel, exactStockMatch, samePrescribedDrug } from "@/lib/drug-identity";
import { DRUG_NAME_MAX, NOT_STOCKED, prescriptionLineError } from "@/lib/prescribing";
import { lockUnbilledEncounter } from "@/lib/billing";
import { isClosedVisit } from "@/lib/visit-closure";
import { ENDED_VISIT_NO_ADMISSION, visitEnded } from "@/lib/void-reopen";
import {
  alreadySent,
  alreadySubmitted,
  claimSubmission,
  sentOnce,
  submissionOf,
  type Submission,
} from "@/lib/submission";
import { fmtDateTime } from "@/lib/utils";
import { handoverConsultants } from "@/lib/stay-movements";
import { ROUND_NOTE_STAY_ENDED } from "@/lib/ward-notes";
import { ALLERGY_WARNING, OVERRIDE_REASON_MAX, allergyAck, matchAllergies, matchList, type AllergyMatch } from "@/lib/allergy-match";
import { allergySourceOf } from "@/lib/patient-allergies";
import { clearRxDraft, keepRxDraft } from "@/lib/rx-draft";
import { inferModality, isImagingService, type RadiologyStage } from "@/app/(app)/radiology/_lib/studies";

/**
 * Every clinical mutation the doctor makes (§5.5, §5.9). Forward-only: a note
 * is signed once and never edited, an order is raised and never withdrawn, and
 * a status only ever moves further down the lifecycle — never back.
 */

const num = (fd: FormData, key: string) => Number(fd.get(key));
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/**
 * Internal navigation target, defaulting safely if the field is absent. Only a
 * same-origin path: "//host" or a backslash form would leave the site.
 */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return /^\/(?![/\\])[^\\\x00-\x20\x7f]*$/.test(to) ? to : fallback;
}

const LABORATORY: (typeof BILL_CATEGORIES)[number] = "Laboratory";
const ORDERED = "ordered" satisfies RadiologyStage;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Inside a transaction: take the unbilled-encounter lock (the one every charge
 * and the final bill take) and say whether the visit still takes orders. It
 * does not once it is billed, or once it has ended (discharge ends a stay;
 * closing a visit as Entered in Error or Left Without Being Seen ends it).
 * The `ended_at` read comes after the lock, so a discharge committing in
 * between is seen rather than raced.
 */
async function lockOpenEncounter(tx: Tx, encounterId: number): Promise<boolean> {
  if (!Number.isInteger(encounterId) || encounterId <= 0) return false;
  if (!(await lockUnbilledEncounter(tx, encounterId))) return false;
  const row = await tx
    .select({ endedAt: encounter.endedAt })
    .from(encounter)
    .where(eq(encounter.id, encounterId))
    .then(first);
  return !!row && !row.endedAt;
}

/**
 * The one status guard in this file. The encounter moves to `to` only if its
 * status *at the moment of the write* lies strictly behind `to`, so a
 * re-submitted form or a stale tab can never drag an encounter backwards. The
 * condition lives in the UPDATE itself rather than in an earlier read, because
 * another request can move the status between a read and the write.
 */
async function setStatus(
  exec: Pick<typeof db, "update">,
  encounterId: number,
  to: EncounterStatus,
  /** A further condition the row must meet at the moment of the write. */
  also?: SQL
): Promise<void> {
  const behind = ENCOUNTER_STATUS_ORDER.slice(0, ENCOUNTER_STATUS_ORDER.indexOf(to));
  if (behind.length === 0) return;
  await exec.update(encounter)
          .set({ status: to })
          .where(and(eq(encounter.id, encounterId), inArray(encounter.status, behind), also));
}

/**
 * The template a submitted note was written in: the one its form rendered,
 * posted as `templateKey`, when that is a note template; otherwise the
 * encounter's (see `encounterNoteTemplate`). So the saved payload always
 * matches its template, even if the specialty's template was changed in the
 * master while the form was open.
 */
async function submittedTemplate(
  fd: FormData,
  enc: { id: number; department: string }
): Promise<ClinicalTemplate> {
  const posted = str(fd, "templateKey");
  return isNoteTemplateKey(posted) ? getTemplate(posted) : await encounterNoteTemplate(enc);
}

/**
 * A templated note's payload as it will be signed, or why it is refused: the
 * template's values checked on the server (required fields, numbers within
 * their range, choices from their list, lens powers; keys the template does not
 * have dropped; `checkTemplateValues`), then the specialty's own fields checked
 * against the master (`composeNoteForDepartment`). Nothing is written here.
 */
async function composeTemplatedNote(
  fd: FormData,
  template: ClinicalTemplate,
  mode: "consult" | "round",
  department: string,
  { requireFields = true }: { requireFields?: boolean } = {}
): Promise<ComposedNote> {
  const posted = collectTemplatePayload(fd);
  const checked = checkTemplateValues(template, mode, posted, { requireFields });
  if (!checked.ok) return checked;
  return composeNoteForDepartment(
    { ...checked.values, ...specialtyValues(posted) },
    department,
    str(fd, SHOWN_FIELDS_INPUT)
  );
}

/* ── Consultation ────────────────────────────────────────────────────────── */

/** Queue → consultation screen. Marks the patient as being seen right now. */
export async function openConsultation(fd: FormData) {
  await authorize(["doctor"], "openConsultation");
  const encounterId = num(fd, "encounterId");
  await setStatus(db, encounterId, "in_consultation");

  revalidatePath("/doctor");
  redirect(`/doctor/consult/${encounterId}`);
}

/**
 * Sign the consultation note and close the consultation.
 *
 * The note form carries `intent` on its submit buttons: `sign` finishes the
 * consultation, `advise` finishes it *and* raises the admission request the
 * front desk picks up (§5.6). Both arrive with the same `f_*` payload, so the
 * doctor never loses a written note by choosing the second button.
 *
 * The note's specialty fields are checked here, before anything is written: a
 * required one left empty, or fields the administrator changed while the form
 * was open, refuse the signature with a message and the doctor lands back on
 * the form, where the draft keeper puts back what was typed.
 */
export async function saveConsultationNote(fd: FormData) {
  const user = await authorize(["doctor"], "saveConsultationNote");
  await finishConsultation(fd, str(fd, "intent") === "advise" ? "advise" : "sign", submissionOf(fd, "saveConsultationNote", user.id), true);
}

/** "Advise Admission" once the note is already signed and read-only. */
export async function adviseAdmission(fd: FormData) {
  const user = await authorize(["doctor"], "adviseAdmission");
  await finishConsultation(fd, "advise", submissionOf(fd, "adviseAdmission", user.id), false);
}

/**
 * The same note form (or Advise Admission form) sent twice signs and advances
 * once: its one-time token is claimed under the encounter lock, before
 * anything is written, and a second submission is told "Already recorded"
 * (@/lib/submission).
 *
 * `noteForm`: the post carries the note form (Sign & Save Note, Sign & Advise
 * Admission), so the template's required fields are asked for. Advise
 * Admission on a signed note carries no note form.
 */
async function finishConsultation(fd: FormData, intent: "sign" | "advise", sent: Submission, noteForm: boolean) {
  const encounterId = num(fd, "encounterId");
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!enc) redirect("/doctor");
  const done = intent === "advise" ? "/doctor" : `/doctor/consult/${encounterId}`;

  const template = await submittedTemplate(fd, enc);
  const note = await composeTemplatedNote(fd, template, "consult", enc.department, { requireFields: noteForm });
  const user = await getCurrentUser();

  // Signed once. The encounter row is locked while the check and the insert
  // run, so of a double click or two tabs signing at once, one writes the note
  // and the other then finds it signed and only advances the status. A visit
  // closed without a consultation (read under the same lock closeVisit takes)
  // takes no note. Admission is not advised on a visit that has ended (billed,
  // or its bill voided: reopened for billing only, D-06), read under the same
  // lock the final bill and the void take.
  // The specialty the note form was drawn for (absent on Advise Admission's own form).
  const renderedFor = str(fd, "department");
  const outcome = await sentOnce(done, () => db.transaction(async (tx) => {
        const locked = await tx.select({ status: encounter.status, endedAt: encounter.endedAt })
                .from(encounter)
                .where(eq(encounter.id, encounterId))
                .for("update")
                .then(first);
        if (locked && isClosedVisit(locked.status)) return "closed" as const;
        if (intent === "advise" && locked && visitEnded(locked)) return "ended" as const;
        // Any consultation or round note on the visit (everything but a discharge summary).
        const signed = await tx
              .select({ id: clinicalNote.id })
              .from(clinicalNote)
              .where(
                and(
                  eq(clinicalNote.encounterId, encounterId),
                  ne(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY)
                )
              )
              .limit(1);
        // From here on this form writes (the note, or only the status move that
        // follows it): once per form.
        if (signed.length > 0) {
          await claimSubmission(tx, sent);
          return "already_signed" as const;
        }
        // The template and the specialty fields were chosen for the visit's
        // specialty when the form was drawn (posted as `department`) and read
        // above, before this lock. A specialty change in between
        // (changeVisitSpecialty, under this lock) would file this note under
        // the wrong one: refused, so the doctor reloads the form.
        if (locked && note.ok && note.hasValues) {
          const now = await tx.select({ department: encounter.department }).from(encounter).where(eq(encounter.id, encounterId)).then(first);
          if (now && (now.department !== enc.department || (renderedFor && now.department !== renderedFor))) {
            return "specialty_changed" as const;
          }
        }
        if (!note.ok) return "refused" as const;
        await claimSubmission(tx, sent);
        if (note.hasValues) {
          await tx.insert(clinicalNote)
                  .values({
                    encounterId,
                    templateKey: template.key,
                    payload: { ...note.payload, [NOTE_MODE_KEY]: "consult" },
                    authoredBy: user?.id ?? null,
                    createdAt: new Date(),
                    signed: true,
                    // The definition it is signed in (0019), stored with it.
                    signedAt: new Date(),
                    signedBy: user?.id ?? null,
                    templateVersionId: await templateVersionId(tx, template),
                  });
        }
        return "signed" as const;
      }));
  if (outcome === "closed") {
    await flash("Not signed. This visit has been closed, so no note can be added to it.", "error");
    redirect(`/doctor/consult/${encounterId}`);
  }
  if (outcome === "ended") {
    await flash(ENDED_VISIT_NO_ADMISSION, "error");
    redirect(`/doctor/consult/${encounterId}`);
  }
  if (outcome === "specialty_changed") {
    await flash(
      "Not signed. This visit's specialty was changed while the note was open, so its note form has changed. Reload the page, check the note and sign again.",
      "error"
    );
    redirect(`/doctor/consult/${encounterId}`);
  }
  if (outcome === "refused" && !note.ok) {
    await flash(note.error, "error");
    redirect(`/doctor/consult/${encounterId}`);
  }

  // Admission advised only while the visit has not ended (a bill raised and
  // voided after the check above would otherwise reopen it into admission).
  await setStatus(
    db,
    encounterId,
    intent === "advise" ? "admission_advised" : "consulted",
    intent === "advise" ? isNull(encounter.endedAt) : undefined
  );

  revalidatePath("/", "layout");
  await flash(
    intent === "advise"
      ? "Note signed. Admission advised; the front desk will allot a bed."
      : "Consultation note signed and saved."
  );
  redirect(done);
}

/* ── Visit specialty (Specialty EMR Phase 2) ─────────────────────────────── */

/** Refusal wording, shared with the consultation screen. */
const SPECIALTY_LOCKED = "Not changed. A note has already been written on this visit, so its specialty stays as it is.";

/**
 * Before the first note on a visit, file it under another of its consultant's
 * active specialties (a doctor who practises several, 0020). The visit's note
 * template then follows the new specialty (`encounterNoteTemplate` reads
 * `encounter.department` until a note pins it). An audited update of
 * `encounter.department`, made under the encounter's row lock, and refused:
 * once any note exists on the visit (forward-only: a written note's template
 * is never swapped); on a visit that has ended, been billed or been closed; and
 * for a specialty the consultant does not practise now, for an inactive
 * consultant, and on anything but an OPD visit (a stay's specialty is set at
 * admission). The visit's appointment, if it came from one, is filed under the
 * new specialty with it. The same form sent twice changes it once ("already").
 * A consultation signed at the same time is refused if it was drawn for the
 * old specialty (`finishConsultation`, under the same lock).
 */
export async function changeVisitSpecialty(fd: FormData) {
  const doctor = await authorize(["doctor"], "changeVisitSpecialty");
  const encounterId = num(fd, "encounterId");
  const to = str(fd, "department");
  const back = `/doctor/consult/${encounterId}`;
  if (!Number.isInteger(encounterId) || encounterId <= 0) redirect("/doctor");

  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!enc) redirect("/doctor");
  if (enc.type !== "opd") {
    await flash("Not changed. Only an outpatient visit's specialty can be changed here.", "error");
    redirect(back);
  }
  const who = await db
    .select({ id: consultant.id, name: consultant.name, department: consultant.department, active: consultant.active })
    .from(consultant)
    .where(eq(consultant.id, enc.consultantId))
    .then(first);
  if (who && !who.active) {
    await flash(`Not changed. ${who.name} is marked inactive in the masters, so the visit stays under ${enc.department}.`, "error");
    redirect(back);
  }
  const offered = who ? await specialtiesOf(who) : [];
  if (!to || !offered.includes(to)) {
    await flash(
      `Not changed. Choose one of ${who?.name ?? "the consultant"}'s active specialties for this visit.`,
      "error"
    );
    redirect(back);
  }

  const outcome = await db.transaction(async (tx) => {
    const locked = await tx
      .select({
        department: encounter.department,
        status: encounter.status,
        endedAt: encounter.endedAt,
        patientId: encounter.patientId,
        type: encounter.type,
      })
      .from(encounter)
      .where(eq(encounter.id, encounterId))
      .for("update")
      .then(first);
    if (!locked) return "gone" as const;
    if (locked.type !== "opd") return "not_opd" as const;
    if (isClosedVisit(locked.status) || locked.endedAt || locked.status === "billed") return "ended" as const;
    const anyNote = await tx
      .select({ id: clinicalNote.id })
      .from(clinicalNote)
      .where(eq(clinicalNote.encounterId, encounterId))
      .limit(1);
    if (anyNote.length > 0) return "locked" as const;
    // The consultation is charged by the visit's specialty: once a charge is
    // posted, the specialty it was priced under stays.
    const charged = await tx.select({ id: billLine.id }).from(billLine).where(eq(billLine.encounterId, encounterId)).limit(1);
    if (charged.length > 0) return "charged" as const;
    if (locked.department === to) return "same" as const;
    await tx.update(encounter).set({ department: to }).where(eq(encounter.id, encounterId));
    // The appointment the visit came from, if any, follows it.
    const appts = await tx
      .update(appointment)
      .set({ department: to })
      .where(and(eq(appointment.encounterId, encounterId), ne(appointment.department, to)))
      .returning({ id: appointment.id });
    await tx.insert(auditLog).values({
      at: new Date(),
      userId: doctor.id,
      entity: "encounter",
      entityId: encounterId,
      patientId: locked.patientId,
      action: "specialty_changed",
      summary: `Visit specialty changed from ${locked.department} to ${to} before the first note`,
      changes: [
        { field: "Specialty", from: locked.department, to },
        ...(appts.length > 0 ? [{ field: "Appointment specialty", from: locked.department, to }] : []),
      ],
      reason: null,
    });
    return "changed" as const;
  });
  if (outcome === "gone") redirect("/doctor");
  if (outcome === "not_opd") {
    await flash("Not changed. Only an outpatient visit's specialty can be changed here.", "error");
    redirect(back);
  }
  if (outcome === "ended") {
    await flash("Not changed. This visit has ended or been closed, so its specialty stays as it is.", "error");
    redirect(back);
  }
  if (outcome === "locked") {
    await flash(SPECIALTY_LOCKED, "error");
    redirect(back);
  }
  if (outcome === "charged") {
    await flash("Not changed. Charges have already been posted on this visit under its specialty, so it stays as it is.", "error");
    redirect(back);
  }
  if (outcome === "same") {
    await flash(`This visit is already filed under ${to}.`, "info");
    redirect(back);
  }

  revalidatePath(back);
  revalidatePath("/doctor");
  await flash(`Visit specialty changed to ${to}. The note follows its template.`);
  redirect(back);
}

/* ── Orders ──────────────────────────────────────────────────────────────── */

/**
 * Raise one investigation against the encounter. Name and rate are copied off
 * the service master at the moment of ordering, so a later price revision never
 * rewrites an order that has already been raised.
 *
 * Routed by the service master (`isImagingService`): a laboratory test becomes
 * a `lab_order` for the laboratory worklist; an imaging study becomes a
 * `radiology_order` (status ordered, modality from the study, the optional
 * clinical history the consultant typed) straight onto the Radiology worklist,
 * and never a lab order. Billing charges that radiology order once (see
 * `unbilledItemsOf` in `@/lib/billing`).
 *
 * Either order records the doctor's login that raised it (`ordered_by`, 0018),
 * which the laboratory and radiology worklists name ("Ordered by Dr X").
 *
 * Only on a visit that is still open: once it has been billed, or the stay has
 * ended at discharge, nothing new may land on it. That check runs under the
 * same encounter lock as posting and the final bill, so an order either lands
 * before the bill closes or is refused.
 */
export async function addLabOrder(fd: FormData) {
  const user = await authorize(["doctor"], "addLabOrder");
  const encounterId = num(fd, "encounterId");
  const to = backTo(fd, `/doctor/consult/${encounterId}`);
  // The same order form sent twice raises one order; the pad shows a new form
  // (a new token) for the next one.
  const sent = submissionOf(fd, "addLabOrder", user.id);
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  const imaging = !!svc && isImagingService(svc);
  if (!svc || (!imaging && svc.category !== LABORATORY)) {
    await flash("Choose an investigation from the list.", "error");
    redirect(to);
  }
  // Clinical history travels only with an imaging study; a lab order has no column for it.
  const clinicalHistory = imaging ? str(fd, "clinicalHistory").slice(0, 500) || null : null;

  const placed = await sentOnce(to, () => db.transaction(async (tx) => {
    if (!(await lockOpenEncounter(tx, encounterId))) return false;
    await claimSubmission(tx, sent);
    const orderedAt = new Date();
    if (imaging) {
      await tx.insert(radiologyOrder).values({
        encounterId,
        studyName: svc.name,
        modality: inferModality(svc.name),
        rate: svc.rate,
        clinicalHistory,
        orderedAt,
        status: ORDERED,
        // The ordering doctor (0018), named on the worklists.
        orderedBy: user.id,
      });
    } else {
      await tx.insert(labOrder).values({
        encounterId,
        testName: svc.name,
        rate: svc.rate,
        orderedAt,
        orderedBy: user.id,
      });
    }
    return true;
  }));
  if (!placed) {
    await flash("This visit is closed. No further investigations can be ordered on it.", "error");
    redirect(to);
  }

  revalidatePath(to);
  if (imaging) revalidatePath("/radiology");
  await flash(imaging ? "Imaging study ordered. It is on the Radiology worklist." : "Investigation ordered.");
  redirect(to);
}

/**
 * Add one drug to the encounter's prescription, from the consultation screen or
 * the inpatient chart. Every field is required: what is stored is what the
 * prescriber entered or chose.
 *
 * The drug is chosen from the drug master, and the line stores that item's id
 * (`drug_id`), which is what pharmacy dispenses against: never a drug matched
 * by name. A drug the hospital pharmacy does not stock is written as free text
 * under "Not stocked here"; free text naming exactly a stocked item (same form,
 * ingredients and strength) is refused, so a stocked drug is always prescribed
 * by its id. Dose, frequency and duration must be on the pad's lists and the
 * quantity, in the drug's dispensing unit, within the line ceiling
 * (`prescriptionLineError`). A second line of a drug already on this
 * encounter's prescription needs the prescriber's confirmation.
 *
 * Refused once the visit is billed or has ended (a discharged stay), under the
 * same encounter lock as the final bill, so a drug can never be added to a
 * closed visit by a stale tab. The duplicate check reads the lines under that
 * lock too.
 *
 * The same prescription form sent twice (back to back or at the same moment)
 * adds one line, "Add it again" ticked or not: its one-time token is claimed
 * under the encounter lock, after the refusals and just before the insert,
 * and the second submission is told "Already recorded" (@/lib/submission).
 * The pad shows a new form (a new token) for the next drug.
 *
 * The allergy check (OD-5): inside the same transaction, after the duplicate
 * check and before the token is claimed, the drug is matched against every
 * allergy on the patient's banner, verified or not, and the registration text
 * (@/lib/allergy-match). A match is never silently saved: the line is added
 * only with an override reason posted against exactly the matches the warning
 * showed (`allergyAck`), and the reason is written to the audit trail in the
 * same transaction. A post without it (a crafted one, or a warning gone stale
 * because an allergy was recorded meanwhile) adds nothing; the pad comes back
 * with the drug chosen and the warning showing (@/lib/rx-draft).
 *
 * The prescription row has no prescriber column, so nothing here records who
 * added the drug (deferred schema change); an override's audit row does.
 */
export async function addPrescription(fd: FormData) {
  const user = await authorize(["doctor"], "addPrescription");
  const encounterId = num(fd, "encounterId");
  const to = backTo(fd, `/doctor/consult/${encounterId}`);
  const sent = submissionOf(fd, "addPrescription", user.id);
  const choice = str(fd, "drugId");
  const dose = str(fd, "dose");
  const frequency = str(fd, "frequency");
  const duration = str(fd, "duration");
  const quantity = num(fd, "quantity");
  const duplicateConfirmed = str(fd, "confirmDuplicate") === "yes";
  const postedAck = str(fd, "allergyAck");
  const overrideReason = str(fd, "allergyOverrideReason").replace(/\s+/g, " ");
  if (overrideReason.length > OVERRIDE_REASON_MAX) {
    await flash(ALLERGY_WARNING.reasonTooLong, "error");
    redirect(to);
  }

  const drugs = await db.select().from(drug);
  let chosen: Drug | null = null;
  let drugName = "";
  if (choice === NOT_STOCKED) {
    drugName = str(fd, "drugName").replace(/\s+/g, " ");
    if (!drugName || drugName.length > DRUG_NAME_MAX) {
      await flash(`Write the name of the drug that is not stocked here (up to ${DRUG_NAME_MAX} characters).`, "error");
      redirect(to);
    }
    const stocked = exactStockMatch(drugName, drugs);
    if (stocked) {
      await flash(
        `${drugLabel(stocked)} is stocked by the hospital pharmacy. Choose it from the Drug list, so pharmacy issues exactly that item.`,
        "error"
      );
      redirect(to);
    }
  } else {
    const id = Number(choice);
    chosen = (Number.isInteger(id) && id > 0 && drugs.find((d) => d.id === id)) || null;
    if (!chosen) {
      await flash("Choose the drug from the list, or choose Not stocked here and write its name.", "error");
      redirect(to);
    }
    drugName = drugLabel(chosen);
  }

  const lineError = prescriptionLineError({ dose, frequency, duration, quantity, form: chosen?.form ?? null });
  if (lineError) {
    await flash(lineError, "error");
    redirect(to);
  }

  const drugsById = new Map(drugs.map((d) => [d.id, d]));
  const outcome = await sentOnce(to, () => db.transaction(async (tx) => {
    if (!(await lockOpenEncounter(tx, encounterId))) return { kind: "closed" as const };
    if (chosen) {
      // The item as it stands now, held against a master edit until this line
      // is written (saveDrug takes the row FOR UPDATE), so the line's name is
      // exactly what its drug_id reads as.
      const item = await tx.select().from(drug).where(eq(drug.id, chosen.id)).for("share").then(first);
      if (!item || drugLabel(item) !== drugName || item.form !== chosen.form) return { kind: "changed" as const };
    }
    if (!duplicateConfirmed) {
      const existing = await tx
        .select({ drugId: prescription.drugId, mappedDrugId: prescription.mappedDrugId, drugName: prescription.drugName })
        .from(prescription)
        .where(eq(prescription.encounterId, encounterId));
      const same = samePrescribedDrug(
        { drugId: chosen?.id ?? null, drugName },
        existing.map((e) => ({ drugId: e.drugId ?? e.mappedDrugId, drugName: e.drugName })),
        drugsById
      );
      if (same) return { kind: "duplicate" as const, name: same.drugName };
    }
    // The allergy check, read in this transaction (an allergy recorded a moment
    // ago is seen) and before the claim (a refusal does not spend the token).
    const enc = await tx.select({ patientId: encounter.patientId }).from(encounter).where(eq(encounter.id, encounterId)).then(first);
    if (!enc) return { kind: "closed" as const };
    const line = { drugId: chosen?.id ?? null, drugName };
    const matches = matchAllergies(line, await allergySourceOf(enc.patientId, tx));
    if (matches.length > 0) {
      const ack = allergyAck(line, matches);
      if (postedAck !== ack) return { kind: "allergy" as const, matches, stale: postedAck !== "" };
      if (!overrideReason) return { kind: "allergy" as const, matches, stale: false };
    }
    // Claimed under the encounter lock, after every refusal, just before the write.
    await claimSubmission(tx, sent);
    const at = new Date();
    const [placed] = await tx
      .insert(prescription)
      .values({
        encounterId,
        drugId: chosen?.id ?? null,
        drugName,
        dose,
        frequency,
        duration,
        quantity,
        orderedAt: at,
        prescribedBy: user.id,
      })
      .returning({ id: prescription.id });
    if (matches.length > 0) {
      await tx.insert(auditLog).values({
        at,
        userId: user.id,
        entity: "prescription",
        entityId: placed.id,
        patientId: enc.patientId,
        action: "allergy_override",
        summary: `${drugName} prescribed despite the allergy warning: ${matchList(matches)}`,
        changes: matches.map((m) => ({ field: "Allergy matched", from: null, to: m.substance })),
        reason: overrideReason,
      });
    }
    return { kind: "placed" as const };
  }));
  if (outcome.kind === "closed") {
    await flash("This visit is closed. Nothing more can be prescribed on it.", "error");
    redirect(to);
  }
  if (outcome.kind === "changed") {
    await flash("That drug changed in the drug master while you were prescribing. Choose it again from the list.", "error");
    redirect(to);
  }
  if (outcome.kind === "duplicate") {
    // This very form added that line already (sent twice without "Add it again").
    if (await alreadySubmitted(sent)) await alreadySent(to);
    await flash(
      `${outcome.name} is already on this prescription. To add a second line of it, tick "Add it again" and add it once more.`,
      "error"
    );
    redirect(to);
  }
  if (outcome.kind === "allergy") {
    if (await alreadySubmitted(sent)) await alreadySent(to);
    await keepRxDraft(to, encounterId, {
      drugId: choice,
      drugName: choice === NOT_STOCKED ? drugName : "",
      dose,
      frequency,
      duration,
      quantity: Number.isFinite(quantity) ? String(quantity) : "",
    });
    await flash((outcome.stale ? ALLERGY_WARNING.changed : ALLERGY_WARNING.refused)(drugName, outcome.matches as AllergyMatch[]), "error");
    redirect(to);
  }

  await clearRxDraft(to);
  revalidatePath(to);
  await flash("Added to the prescription.");
  redirect(to);
}

/* ── Inpatient rounds and discharge ──────────────────────────────────────── */

/** Nothing was written: the round form was sent with every field empty (1.4). */
const EMPTY_ROUND_NOTE = "Nothing was saved. The round note was empty: write at least one field.";

/** Inside a transaction: lock an open stay's admission row (a discharge committing now is seen). Null when the stay has ended. */
async function lockOpenStay(tx: Tx, admissionId: number): Promise<boolean> {
  const open = await tx
    .select({ id: admission.id })
    .from(admission)
    .innerJoin(encounter, eq(encounter.id, admission.encounterId))
    .where(and(eq(admission.id, admissionId), isNull(admission.dischargedAt), isNull(encounter.endedAt), ne(encounter.status, "billed")))
    .for("update", { of: admission })
    .then(first);
  return !!open;
}

/**
 * A ward round note — same template key as the consultation, round sections,
 * plus the specialty's fields, checked as on a consultation note. Signed, with
 * the doctor who sent it as author (the login authorize() returned), and an
 * audit row (entity clinical_note, action created) in the same transaction.
 * A note with every field empty writes nothing and says so.
 */
export async function saveRoundNote(fd: FormData) {
  const doctor = await authorize(["doctor"], "saveRoundNote");
  const admissionId = num(fd, "admissionId");
  const chart = `/doctor/inpatients/${admissionId}`;
  // The same round form sent twice signs one note (@/lib/submission).
  const sent = submissionOf(fd, "saveRoundNote", doctor.id);
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const enc = await db.select().from(encounter).where(eq(encounter.id, adm.encounterId)).then(first);
  if (!enc) redirect("/doctor/inpatients");

  // The template the round form rendered: the stay's earlier notes' template.
  const template = await submittedTemplate(fd, enc);
  const note = await composeTemplatedNote(fd, template, "round", enc.department);
  if (!note.ok) {
    await flash(note.error, "error");
    redirect(chart);
  }
  if (!note.hasValues) {
    await flash(EMPTY_ROUND_NOTE, "error");
    redirect(chart);
  }
  // A round note belongs to an open stay. The admission row is locked so a
  // discharge committing at the same moment is seen, as nursing notes do.
  const saved = await sentOnce(chart, () => db.transaction(async (tx) => {
    if (!(await lockOpenStay(tx, admissionId))) return false;
    await claimSubmission(tx, sent);
    const now = new Date();
    const [row] = await tx.insert(clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: template.key,
              // Marked as a round: a round holding only specialty values carries
              // no round-section key to be told apart from a consultation by.
              payload: { ...note.payload, [NOTE_MODE_KEY]: "round" },
              authoredBy: doctor.id,
              createdAt: now,
              signed: true,
              signedAt: now,
              signedBy: doctor.id,
              templateVersionId: await templateVersionId(tx, template),
            })
            .returning({ id: clinicalNote.id });
    // Written on this transaction (as an addendum's is), so the note and its history commit together.
    await tx.insert(auditLog).values({
      at: now,
      userId: doctor.id,
      entity: "clinical_note",
      entityId: row.id,
      patientId: enc.patientId,
      action: "created",
      summary: "Ward round note signed",
      changes: [{ field: "Ward round note", from: null, to: "Signed" }],
      reason: null,
    });
    return true;
  }));
  if (!saved) {
    await flash("Not saved. This stay has ended, so no more round notes can be added.", "error");
    redirect(chart);
  }

  revalidatePath(chart);
  await flash("Round note signed and saved.");
  redirect(chart);
}

/**
 * A ward round note a nurse enters on a doctor's behalf (hospital feedback
 * round 1, 1.4; migration 0018), from the nurse chart: the same template and
 * round fields as the doctor's, and the consultant who dictated it
 * (`onBehalfOf`, the encounter's consultant of record by default). A nurse's
 * own action rather than saveRoundNote widened: a doctor's note is signed by
 * its author, a nurse's never is. It is stored unsigned with no author
 * (signed false, authored_by null, entered_by the nurse, on_behalf_of the
 * consultant) until any doctor confirms it (confirmRoundNote). An audit row in
 * the same transaction; one note for a form sent twice; nothing for an empty
 * note or an ended stay.
 */
export async function enterRoundNote(fd: FormData) {
  const nurse = await authorize(["nurse"], "enterRoundNote");
  const admissionId = num(fd, "admissionId");
  const chart = `/nurse/inpatients/${admissionId}`;
  const sent = submissionOf(fd, "enterRoundNote", nurse.id);
  const adm = Number.isInteger(admissionId) && admissionId > 0
    ? await db.select().from(admission).where(eq(admission.id, admissionId)).then(first)
    : undefined;
  if (!adm) redirect("/nurse/inpatients");
  const enc = await db.select().from(encounter).where(eq(encounter.id, adm.encounterId)).then(first);
  if (!enc) redirect("/nurse/inpatients");

  // Only a doctor the form offers (L2): a consultant in an active specialty (handoverConsultants, as a
  // consultant change offers), or the stay's consultant of record, whom the form always lists.
  const behalfId = num(fd, "onBehalfOf");
  const offered =
    Number.isInteger(behalfId) &&
    behalfId > 0 &&
    (behalfId === enc.consultantId || (await handoverConsultants()).some((c) => c.id === behalfId));
  const dictating = offered
    ? await db.select({ id: consultant.id, name: consultant.name }).from(consultant).where(eq(consultant.id, behalfId)).then(first)
    : undefined;
  if (!dictating) {
    await flash("Nothing was saved. Choose the doctor who dictated the note.", "error");
    redirect(chart);
  }
  const template = await submittedTemplate(fd, enc);
  const note = await composeTemplatedNote(fd, template, "round", enc.department);
  if (!note.ok) {
    await flash(note.error, "error");
    redirect(chart);
  }
  if (!note.hasValues) {
    await flash(EMPTY_ROUND_NOTE, "error");
    redirect(chart);
  }
  const saved = await sentOnce(chart, () => db.transaction(async (tx) => {
    if (!(await lockOpenStay(tx, admissionId))) return false;
    await claimSubmission(tx, sent);
    const now = new Date();
    const [row] = await tx.insert(clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: template.key,
              payload: { ...note.payload, [NOTE_MODE_KEY]: "round" },
              authoredBy: null,
              createdAt: now,
              signed: false,
              enteredBy: nurse.id,
              onBehalfOf: dictating.id,
              // The definition it was entered in: the note reads in it once confirmed, too.
              templateVersionId: await templateVersionId(tx, template),
            })
            .returning({ id: clinicalNote.id });
    await tx.insert(auditLog).values({
      at: now,
      userId: nurse.id,
      entity: "clinical_note",
      entityId: row.id,
      patientId: enc.patientId,
      action: "created",
      summary: `Ward round note entered on behalf of ${dictating.name}, awaiting a doctor's confirmation`,
      changes: [
        { field: "Ward round note", from: null, to: "Awaiting confirmation" },
        { field: "On behalf of", from: null, to: dictating.name },
      ],
      reason: null,
    });
    return true;
  }));
  if (!saved) {
    await flash("Not saved. This stay has ended, so no more round notes can be added.", "error");
    redirect(chart);
  }

  revalidatePath(chart);
  revalidatePath(`/doctor/inpatients/${admissionId}`);
  await flash("Round note saved. It awaits a doctor's confirmation.");
  redirect(chart);
}

/**
 * Any doctor confirms a ward round note a nurse entered (1.4): once, in one
 * guarded UPDATE (still unsigned, never confirmed, entered by a nurse), which
 * signs it and makes that doctor its author, with who confirmed it and when,
 * and an audit row (action confirmed) in the same transaction. A note already
 * confirmed (by this doctor's second click, or another doctor) is left as it
 * is, and the doctor is told so. Only while the patient is admitted (owner,
 * 13 Nov 2026): the stay's admission row is locked first (lockOpenStay, as
 * the round note itself is written), so a note on a stay that has ended, or
 * ends at the same moment, is refused and stays unconfirmed. A doctor's action
 * only; the administrator is refused it (CLINICAL_ACTIONS).
 */
export async function confirmRoundNote(fd: FormData) {
  const doctor = await authorize(["doctor"], "confirmRoundNote");
  const noteId = num(fd, "noteId");
  // The chart, with its notes filter kept (`?notes=`, L7); any other address falls back to the list.
  const to = backTo(fd, "/doctor/inpatients");
  const sent = submissionOf(fd, "confirmRoundNote", doctor.id);
  if (!Number.isInteger(noteId) || noteId <= 0) redirect(to);

  const confirmed = await sentOnce(to, () => db.transaction(async (tx) => {
    const stay = await tx
      .select({ admissionId: admission.id })
      .from(clinicalNote)
      .innerJoin(admission, eq(admission.encounterId, clinicalNote.encounterId))
      .where(eq(clinicalNote.id, noteId))
      .then(first);
    if (!stay) return false;
    if (!(await lockOpenStay(tx, stay.admissionId))) return "ended" as const;
    const now = new Date();
    const [row] = await tx.update(clinicalNote)
      .set({ signed: true, authoredBy: doctor.id, confirmedBy: doctor.id, confirmedAt: now, signedAt: now, signedBy: doctor.id })
      .where(and(eq(clinicalNote.id, noteId), eq(clinicalNote.signed, false), isNull(clinicalNote.confirmedAt), isNotNull(clinicalNote.enteredBy)))
      .returning({ id: clinicalNote.id, encounterId: clinicalNote.encounterId });
    if (!row) return false;
    await claimSubmission(tx, sent);
    const pt = await tx.select({ patientId: encounter.patientId }).from(encounter).where(eq(encounter.id, row.encounterId)).then(first);
    await tx.insert(auditLog).values({
      at: now,
      userId: doctor.id,
      entity: "clinical_note",
      entityId: row.id,
      patientId: pt?.patientId ?? null,
      action: "confirmed",
      summary: `Ward round note entered by a nurse confirmed and signed by ${doctor.name}`,
      changes: [{ field: "Ward round note", from: "Awaiting confirmation", to: "Confirmed" }],
      reason: null,
    });
    return true;
  }));
  if (confirmed === "ended") {
    await flash(ROUND_NOTE_STAY_ENDED, "error");
    redirect(to);
  }
  if (!confirmed) {
    if (await alreadySubmitted(sent)) await alreadySent(to);
    await flash("Nothing changed. This note was already confirmed, or it is not a note awaiting confirmation.", "info");
    redirect(to);
  }

  revalidatePath(to.split(/[?#]/)[0]);
  await flash("Round note confirmed and signed.");
  redirect(to);
}

/** Thrown inside the discharge transaction when the stay turns out to be discharged already. */
class AlreadyDischarged extends Error {}

/** Thrown inside the discharge transaction when the stay's summary is not signed (0023). */
class SummaryNotSigned extends Error {}

/**
 * Refuse a discharge of a stay that is already discharged, naming who
 * discharged it and when: the discharge time, and the doctor recorded on the
 * discharge's audit row (since 0023), else the signer of the summary written
 * with it on a stay discharged before 0023 (a clinical note). Nothing is
 * written.
 *
 * This very form discharged the patient (its one-time token is claimed, by a
 * submission sent back to back or at the same moment): "Already recorded", on
 * the summary (@/lib/submission). Another discharge form of the same doctor's,
 * sent after their own discharge (a second tab, a resend): nothing went wrong,
 * so they are told so (info) and taken to the summary, as the discharge
 * itself would have. Anyone else stays on the chart, told who discharged the
 * patient.
 */
async function refuseDischarged(
  admissionId: number,
  userId: number,
  chart: string,
  sent: Submission,
  summary: string
): Promise<never> {
  if (await alreadySubmitted(sent)) await alreadySent(summary);
  const stay = await db
    .select({ at: admission.dischargedAt, encounterId: admission.encounterId })
    .from(admission)
    .where(eq(admission.id, admissionId))
    .then(first);
  const audited = await db
    .select({ byId: auditLog.userId, byName: appUser.name })
    .from(auditLog)
    .leftJoin(appUser, eq(appUser.id, auditLog.userId))
    .where(and(eq(auditLog.entity, "admission"), eq(auditLog.entityId, admissionId), eq(auditLog.action, "discharged")))
    .orderBy(asc(auditLog.id))
    .limit(1)
    .then(first);
  const legacy =
    audited || !stay
      ? undefined
      : await db
          .select({ byId: clinicalNote.authoredBy, byName: appUser.name })
          .from(clinicalNote)
          .leftJoin(appUser, eq(appUser.id, clinicalNote.authoredBy))
          .where(and(eq(clinicalNote.encounterId, stay.encounterId), eq(clinicalNote.templateKey, DISCHARGE_TEMPLATE_KEY)))
          .orderBy(asc(clinicalNote.id))
          .limit(1)
          .then(first);
  const done = audited ?? legacy;
  const when = stay?.at ? fmtDateTime(stay.at) : "an earlier moment";
  revalidatePath(chart);
  if (done?.byId === userId) {
    await flash(
      `Already discharged. You discharged this patient on ${when}; the discharge summary is on record and nothing more was saved.`,
      "info"
    );
    redirect(summary);
  }
  const message = done?.byName
    ? `Not discharged. ${done.byName} already discharged this patient on ${when}. The discharge summary is on record; nothing more was saved.`
    : `Not discharged. This patient was already discharged on ${when}; nothing more was saved.`;
  await flash(message, "error");
  redirect(chart);
}

/**
 * Discharge (§5.9; hospital feedback step 3, 17 Nov 2026). One forward step
 * that releases the bed and closes the encounter, then hands the doctor the
 * printed summary. Draft -> Sign -> Discharge: the discharge summary is
 * written and signed beforehand (@/app/actions/discharge-summary), and the
 * discharge is refused until it is. The discharge type is the signed
 * summary's, written on the admission as its label.
 *
 * Discharged once (GAP-126). All of it is one transaction that starts by
 * locking the stay's admission row (SELECT ... FOR UPDATE, the lock bed moves,
 * round notes, the ward chart and the summary's draft and sign take), so of
 * two doctors pressing Discharge at once the second waits, then finds the
 * stay discharged: nothing of theirs is written, and they are told who
 * discharged it and when. The summary is read under that lock too, so only a
 * summary signed by then counts. The discharge time is taken under that lock,
 * so anything charted on the stay before it is timed before it. The discharge
 * writes an audit_log row (entity admission, action discharged) in the same
 * transaction.
 *
 * The same discharge form sent twice (back to back or at the same moment) is
 * told "Already recorded" instead: its one-time token is claimed under that
 * lock, after the refusals and just before the first write (@/lib/submission).
 */
export async function dischargePatient(fd: FormData) {
  const user = await authorize(["doctor"], "dischargePatient");
  const admissionId = num(fd, "admissionId");
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const encounterId = adm.encounterId;
  const chart = `/doctor/inpatients/${admissionId}`;
  const summary = `/print/discharge-summary/${encounterId}`;
  const sent = submissionOf(fd, "dischargePatient", user.id);

  // Already discharged (a form drawn before the discharge, or this very form
  // sent again): refused, nothing written.
  if (adm.dischargedAt) await refuseDischarged(admissionId, user.id, chart, sent, summary);

  try {
    await sentOnce(summary, () => db.transaction(async (tx) => {
          // The stay first, held until commit: a second discharge, a bed move,
          // a ward entry or a summary save on it waits here, and sees this
          // discharge once it commits.
          const open = await tx
                .select({ dischargedAt: admission.dischargedAt })
                .from(admission)
                .where(eq(admission.id, admissionId))
                .for("update")
                .then(first);
          if (!open || open.dischargedAt) throw new AlreadyDischarged();

          // Discharge needs a signed summary (owner decision, 17 Nov 2026).
          const signed = await tx
                .select({ status: dischargeSummary.status, dischargeType: dischargeSummary.dischargeType })
                .from(dischargeSummary)
                .where(eq(dischargeSummary.admissionId, admissionId))
                .then(first);
          if (!signed || signed.status === "draft" || !signed.dischargeType) throw new SummaryNotSigned();
          const dischargeType = DISCHARGE_TYPE_LABEL[signed.dischargeType];

          // Claimed under the stay's lock, just before the first write.
          await claimSubmission(tx, sent);

          const now = new Date();
          const closed = await tx
                .update(admission)
                .set({ dischargedAt: now, dischargeType })
                .where(and(eq(admission.id, admissionId), isNull(admission.dischargedAt)))
                .returning({ id: admission.id });
          // Unreachable while this transaction holds the row.
          if (closed.length === 0) throw new AlreadyDischarged();

          // Release the bed: close the occupancy row, then hand the bed to
          // housekeeping, which turns it round before the next patient.
          const released = await tx
                .update(bedOccupancy)
                .set({ toTs: now })
                .where(and(eq(bedOccupancy.admissionId, admissionId), isNull(bedOccupancy.toTs)))
                .returning({ bedId: bedOccupancy.bedId });
          for (const occ of released) {
            await tx.update(bed)
                    .set({ status: "cleaning", statusNote: null, statusSince: now })
                    .where(and(eq(bed.id, occ.bedId), eq(bed.status, "occupied")));
          }

          await setStatus(tx, encounterId, "discharged");
          await tx.update(encounter)
                  .set({ endedAt: now })
                  .where(and(eq(encounter.id, encounterId), isNull(encounter.endedAt)));

          const patientId = (await tx
                .select({ patientId: encounter.patientId })
                .from(encounter)
                .where(eq(encounter.id, encounterId))
                .then(first))?.patientId ?? null;
          await tx.insert(auditLog).values({
            at: now,
            userId: user.id,
            entity: "admission",
            entityId: admissionId,
            patientId,
            action: "discharged",
            summary: `Patient discharged (${dischargeType})`,
            changes: [{ field: "Discharge Type", from: null, to: dischargeType }],
            reason: null,
          });
        }));
  } catch (e) {
    if (e instanceof SummaryNotSigned) {
      await flash(SUMMARY_MESSAGES.notSigned, "error");
      redirect(chart);
    }
    if (!(e instanceof AlreadyDischarged)) throw e;
    await refuseDischarged(admissionId, user.id, chart, sent, summary);
  }

  revalidatePath("/", "layout");
  await flash("Patient discharged. The discharge summary is ready to print.");
  redirect(summary);
}

/**
 * A signed correction to a signed note. The note itself is never changed; the
 * addendum is shown beneath it, signed and timed, and goes on the audit trail,
 * written in the same transaction. The same addendum form sent twice adds one
 * addendum (@/lib/submission).
 */
export async function addNoteAddendum(fd: FormData) {
  const user = await authorize(["doctor"], "addNoteAddendum");
  const noteId = Number(fd.get("noteId"));
  const text = String(fd.get("text") ?? "").trim();
  const to = backTo(fd, "/doctor");
  const sent = submissionOf(fd, "addNoteAddendum", user.id);

  const note = await db
      .select({ id: clinicalNote.id, signed: clinicalNote.signed, encounterId: clinicalNote.encounterId, patientId: encounter.patientId })
      .from(clinicalNote)
      .innerJoin(encounter, eq(encounter.id, clinicalNote.encounterId))
      .where(eq(clinicalNote.id, noteId)).then(first);
  if (!note || !note.signed) redirect(to);
  if (text.length < 10) {
    await flash("Write at least a sentence for the addendum.", "error");
    redirect(to);
  }

  await sentOnce(to, () =>
    db.transaction(async (tx) => {
      await claimSubmission(tx, sent);
      const now = new Date();
      await tx.insert(noteAddendum).values({ noteId, text, authoredBy: user.id, createdAt: now });
      // Written on this transaction rather than through recordAudit() (which
      // uses its own connection), so the addendum and its history commit
      // together. Same row recordAudit() would write.
      await tx.insert(auditLog).values({
        at: now,
        userId: user.id,
        entity: "clinical_note",
        entityId: noteId,
        patientId: note.patientId,
        action: "addendum",
        summary: "Signed addendum added to a clinical note",
        changes: [{ field: "Addendum", from: null, to: text }],
        reason: null,
      });
    })
  );

  revalidatePath(to);
  await flash("Addendum signed and added beneath the note.");
  redirect(to);
}
