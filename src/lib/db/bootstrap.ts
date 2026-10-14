import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db } from "./index";
import * as s from "./schema";
import { ensureCredentials, runSeed } from "@/lib/seed";

/**
 * `npm run dev` is the only step required to show this demo (§2). Schema
 * creation and first-run seeding both happen here, lazily, on first request.
 */

const g = globalThis as unknown as { __hmsSeeding?: Promise<void> };

/**
 * Schema changes are applied by `npm run db:migrate` (version-controlled SQL in
 * ./drizzle). In local development they are also applied once per server
 * process, so a fresh checkout just works. On Vercel they are never run from a
 * request: production schema changes are a deliberate, reviewed step.
 */
const gm = globalThis as unknown as { __hmsMigrated?: Promise<void> };
async function migrateOnce() {
  // HMS_SKIP_MIGRATE=1: never migrate from a request (e.g. a test server pointed
  // at a disposable schema copy, where writing the real migration history
  // would be wrong).
  if (process.env.VERCEL || process.env.HMS_SKIP_MIGRATE === "1") return;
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
  s.auditLog,
  s.noteAddendum,
  s.billVoid,
  s.billPosting,
  s.dispense,
  s.billLine,
  s.encounterDiagnosis,
  s.preauth,
  s.claim,
  s.radiologyReport,
  s.labResult,
  s.labSample,
  s.bedOccupancy,
  s.nursingNote,
  s.wardIndent,
  s.triage,
  s.followUp,
  s.appointment,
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

/** Ensures the schema exists and there is data to demo. Safe to call per request. */
export async function ensureSeeded(): Promise<void> {
  await migrateOnce();
  if ((await seededRowCount()) > 0) {
    await backfillCredentials();
    return;
  }

  // Concurrent first requests must not both seed.
  if (!g.__hmsSeeding) {
    g.__hmsSeeding = (async () => {
      if ((await seededRowCount()) === 0) await runSeed(db);
    })().finally(() => {
      g.__hmsSeeding = undefined;
    });
  }
  await g.__hmsSeeding;
}

/** §6 reset: wipe everything and re-seed in one click. */
export async function reseed(): Promise<void> {
  await migrateOnce();
  await wipe();
  await runSeed(db);
}

/** Once per process: a database seeded before sign-in existed gets usernames. */
async function backfillCredentials() {
  const g2 = globalThis as unknown as { __hmsCredentialsChecked?: boolean };
  if (g2.__hmsCredentialsChecked) return;
  await ensureCredentials(db);
  g2.__hmsCredentialsChecked = true;
}

/**
 * Reset Demo empties every table, so it is switched off on the live site
 * (Vercel production). Local runs and preview deployments use the dev database
 * and keep it. `HMS_ALLOW_RESET=1` turns it back on deliberately.
 */
export function resetAllowed(): boolean {
  return process.env.VERCEL_ENV !== "production" || process.env.HMS_ALLOW_RESET === "1";
}
