"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, isNull } from "drizzle-orm";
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
import { ENCOUNTER_STATUS_ORDER, type EncounterStatus } from "@/lib/constants";
import { getTemplateForDepartment } from "@/lib/templates";
import { authorize, getCurrentUser } from "@/lib/auth";
import {
  DISCHARGE_TEMPLATE_KEY,
  collectTemplatePayload,
} from "@/app/(app)/doctor/_lib/notes";
import { flash } from "@/lib/flash";
import { recordAudit } from "@/lib/audit";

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

/**
 * The one status guard in this file. Returns the new status only when it lies
 * strictly ahead of the current one, so a re-submitted form or a stale tab can
 * never drag an encounter backwards.
 */
function advance(current: string, to: EncounterStatus): EncounterStatus | null {
  const from = ENCOUNTER_STATUS_ORDER.indexOf(current as EncounterStatus);
  const next = ENCOUNTER_STATUS_ORDER.indexOf(to);
  return next > from ? to : null;
}

async function setStatus(encounterId: number, current: string, to: EncounterStatus): Promise<void> {
  const next = advance(current, to);
  if (next) {
    await db.update(encounter).set({ status: next }).where(eq(encounter.id, encounterId));
  }
}

/* ── Consultation ────────────────────────────────────────────────────────── */

/** Queue → consultation screen. Marks the patient as being seen right now. */
export async function openConsultation(fd: FormData) {
  await authorize(["doctor"]);
  const encounterId = num(fd, "encounterId");
  const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
  if (enc) await setStatus(encounterId, enc.status, "in_consultation");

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

  const template = getTemplateForDepartment(enc.department);
  const payload = collectTemplatePayload(fd);

  const alreadySigned = await db
      .select({ id: clinicalNote.id })
      .from(clinicalNote)
      .where(
        and(
          eq(clinicalNote.encounterId, encounterId),
          eq(clinicalNote.templateKey, template.key)
        )
      );

  // Signed once. A second submission advances the status without re-writing it.
  if (alreadySigned.length === 0 && Object.keys(payload).length > 0) {
    const user = await getCurrentUser();
    await db.insert(clinicalNote)
            .values({
              encounterId,
              templateKey: template.key,
              payload,
              authoredBy: user?.id ?? null,
              createdAt: new Date(),
              signed: true,
            });
  }

  await setStatus(encounterId, enc.status, intent === "advise" ? "admission_advised" : "consulted");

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
 */
export async function addLabOrder(fd: FormData) {
  await authorize(["doctor"]);
  const encounterId = num(fd, "encounterId");
  const svc = await db.select().from(service).where(eq(service.id, num(fd, "serviceId"))).then(first);

  if (svc) {
    await db.insert(labOrder)
            .values({
              encounterId,
              testName: svc.name,
              rate: svc.rate,
              orderedAt: new Date(),
            });
  }

  const to = backTo(fd, `/doctor/consult/${encounterId}`);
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

/** A ward round note — same template key as the consultation, round sections. */
export async function saveRoundNote(fd: FormData) {
  await authorize(["doctor"]);
  const admissionId = num(fd, "admissionId");
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const enc = await db.select().from(encounter).where(eq(encounter.id, adm.encounterId)).then(first);
  if (!enc) redirect("/doctor/inpatients");

  const payload = collectTemplatePayload(fd);
  if (Object.keys(payload).length > 0) {
    const user = await getCurrentUser();
    await db.insert(clinicalNote)
            .values({
              encounterId: enc.id,
              templateKey: getTemplateForDepartment(enc.department).key,
              payload,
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
 */
export async function dischargePatient(fd: FormData) {
  await authorize(["doctor"]);
  const admissionId = num(fd, "admissionId");
  const adm = await db.select().from(admission).where(eq(admission.id, admissionId)).then(first);
  if (!adm) redirect("/doctor/inpatients");

  const encounterId = adm.encounterId;

  // Already discharged — go straight to the summary rather than writing twice.
  if (!adm.dischargedAt) {
    const now = new Date();
    const user = await getCurrentUser();

    await db.insert(clinicalNote)
            .values({
              encounterId,
              templateKey: DISCHARGE_TEMPLATE_KEY,
              payload: collectTemplatePayload(fd),
              authoredBy: user?.id ?? null,
              createdAt: now,
              signed: true,
            });

    await db.update(admission)
            .set({ dischargedAt: now, dischargeType: str(fd, "dischargeType") || "Routine Discharge" })
            .where(eq(admission.id, admissionId));

    // Release the bed: close the occupancy row, then hand the bed to housekeeping.
    const open = await db
          .select()
          .from(bedOccupancy)
          .where(and(eq(bedOccupancy.admissionId, admissionId), isNull(bedOccupancy.toTs)));

    for (const occ of open) {
      await db.update(bedOccupancy).set({ toTs: now }).where(eq(bedOccupancy.id, occ.id));
      // Housekeeping turns the bed round before the next patient.
      await db.update(bed)
                .set({ status: "cleaning", statusNote: null, statusSince: now })
                .where(eq(bed.id, occ.bedId));
    }

    const enc = await db.select().from(encounter).where(eq(encounter.id, encounterId)).then(first);
    if (enc) {
      await setStatus(encounterId, enc.status, "discharged");
      if (!enc.endedAt) {
        await db.update(encounter).set({ endedAt: now }).where(eq(encounter.id, encounterId));
      }
    }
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
