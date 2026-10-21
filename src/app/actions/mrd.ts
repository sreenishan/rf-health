"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, notInArray, sql } from "drizzle-orm";
import { db, encounter, encounterDiagnosis, first } from "@/lib/db";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";
import { CLOSED_VISIT_STATUSES, isClosedVisit } from "@/lib/visit-closure";

/**
 * ICD-10 coding. One encounter is coded once: a primary diagnosis and any
 * number of secondaries, each a row in `encounter_diagnosis`. Forward-only —
 * there is no recode and no removal, matching every other clinical record in
 * this application. A miscoded encounter is corrected the way a miscoded
 * chart is in a real MRD department: by adding a note, not by rewriting
 * history.
 *
 * The coder is the signed-in user, never a value posted by the form.
 */
export async function codeEncounter(formData: FormData): Promise<void> {
  const user = await authorize(["mrd"], "codeEncounter");
  const encounterId = Number(formData.get("encounterId"));
  const primaryId = Number(formData.get("primaryCodeId"));
  const secondaryIds = formData
    .getAll("secondaryCodeIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  const codedBy = user.id;

  const valid =
    Number.isInteger(encounterId) && encounterId > 0 && Number.isInteger(primaryId) && primaryId > 0;

  const coded = valid && await db.transaction(async (tx) => {
      // Claim the encounter: a write that changes nothing, so a second coder
      // saving the same encounter waits for this one to commit, and the check
      // below (a fresh statement) then sees the codes it wrote. Never a visit
      // closed without a consultation (Entered in Error, Left Without Being
      // Seen): there is nothing to code, and a close in progress holds this row,
      // so the claim waits for it and then matches nothing.
      const enc = await tx
            .update(encounter)
            .set({ status: sql`${encounter.status}` })
            .where(and(eq(encounter.id, encounterId), notInArray(encounter.status, CLOSED_VISIT_STATUSES)))
            .returning({ id: encounter.id }).then(first);
      if (!enc) {
        const visit = await tx.select({ status: encounter.status }).from(encounter).where(eq(encounter.id, encounterId)).then(first);
        return visit && isClosedVisit(visit.status) ? ("closed" as const) : false;
      }

      // An encounter already carrying a code is never coded a second time —
      // that is what "forward-only" means for a coding worklist.
      const existing = await tx
            .select({ id: encounterDiagnosis.id })
            .from(encounterDiagnosis)
            .where(eq(encounterDiagnosis.encounterId, encounterId)).then(first);
      if (existing) return false;

      const now = new Date();
      const rows = [
        { encounterId, icdCodeId: primaryId, diagnosisType: "primary" as const, codedAt: now, codedBy },
        ...[...new Set(secondaryIds)]
          .filter((id) => id !== primaryId)
          .map((icdCodeId) => ({
            encounterId,
            icdCodeId,
            diagnosisType: "secondary" as const,
            codedAt: now,
            codedBy,
          })),
      ];
      await tx.insert(encounterDiagnosis).values(rows);
      return true;
    });

  revalidatePath("/mrd");
  revalidatePath("/mrd/records");
  if (coded === "closed") await flash("Not coded. This visit was closed without a consultation, so there is nothing to code.", "error");
  else if (coded) await flash("Encounter coded.");
  else if (!valid) await flash("Choose a primary diagnosis to code this encounter.", "error");
  else await flash("Already recorded. This encounter was coded earlier.", "info");
  redirect("/mrd");
}
