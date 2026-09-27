"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, encounterDiagnosis } from "@/lib/db";
import { getAssignedCodes } from "@/app/(app)/mrd/_lib/data";
import { flash } from "@/lib/flash";
import { authorize } from "@/lib/auth";

/**
 * ICD-10 coding. One encounter is coded once: a primary diagnosis and any
 * number of secondaries, each a row in `encounter_diagnosis`. Forward-only —
 * there is no recode and no removal, matching every other clinical record in
 * this application. A miscoded encounter is corrected the way a miscoded
 * chart is in a real MRD department: by adding a note, not by rewriting
 * history.
 */
export async function codeEncounter(formData: FormData): Promise<void> {
  await authorize(["mrd"]);
  const encounterId = Number(formData.get("encounterId"));
  const primaryId = Number(formData.get("primaryCodeId"));
  const secondaryIds = formData
    .getAll("secondaryCodeIds")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n) && n > 0);
  const codedBy = Number(formData.get("codedBy")) || null;

  // An encounter already carrying a code is never coded a second time — that
  // is what "forward-only" means for a coding worklist.
  if (encounterId && primaryId && (await getAssignedCodes(encounterId)).length === 0) {
    const now = new Date();
    const rows = [
      { encounterId, icdCodeId: primaryId, diagnosisType: "primary" as const, codedAt: now, codedBy },
      ...secondaryIds
        .filter((id) => id !== primaryId)
        .map((icdCodeId) => ({
          encounterId,
          icdCodeId,
          diagnosisType: "secondary" as const,
          codedAt: now,
          codedBy,
        })),
    ];
    await db.insert(encounterDiagnosis).values(rows);
  }

  revalidatePath("/mrd");
  revalidatePath("/mrd/records");
  await flash("Encounter coded.");
  redirect("/mrd");
}
