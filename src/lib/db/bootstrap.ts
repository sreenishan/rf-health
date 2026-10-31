import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "./index";
import * as s from "./schema";
import { ensureUsernames, runSeed } from "@/lib/seed";
import { seedPassword } from "@/lib/seed/credentials";
import { isProductionMarked, resetAllowed, seedDecision } from "@/lib/deployment";

export { resetAllowed };

/**
 * Schema creation (locally) and first-run seeding happen here, lazily, on the
 * first request. Seeding an empty database from a request needs
 * HMS_ALLOW_SEED=1 and is never done on a production-marked deployment
 * (HMIS-158, see @/lib/deployment); otherwise the request is sent to the
 * "not set up" page and `npm run db:seed` sets the database up deliberately.
 */

const g = globalThis as unknown as { __hmsSeeding?: Promise<void>; __hmsSeeded?: boolean };

/**
 * Schema changes are applied by `npm run db:migrate` (version-controlled SQL in
 * ./drizzle). In local development they are also applied once per server
 * process, so a fresh checkout just works. On Vercel, and on any deployment
 * marked HMS_ENV=production, they are never run from a request: production
 * schema changes are a deliberate, reviewed step, taken after a backup.
 */
const gm = globalThis as unknown as { __hmsMigrated?: Promise<void> };
async function migrateOnce() {
  // HMS_SKIP_MIGRATE=1: never migrate from a request (e.g. a test server pointed
  // at a disposable schema copy, where writing the real migration history
  // would be wrong).
  if (process.env.VERCEL || isProductionMarked() || process.env.HMS_SKIP_MIGRATE === "1") return;
  gm.__hmsMigrated ??= migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  await gm.__hmsMigrated;
}

/**
 * Child-first delete order. Every table is listed; SQLite enforces the foreign
 * keys we switched on in db/index.ts, so order matters.
 *
 * The five core tables and their original supporting cast are followed by the
 * fourteen HMIS-module tables, interleaved wherever a dependency requires it
 * rather than appended — `dispense`, for instance, references `prescription`,
 * `drug` and `drug_batch` all at once, so it has to clear before any of them.
 */
export const WIPE_ORDER = [
  // Corrections, audit and sessions reference almost everything; they go first.
  s.signInFailure,
  s.session,
  // Used form tokens point at the login that sent them.
  s.formSubmission,
  s.auditLog,
  s.securityEvent,
  s.noteAddendum,
  s.billVoid,
  // References bill_line twice (the line reversed and its reversal entry).
  s.billLineReversal,
  s.billPosting,
  s.dispense,
  s.billLine,
  s.encounterDiagnosis,
  s.preauth,
  s.claim,
  // Each references its report or result row (and the users who wrote it).
  s.radiologyAddendum,
  s.radiologyReport,
  s.labResultRevision,
  s.labResult,
  s.labSample,
  // A bed move points at the two occupancies it closed and opened, and a
  // consultant change at its stay and both consultants, so both clear first.
  s.bedTransfer,
  s.consultantTransfer,
  s.bedOccupancy,
  s.nursingNote,
  s.wardIndent,
  s.triage,
  s.followUp,
  s.appointment,
  // Consents and patient history (0017). Each child before its parent:
  // consent events before both consents, a procedure consent before its surgery,
  // items before their declaration, revisions before their rows; all before
  // surgery, admission, encounter, drug, app_user and patient.
  s.consentEvent,
  s.procedureConsent,
  s.generalConsent,
  s.valuablesItem,
  s.valuablesDeclaration,
  s.patientAllergyRevision,
  s.patientAllergy,
  s.medicationHistoryRevision,
  s.medicationHistory,
  s.reportDeliveryConsent,
  s.surgeryEvent,
  s.surgery,
  s.admission,
  s.vitals,
  s.prescription,
  s.labOrder,
  s.radiologyOrder,
  s.clinicalNote,
  s.encounterPayer,
  s.drugBatch,
  // A reserved bed points at the encounter it is held for, so beds clear first.
  s.bed,
  s.encounter,
  // Points at both the patient and the user who recorded it, so it clears
  // before either (a restore inserts in the reverse order, users first).
  s.patientConsent,
  s.appUser,
  s.patient,
  s.ward,
  s.service,
  s.payer,
  s.consultant,
  s.drug,
  s.icdCode,
  s.hospitalProfile,
  // Nothing references a specialty by key (records hold its name), so it is last.
  s.specialty,
] as const;

async function wipe() {
  // One statement: every demo table emptied and every id restarted at 1, so
  // UHIDs and bill numbers begin again on a fresh demo.
  const names = WIPE_ORDER.map((t) => `"${getTableName(t)}"`).join(", ");
  await db.execute(sql.raw(`TRUNCATE ${names} RESTART IDENTITY CASCADE`));
}

/**
 * Sentinel for "has this database been seeded". Must be a table the seed always
 * writes exactly once — `hospital_profile` qualifies, `patient` does not,
 * because the structural seed inserts no patients.
 */
async function seededRowCount(): Promise<number> {
  return (await db.select({ n: sql<number>`count(*)::int` }).from(s.hospitalProfile))[0].n;
}

/**
 * Is the database set up (seeded)? Remembered per process once it is, so the
 * twenty pages that ask cost no query after the first (HMIS-158).
 */
export async function databaseInitialised(): Promise<boolean> {
  await migrateOnce();
  if (g.__hmsSeeded) return true;
  if ((await seededRowCount()) === 0) return false;
  g.__hmsSeeded = true;
  // Once per process: a database seeded before sign-in existed gets usernames.
  await ensureUsernames(db);
  return true;
}

/**
 * Ensures the schema exists and there is data to work with. Safe to call per
 * request. An empty database is seeded only where HMS_ALLOW_SEED=1 allows it
 * (never on production); otherwise this goes to the "not set up" page.
 */
export async function ensureSeeded(): Promise<void> {
  const decision = seedDecision(await databaseInitialised());
  if (decision === "ready") return;
  if (decision === "not-initialised") {
    // Imported here, not at the top: scripts/backup.ts imports this module
    // outside Next.js for WIPE_ORDER.
    const { redirect } = await import("next/navigation");
    redirect("/not-initialised");
  }

  // Concurrent first requests must not both seed.
  if (!g.__hmsSeeding) {
    g.__hmsSeeding = (async () => {
      if ((await seededRowCount()) === 0) await runSeed(db);
      g.__hmsSeeded = true;
    })().finally(() => {
      g.__hmsSeeding = undefined;
    });
  }
  await g.__hmsSeeding;
}

/**
 * §6 reset: wipe everything and re-seed in one click. Callers check
 * resetAllowed() first (HMS_ALLOW_RESET=1, never on production).
 */
export async function reseed(): Promise<void> {
  if (!resetAllowed()) throw new Error("Reset Demo is switched off on this deployment.");
  // A refused HMS_SEED_PASSWORD stops the reset before anything is wiped.
  seedPassword();
  await migrateOnce();
  await wipe();
  await runSeed(db);
  g.__hmsSeeded = true;
}
