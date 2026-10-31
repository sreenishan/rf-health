import "server-only";
import { and, desc, eq, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { appUser, db, first, medicationHistory, patientAllergy, type MedicationHistory, type PatientAllergy } from "@/lib/db";

/**
 * Reads for the allergy list and the medication history (consents plan,
 * Phase 5): the record's Consents & History tab and each row's own screen.
 * Every caller has checked the role first (consentTabSections /
 * requirePageAccess); nothing here decides access. Entered-in-error rows show
 * only on their own screen and in the history, never in the lists.
 */

const creator = alias(appUser, "history_creator");
const verifier = alias(appUser, "history_verifier");
const updater = alias(appUser, "history_updater");

export type AllergyView = PatientAllergy & {
  createdByName: string | null;
  verifiedByName: string | null;
  updatedByName: string | null;
};

export type MedicationView = MedicationHistory & {
  createdByName: string | null;
  verifiedByName: string | null;
  updatedByName: string | null;
};

const STATUS_ORDER = { active: 0, inactive: 1, entered_in_error: 2 } as const;
const MED_ORDER = { current: 0, discontinued: 1, entered_in_error: 2 } as const;

function allergyBase() {
  return db
    .select({ row: patientAllergy, createdByName: creator.name, verifiedByName: verifier.name, updatedByName: updater.name })
    .from(patientAllergy)
    .leftJoin(creator, eq(creator.id, patientAllergy.createdBy))
    .leftJoin(verifier, eq(verifier.id, patientAllergy.verifiedBy))
    .leftJoin(updater, eq(updater.id, patientAllergy.updatedBy));
}

/** The patient's allergies (not entered in error): active first, then no longer active; newest first within each. */
export async function allergiesOf(patientId: number): Promise<AllergyView[]> {
  const rows = await allergyBase()
    .where(and(eq(patientAllergy.patientId, patientId), ne(patientAllergy.status, "entered_in_error")))
    .orderBy(desc(patientAllergy.createdAt), desc(patientAllergy.id));
  return rows
    .map((r) => ({ ...r.row, createdByName: r.createdByName, verifiedByName: r.verifiedByName, updatedByName: r.updatedByName }))
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
}

export async function allergyById(id: number): Promise<AllergyView | undefined> {
  const r = await allergyBase().where(eq(patientAllergy.id, id)).then(first);
  return r && { ...r.row, createdByName: r.createdByName, verifiedByName: r.verifiedByName, updatedByName: r.updatedByName };
}

function medicationBase() {
  return db
    .select({ row: medicationHistory, createdByName: creator.name, verifiedByName: verifier.name, updatedByName: updater.name })
    .from(medicationHistory)
    .leftJoin(creator, eq(creator.id, medicationHistory.createdBy))
    .leftJoin(verifier, eq(verifier.id, medicationHistory.verifiedBy))
    .leftJoin(updater, eq(updater.id, medicationHistory.updatedBy));
}

/** The patient's medication history (not entered in error): current first, then discontinued; newest first within each. */
export async function medicationsOf(patientId: number): Promise<MedicationView[]> {
  const rows = await medicationBase()
    .where(and(eq(medicationHistory.patientId, patientId), ne(medicationHistory.status, "entered_in_error")))
    .orderBy(desc(medicationHistory.createdAt), desc(medicationHistory.id));
  return rows
    .map((r) => ({ ...r.row, createdByName: r.createdByName, verifiedByName: r.verifiedByName, updatedByName: r.updatedByName }))
    .sort((a, b) => MED_ORDER[a.status] - MED_ORDER[b.status]);
}

export async function medicationById(id: number): Promise<MedicationView | undefined> {
  const r = await medicationBase().where(eq(medicationHistory.id, id)).then(first);
  return r && { ...r.row, createdByName: r.createdByName, verifiedByName: r.verifiedByName, updatedByName: r.updatedByName };
}

