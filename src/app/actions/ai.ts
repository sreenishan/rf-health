"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { admission, aiSetting, db, first } from "@/lib/db";
import { authorize } from "@/lib/auth";
import { flash } from "@/lib/flash";
import { parseId } from "@/lib/ids";
import { recordSecurityEvent, requestSource } from "@/lib/security-log";
import { refuseOnPublicDemo } from "@/lib/public-demo";
import { ageSexLine } from "@/lib/ai/deidentify";
import { constrainIcdSuggestions, type IcdSuggestion } from "@/lib/ai/icd";
import { AI_UNAVAILABLE, type AiOutcome } from "@/lib/ai/features";
import { missingNumbers, addedNumbers } from "@/lib/ai/parse";
import { claimChecklist, type ChecklistItem } from "@/lib/ai/claim";
import {
  TIDY_MAX_CHARS,
  claimPrompt,
  dischargePrompt,
  icdPrompt,
  interactionPrompt,
  isLabLanguage,
  labExplainerPrompt,
  parseDischargeDraft,
  parseIcdSuggestions,
  parsePlain,
  parseTidy,
  parseTriage,
  tidyPrompt,
  triagePrompt,
  type DischargeDraft,
  type TriageSuggestion,
} from "@/lib/ai/prompts";
import { recordOutcome as saveOutcome, runAi } from "@/lib/ai/server";
import {
  claimContext,
  dischargeContext,
  encounterDiagnosisText,
  icdByCodes,
  icdCandidates,
  identifiersOf,
  interactionContext,
  labContext,
  patientById,
  patientOfEncounter,
} from "@/lib/ai/context";

/**
 * The AI assistants (AI assistants lane). Each returns a DRAFT to the screen
 * that asked; none writes to the clinical record. The clinician puts what
 * they keep into that screen's own form (Insert, Use) and saves it through
 * the form's existing action, which checks everything again. The only writes
 * here are the audit row of each request (runAi), the asker's accept or
 * reject (recordAiOutcome), and the administrator's online-AI consent
 * (saveAiSettings, with a security event).
 *
 * Called from client components with a FormData (so a crafted post without
 * script meets the same role check first). Every one starts with its role
 * check; the assistants name themselves (AI_ASSIST_ACTIONS, ADMIN_REFUSED).
 */

export type AiResult<T = object> = ({ ok: true; suggestionId: number; text: string; online: boolean } & T) | { ok: false; message: string };

const str = (fd: FormData, key: string) => String(fd.get(key) ?? "").trim();
const notFound = (what: string): { ok: false; message: string } => ({ ok: false, message: `${AI_UNAVAILABLE} ${what}` });

/** a. A discharge summary draft for a stay, from its notes, released results and medicines. */
export async function aiDraftDischargeSummary(fd: FormData): Promise<AiResult<{ sections: DischargeDraft }>> {
  const user = await authorize(["doctor"], "aiDraftDischargeSummary");
  const admissionId = parseId(str(fd, "admissionId"));
  if (!admissionId) return notFound("No stay was named.");
  if (!(await stayIsOpen(admissionId))) return notFound("This stay is discharged (or not found): its summary is no longer drafted.");
  const ctx = await dischargeContext(admissionId);
  if (!ctx) return notFound("The stay was not found.");
  const run = await runAi({
    userId: user.id,
    feature: "discharge_summary",
    prompt: dischargePrompt(ctx.facts),
    identifiers: ctx.identifiers,
    patientId: ctx.patientId,
    encounterId: ctx.encounterId,
  });
  if (!run.ok) return run;
  const sections = parseDischargeDraft(run.text);
  if (!sections) return { ok: false, message: `${AI_UNAVAILABLE} The AI model's answer was not in the expected form.` };
  return { ...run, sections };
}

/** b. ICD-10 suggestions for an encounter's diagnosis, constrained to the hospital's ICD master. */
export async function aiSuggestIcdCodes(fd: FormData): Promise<AiResult<{ codes: IcdSuggestion[]; rejected: string[] }>> {
  const user = await authorize(["doctor", "mrd"], "aiSuggestIcdCodes");
  const encounterId = parseId(str(fd, "encounterId"));
  if (!encounterId) return notFound("No encounter was named.");
  const record = await encounterDiagnosisText(encounterId);
  if (!record) return notFound("The encounter was not found.");
  // A doctor may send the diagnosis being written (the summary's Final Diagnosis); else the record's.
  const diagnosis = (str(fd, "text") || record.text).slice(0, 4000);
  if (!diagnosis) return notFound("There is no diagnosis on the record to code from yet.");
  const candidates = await icdCandidates(diagnosis);
  if (candidates.length === 0) return notFound("No code in the hospital's ICD-10 master matches the diagnosis words. Search the master by hand.");
  const run = await runAi({
    userId: user.id,
    feature: "icd_coding",
    prompt: icdPrompt({ diagnosis, candidates }),
    identifiers: record.identifiers,
    patientId: record.patientId,
    encounterId,
  });
  if (!run.ok) return run;
  const raw = parseIcdSuggestions(run.text);
  const master = [...candidates, ...(await icdByCodes(raw.map((r) => r.code)))];
  const { accepted, rejected } = constrainIcdSuggestions(raw, master);
  return { ...run, codes: accepted, rejected };
}

/** c. A tidied version of a note the clinician has typed (not yet saved). */
export async function aiTidyNote(fd: FormData): Promise<AiResult<{ tidied: string; warnings: string[] }>> {
  const user = await authorize(["doctor", "nurse"], "aiTidyNote");
  const text = str(fd, "text");
  if (text.length < 3) return notFound("Write the note first, then ask for a tidy-up.");
  if (text.length > TIDY_MAX_CHARS) return notFound(`The note is longer than ${TIDY_MAX_CHARS} characters.`);
  // The patient whose identifiers are removed from the text (the note may name them).
  const encounterId = parseId(str(fd, "encounterId"));
  const p = encounterId ? await patientOfEncounter(encounterId) : null;
  if (!p) return notFound("The encounter was not found.");
  const run = await runAi({
    userId: user.id,
    feature: "note_tidy",
    prompt: tidyPrompt(text, user.role === "nurse" ? "nurse" : "doctor"),
    identifiers: identifiersOf(p.pt),
    patientId: p.pt.id,
    encounterId,
  });
  if (!run.ok) return run;
  const tidied = parseTidy(run.text);
  const warnings: string[] = [];
  const lost = missingNumbers(text, tidied);
  const added = addedNumbers(text, tidied);
  if (lost.length) warnings.push(`Numbers in your note missing from the tidy-up: ${lost.join(", ")}.`);
  if (added.length) warnings.push(`Numbers in the tidy-up that are not in your note: ${added.join(", ")}.`);
  if (/\[(PATIENT|PERSON|UHID|PHONE|ID|ADDRESS|EMAIL|NUMBER)\]/.test(tidied)) warnings.push("Identifiers were removed before the text was sent; put back any you need.");
  return { ...run, tidied, warnings };
}

/** d. A triage level suggestion at casualty intake; the nurse decides. */
export async function aiSuggestTriage(fd: FormData): Promise<AiResult<{ triage: TriageSuggestion }>> {
  const user = await authorize(["nurse"], "aiSuggestTriage");
  const complaint = str(fd, "complaint").slice(0, 500);
  if (complaint.length < 3) return notFound("Write the presenting complaint first.");
  const patientId = parseId(str(fd, "patientId"));
  const pt = patientId ? await patientById(patientId) : undefined;
  if (!pt) return notFound("Choose the patient first.");
  const run = await runAi({
    userId: user.id,
    feature: "triage",
    prompt: triagePrompt({ patient: ageSexLine(pt.age, pt.sex), complaint, arrivalMode: str(fd, "arrivalMode") || null, vitals: null }),
    identifiers: identifiersOf(pt),
    patientId: pt.id,
  });
  if (!run.ok) return run;
  const triage = parseTriage(run.text);
  if (!triage) return { ok: false, message: `${AI_UNAVAILABLE} The AI model did not name one of the three levels.` };
  return { ...run, triage };
}

/** e. A plain-words explanation of the allergy warnings the hospital's own rules found on an encounter's prescription. */
export async function aiExplainInteractions(fd: FormData): Promise<AiResult<{ explanation: string; findings: string[] }>> {
  const user = await authorize(["doctor", "pharmacy"], "aiExplainInteractions");
  const encounterId = parseId(str(fd, "encounterId"));
  if (!encounterId) return notFound("No encounter was named.");
  const ctx = await interactionContext(encounterId);
  if (!ctx) return notFound("The encounter was not found.");
  if (ctx.facts.medicines.length === 0) return notFound("Nothing has been prescribed on this encounter.");
  const run = await runAi({
    userId: user.id,
    feature: "interactions",
    prompt: interactionPrompt(ctx.facts),
    identifiers: ctx.identifiers,
    patientId: ctx.patientId,
    encounterId,
  });
  if (!run.ok) return run;
  return { ...run, explanation: parsePlain(run.text), findings: ctx.facts.ruleFindings };
}

/** f. A released lab report explained for the patient, in English or Tamil. */
export async function aiExplainLabReport(fd: FormData): Promise<AiResult<{ explanation: string }>> {
  const user = await authorize(["doctor", "lab"], "aiExplainLabReport");
  const labOrderId = parseId(str(fd, "labOrderId"));
  const language = str(fd, "language");
  if (!labOrderId) return notFound("No report was named.");
  if (!isLabLanguage(language)) return notFound("Choose a language.");
  const ctx = await labContext(labOrderId);
  if (!ctx) return notFound("Only a released report can be explained.");
  const run = await runAi({
    userId: user.id,
    feature: "lab_explainer",
    prompt: labExplainerPrompt(ctx.facts, language),
    identifiers: ctx.identifiers,
    patientId: ctx.patientId,
    encounterId: ctx.encounterId,
  });
  if (!run.ok) return run;
  return { ...run, explanation: parsePlain(run.text) };
}

/** h. The claim pack checklist (rules) and an AI review of what is missing. */
export async function aiReviewClaimPack(fd: FormData): Promise<AiResult<{ checklist: ChecklistItem[]; review: string }>> {
  const user = await authorize(["insurance"], "aiReviewClaimPack");
  const encounterId = parseId(str(fd, "encounterId"));
  if (!encounterId) return notFound("No encounter was named.");
  const ctx = await claimContext(encounterId);
  if (!ctx) return notFound("The encounter was not found.");
  const checklist = claimChecklist(ctx.pack);
  const pt = await patientById(ctx.patientId);
  const run = await runAi({
    userId: user.id,
    feature: "claim_check",
    prompt: claimPrompt({
      patient: pt ? ageSexLine(pt.age, pt.sex) : "Adult patient",
      payer: ctx.payerName,
      encounterType: ctx.encounterType === "ipd" ? "Inpatient stay" : "Outpatient visit",
      diagnosis: ctx.diagnosis,
      procedures: ctx.procedures,
      checklist,
    }),
    identifiers: ctx.identifiers,
    patientId: ctx.patientId,
    encounterId,
  });
  if (!run.ok) return run;
  return { ...run, checklist, review: parsePlain(run.text) };
}

/** What the asker did with their own suggestion: put into the form (accepted) or discarded (rejected). Logged once. */
export async function recordAiOutcome(fd: FormData): Promise<{ ok: boolean }> {
  const user = await authorize(["doctor", "nurse", "mrd", "pharmacy", "lab", "insurance"], "recordAiOutcome");
  const id = parseId(str(fd, "suggestionId"));
  const outcome = str(fd, "outcome");
  if (!id || (outcome !== "accepted" && outcome !== "rejected")) return { ok: false };
  return { ok: await saveOutcome(user.id, id, outcome as AiOutcome) };
}

/**
 * The administrator's consent that de-identified patient data may leave the
 * hospital for the online model (Masters, AI Assistants). Turning it on needs
 * the confirmation box ticked; turning it off never does. One row (id 1),
 * written with a security event in the same transaction.
 */
export async function saveAiSettings(fd: FormData): Promise<void> {
  const me = await authorize(["admin"]);
  await refuseOnPublicDemo(me, "saveAiSettings", "/masters/ai");
  const allow = str(fd, "allowOnline") === "on";
  if (allow && str(fd, "confirm") !== "on") {
    await flash("Tick the confirmation to allow de-identified patient data to leave the hospital.", "error");
    redirect("/masters/ai");
  }
  const source = await requestSource();
  try {
    await db.transaction(async (tx) => {
      const before = await tx.select().from(aiSetting).where(eq(aiSetting.id, 1)).for("update").then(first);
      const was = before?.allowOnlinePatientData === true;
      const now = new Date();
      await tx
        .insert(aiSetting)
        .values({ id: 1, allowOnlinePatientData: allow, updatedBy: me.id, updatedAt: now })
        .onConflictDoUpdate({ target: aiSetting.id, set: { allowOnlinePatientData: allow, updatedBy: me.id, updatedAt: now } });
      if (was !== allow) {
        const label = (on: boolean) => (on ? "Allowed (de-identified)" : "Not allowed");
        await recordSecurityEvent(tx, {
          action: "security.ai_settings",
          actorId: me.id,
          summary: allow
            ? "Allowed online AI: de-identified patient data may be sent to the online model"
            : "Stopped online AI: no patient data is sent to the online model",
          changes: [{ field: "Patient data to the online model", from: label(was), to: label(allow) }],
          source,
        });
      }
    });
  } catch {
    await flash("Not saved. The AI settings table is not set up yet (the AI migration has not been applied).", "error");
    redirect("/masters/ai");
  }
  revalidatePath("/masters/ai");
  await flash(allow ? "Online AI allowed with de-identified patient data." : "Online AI stopped: no patient data leaves the hospital.");
  redirect("/masters/ai");
}

/** A stay still open (the summary screen offers the draft form only then). */
async function stayIsOpen(admissionId: number): Promise<boolean> {
  const row = await db.select({ dischargedAt: admission.dischargedAt }).from(admission).where(eq(admission.id, admissionId)).then(first);
  return !!row && row.dischargedAt === null;
}
