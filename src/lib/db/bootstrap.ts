import path from "node:path";
import { sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { db } from "./index";
import * as s from "./schema";
import { ensureCredentials, runSeed } from "@/lib/seed";

/**
 * `npm run dev` is the only step required to show this demo (§2). Schema
 * creation and first-run seeding both happen here, lazily, on first request.
 */

const g = globalThis as unknown as { __hmsSeeding?: Promise<void> };

/**
 * Idempotent and cheap — drizzle no-ops once the migration is recorded. Run on
 * every call rather than caching a flag, so deleting data/demo.db while the dev
 * server is running recreates the schema instead of failing every request.
 */
function migrateOnce() {
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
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
const WIPE_ORDER = [
  // Corrections, audit and sessions reference almost everything; they go first.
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
  s.appointment,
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
  s.appUser,
  s.patient,
  s.ward,
  s.service,
  s.payer,
  s.consultant,
  s.drug,
  s.icdCode,
  s.hospitalProfile,
] as const;

function wipe() {
  for (const t of WIPE_ORDER) db.delete(t).run();
  // Restart UHIDs, bill numbers and every other id from 1 on a fresh demo.
  db.run(sql`DELETE FROM sqlite_sequence`);
}

/**
 * Sentinel for "has this database been seeded". Must be a table the seed always
 * writes exactly once — `hospital_profile` qualifies, `patient` does not,
 * because the structural seed inserts no patients.
 */
function seededRowCount(): number {
  return db.select({ n: sql<number>`count(*)` }).from(s.hospitalProfile).all()[0].n;
}

/** Ensures the schema exists and there is data to demo. Safe to call per request. */
export async function ensureSeeded(): Promise<void> {
  migrateOnce();
  if (seededRowCount() > 0) {
    backfillCredentials();
    return;
  }

  // Concurrent first requests must not both seed.
  if (!g.__hmsSeeding) {
    g.__hmsSeeding = (async () => {
      if (seededRowCount() === 0) await runSeed(db);
    })().finally(() => {
      g.__hmsSeeding = undefined;
    });
  }
  await g.__hmsSeeding;
}

/** §6 reset: wipe everything and re-seed in one click. */
export async function reseed(): Promise<void> {
  migrateOnce();
  wipe();
  await runSeed(db);
}

/** Once per process: a database seeded before sign-in existed gets usernames. */
function backfillCredentials() {
  const g2 = globalThis as unknown as { __hmsCredentialsChecked?: boolean };
  if (g2.__hmsCredentialsChecked) return;
  ensureCredentials(db);
  g2.__hmsCredentialsChecked = true;
}
