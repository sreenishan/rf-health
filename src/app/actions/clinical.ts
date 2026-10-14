"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, isNull, ne } from "drizzle-orm";
import {
  db,
  admission,
  bed,
  bedOccupancy,
  clinicalNote,
  noteAddendum,
  encounter,
  labOrder,
  prescription,
  service, first } from "@/lib/db";
import { BILL_CATEGORIES, ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { composeNoteForDepartment, encounterNoteTemplate } from "@/lib/specialties";
import { SHOWN_FIELDS_INPUT, getTemplate, isNoteTemplateKey, type ClinicalTemplate } from "@/lib/templates";
import { NOTE_MODE_KEY } from "@/lib/templates/payload";
import { authorize, getCurrentUser } from "@/lib/auth";
import {
  DISCHARGE_TEMPLATE_KEY,
  DISCHARGE_TYPES,
  collectTemplatePayload,
} from "@/app/(app)/doctor/_lib/notes";
import { flash } from "@/lib/flash";
import { recordAudit } from "@/lib/audit";
import { lockUnbilledEncounter } from "@/lib/billing";

/**
 * Every clinical mutation the doctor makes (§5.5, §5.9). Forward-only: a note
 * is signed once and never edited, an order is raised and never withdrawn, and
 * a status only ever moves further down the lifecycle — never back.
 */

const num = (fd: FormData, key: string) => Number(fd.get(key));
const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();

/** Internal navigation target, defaulting safely if the field is absent. */
function backTo(fd: FormData, fallback: string): string {
  const to = str(fd, "returnTo");
  return to.startsWith("/") ? to : fallback;
}

const BILLED: EncounterStatus = "billed";
const LABORATORY: (typeof BILL_CATEGORIES)[number] = "Laboratory";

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
  to: EncounterStatus
): Promise<void> {
  const behind = ENCOUNTER_STATUS_ORDER.slice(0, ENCOUNTER_STATUS_ORDER.indexOf(to));
  if (behind.length === 0) return;
  await exec.update(encounter)
          .set({ status: to })
          .where(and(eq(encounter.id, encounterId), inArray(encounter.status, behind)));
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

/* ── Consultation ────────────────────────────────────────────────────────── */

/** Queue → consultation screen. Marks the patient as being seen right now. */
export async function openConsultation(fd: FormData) {
  await authorize(["doctor"]);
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
  await authorize(["doctor"]);
  await finishConsultation(fd, str(fd, "intent") === "advise" ? "advise" : "sign");
}

/** "Advise Admission" once the note is already signed and read-only. */
export async function adviseAdmission(fd: FormData) {
  await authorize(["doctor"]);
  await finishConsultation(fd, "advise");
}

async function finishConsultation(fd: FormData, intent: "sign" | "advise") {
  const encounterId = num(fd, "encounterId");
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (!enc) redirect("/doctor");

  const template = await submittedTemplate(fd, enc);
  const note = await composeNoteForDepartment(
    collectTemplatePayload(fd),
    enc.department,
    str(fd, SHOWN_FIELDS_INPUT)
  );
  const user = await getCurrentUser();

  // Signed once. The encounter row is locked while the check and the insert
  // run, so of a double click or two tabs signing at once, one writes the note
  // and the other then finds it signed and only advances the status.
  const outcome = await db.transaction(async (tx) => {
        await tx.select({ id: encounter.id })
                .from(encounter)
                .where(eq(encounter.id, encounterId))
                .for("update");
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
        if (signed.length > 0) return "already_signed" as const;
        if (!note.ok) return "refused" as const;
        if (note.hasValues) {
          await tx.insert(clinicalNote)
                  .values({
                    encounterId,
                    templateKey: template.key,
                    payload: { ...note.payload, [NOTE_MODE_KEY]: "consult" },
                    authoredBy: user?.id ?? null,
                    createdAt: new Date(),
                    signed: true,
                  });
        }
        return "signed" as const;
      });
  if (outcome === "refused" && !note.ok) {
    await flash(note.error, "error");
    redirect(`/doctor/consult/${encounterId}`);
  }

  await setStatus(db, encounterId, intent === "advise" ? "admission_advised" : "consulted");

  revalidatePath("/", "layout");
  await flash(
    intent === "advise"
      ? "Note signed. Admission advised; the front desk will allot a bed."
      : "Consultation note signed and saved."
  );
  redirect(intent === "advise" ? "/doctor" : `/doctor/consult/${encounterId}`);
}

/* ── Orders ──────────────────────────────────────────────────────────────── */

/**
 * Raise one investigation against the encounter. Name and rate are copied off
 * the service master at the moment of ordering, so a later price revision never
 * rewrites an order that has already been raised.
 *
 * Only a Laboratory service can be ordered here (imaging is raised at the
 * radiology desk), and only on a visit that is still open: once it has been
 * billed, or the stay has ended at discharge, nothing new may land on it.
 */
export async function addLabOrder(fd: FormData) {
  await authorize(["doctor"]);
  const encounterId = num(fd, "encounterId");
  const to = backTo(fd, `/doctor/consult/${encounterId}`);
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  if (!enc || enc.status === BILLED || enc.endedAt) {
    await flash("This visit is closed. No further investigations can be ordered on it.", "error");
    redirect(to);
  }
  if (!svc || svc.category !== LABORATORY) {
    await flash("Choose an investigation from the laboratory list.", "error");
    redirect(to);
  }

  // A lab order is a charge, so it takes the same encounter lock as posting
  // and the final bill: it either lands before the bill closes or is refused.
  const placed = await db.transaction(async (tx) => {
        if (!(await lockUnbilledEncounter(tx, encounterId))) return false;
        await tx.insert(labOrder)
                .values({
                  encounterId,
                  testName: svc.name,
                  rate: svc.rate,
                  orderedAt: new Date(),
                });
        return true;
      });
  if (!placed) {
    await flash("This visit is closed. No further investigations can be ordered on it.", "error");
    redirect(to);
  }

  revalidatePath(to);
  await flash("Investigation ordered.");
  redirect(to);
}

/** Add one drug to the encounter's prescription. */
export async function addPrescription(fd: FormData) {
  await authorize(["doctor"]);
  const encounterId = num(fd, "encounterId");
  const drugName = str(fd, "drugName");

  if (drugName) {
    await db.insert(prescription)
            .values({
              encounterId,
              drugName,
              dose: str(fd, "dose"),
              frequency: str(fd, "frequency"),
              duration: str(fd, "duration"),
              quantity: Math.max(1, num(fd, "quantity") || 1),
              orderedAt: new Date(),
            });
  }

  const to = backTo(fd, `/doctor/consult/${encounterId}`);
  revalidatePath(to);
  await flash("Added to the prescription.");
  redirect(to);
}

/* ── Inpatient rounds and discharge ──────────────────────────────────────── */

/**
 * A ward round note — same template key as the consultation, round sections,
 * plus the specialty's fields, checked as on a consultation note.
 */
export async function saveRoundNote(fd: FormData) {
  await authorize(["doctor"]);
  const admissionId = num(fd, "admissionId");
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const enc = await db.select().from(encounter).where(eq(encounter.id, adm.encounterId)).then(first);
  if (!enc) redirect("/doctor/inpatients");

  const note = await composeNoteForDepartment(
    collectTemplatePayload(fd),
    enc.department,
    str(fd, SHOWN_FIELDS_INPUT)
  );
  if (!note.ok) {
    await flash(note.error, "error");
    redirect(`/doctor/inpatients/${admissionId}`);
  }
  if (note.hasValues) {
    const user = await getCurrentUser();
    // The template the round form rendered: the stay's earlier notes' template.
    const template = await submittedTemplate(fd, enc);
    await db.insert(clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: template.key,
              // Marked as a round: a round holding only specialty values carries
              // no round-section key to be told apart from a consultation by.
              payload: { ...note.payload, [NOTE_MODE_KEY]: "round" },
              authoredBy: user?.id ?? null,
              createdAt: new Date(),
              signed: true,
            });
  }

  revalidatePath(`/doctor/inpatients/${admissionId}`);
  await flash("Round note signed and saved.");
  redirect(`/doctor/inpatients/${admissionId}`);
}

/**
 * Discharge (§5.9). One forward step that writes the summary, releases the bed
 * and closes the encounter, then hands the doctor the printed document.
 *
 * All of it is one transaction, opened by closing the admission itself: the
 * UPDATE only matches a stay that is still open, so of two doctors pressing
 * Discharge at once exactly one writes the summary and the other goes straight
 * to it.
 */
export async function dischargePatient(fd: FormData) {
  await authorize(["doctor"]);
  const admissionId = num(fd, "admissionId");
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const encounterId = adm.encounterId;

  // Already discharged — go straight to the summary rather than writing twice.
  if (!adm.dischargedAt) {
    // Chosen by the doctor every time: there is no default discharge type.
    const dischargeType = str(fd, "dischargeType");
    if (!(DISCHARGE_TYPES as readonly string[]).includes(dischargeType)) {
      await flash("Choose the discharge type before completing the discharge.", "error");
      redirect(`/doctor/inpatients/${admissionId}`);
    }

    const now = new Date();
    const user = await getCurrentUser();
    const payload = collectTemplatePayload(fd);

    await db.transaction(async (tx) => {
          const closed = await tx
                .update(admission)
                .set({ dischargedAt: now, dischargeType })
                .where(and(eq(admission.id, admissionId), isNull(admission.dischargedAt)))
                .returning({ id: admission.id });
          // Discharged by another request in the meantime: its summary stands.
          if (closed.length === 0) return;

          await tx.insert(clinicalNote)
                  .values({
                    encounterId,
                    templateKey: DISCHARGE_TEMPLATE_KEY,
                    payload,
                    authoredBy: user?.id ?? null,
                    createdAt: now,
                    signed: true,
                  });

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
        });
  }

  revalidatePath("/", "layout");
  await flash("Patient discharged. The discharge summary is ready to print.");
  redirect(`/print/discharge-summary/${encounterId}`);
}

/**
 * A signed correction to a signed note. The note itself is never changed; the
 * addendum is shown beneath it, signed and timed, and goes on the audit trail.
 */
export async function addNoteAddendum(fd: FormData) {
  const user = await authorize(["doctor"]);
  const noteId = Number(fd.get("noteId"));
  const text = String(fd.get("text") ?? "").trim();
  const to = backTo(fd, "/doctor");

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

  await db.insert(noteAddendum).values({ noteId, text, authoredBy: user.id, createdAt: new Date() });
  await recordAudit({
    entity: "clinical_note",
    entityId: noteId,
    patientId: note.patientId,
    action: "addendum",
    summary: "Signed addendum added to a clinical note",
    changes: [{ field: "Addendum", from: null, to: text }],
  });

  revalidatePath(to);
  await flash("Addendum signed and added beneath the note.");
  redirect(to);
}
