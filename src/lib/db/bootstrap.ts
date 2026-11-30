import path from "node:path";
import { getTableName, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { db, type Db } from "./index";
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
  // Background jobs (0034): an alert points at its run and maybe a
  // login, a census row at its ward; nothing points at them, so they go first.
  s.jobAlert,
  s.jobRun,
  s.bedCensusSnapshot,
  // AI assistants (0035): a suggestion points at the login that asked, its
  // patient and encounter; the one settings row at the login that last saved
  // it. Nothing points at either, so they go before patient, encounter and
  // app_user. Reset Demo clears the online-AI consent with them (no row reads
  // as "not allowed").
  s.aiSuggestion,
  s.aiSetting,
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
  // Payments (0030): a discount points at its bill line, the approved
  // request and the login that gave it; a request at its visit and the
  // logins that raised and decided it; receipts and refunds at their visit
  // and logins. Discounts, then requests, then receipts and refunds, all
  // before bill_line, encounter and app_user (a restore inserts in the
  // reverse order). The numbering counter points at nothing: wiped with
  // the receipts and refunds it numbered, so a fresh demo starts each
  // series at 000001.
  s.billDiscount,
  s.discountRequest,
  s.receipt,
  s.refund,
  s.documentCounter,
  s.billPosting,
  // The medication administration record (0032): a recorded dose points at
  // its prescription line, its admission and the login that recorded it; a
  // stop at its line and the doctor's login. Both clear before prescription,
  // admission and app_user.
  s.medicationAdministration,
  s.medicationStop,
  // Medicine requests and ward stock (0024): a request points at the dispense
  // that issued it, a ward stock use at its bill line, so both clear before
  // dispense and bill_line; ward_stock points at its ward, drug and login.
  s.medicineRequest,
  s.wardStockUse,
  s.wardStock,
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
  // Leave management (0027): a leave request points at its staff record, its
  // leave type, the logins that applied, decided and cancelled it and the
  // Calendar event its approval wrote (a doctor's leave); a balance at its
  // staff record, type and the login that set it. Requests first (before
  // calendar_event), then balances, then the types, all before staff,
  // department and app_user (a restore inserts in the reverse order: logins,
  // staff, Calendar events, types, balances, requests).
  s.leaveRequest,
  s.leaveBalance,
  s.leaveType,
  // A calendar event (0022) points at its consultant and the logins that
  // created and cancelled it, so it clears before both.
  s.calendarEvent,
  // A discharge summary (0023) points at its stay, a follow-up consultant and
  // the logins that wrote, signed and printed it; its medicines (and their
  // drug-master items) and addenda point at it. Children first, all before
  // admission, drug, consultant and app_user.
  s.dischargeSummaryAddendum,
  s.dischargeMedication,
  s.dischargeSummary,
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
  // A refraction (0021) points at its encounter and the login that recorded it.
  s.refraction,
  s.prescription,
  s.labOrder,
  s.radiologyOrder,
  s.clinicalNote,
  // The template definitions signed notes point at (0019), after the notes.
  s.clinicalTemplateVersion,
  s.encounterPayer,
  s.drugBatch,
  // A reserved bed points at the encounter it is held for, so beds clear first.
  s.bed,
  s.encounter,
  // Points at both the patient and the user who recorded it, so it clears
  // before either (a restore inserts in the reverse order, users first).
  s.patientConsent,
  // The Aadhaar side table (0031) points at the patient and the logins that
  // recorded and changed it, so it clears before both.
  s.patientIdentity,
  // Payroll (0029): an adjustment points at its line and the login that
  // made it; a line at its month, its staff record and the salary structure
  // it was paid from; a month at the logins that generated and finalised it;
  // a structure at its staff record and the logins that created and
  // corrected it. Adjustments, then lines, then months, then structures, all
  // before staff, department and app_user (a restore inserts in the reverse
  // order: logins, departments, staff, structures, months, lines,
  // adjustments).
  s.payrollAdjustment,
  s.payrollLine,
  s.payrollMonth,
  s.salaryStructure,
  // Approval requests (0028): a step points at its request, the logins that
  // acted and were routed to and the staff records of the actor and the next
  // manager; a request at its raiser's staff record and login, the manager
  // and login it waits for, the closing login, its asset, two departments
  // and the asset transfer its approval opened. Steps first, then requests,
  // both before asset_transfer, asset, staff, department and app_user (a
  // restore inserts in the reverse order: logins, departments, staff,
  // assets, transfers, requests, steps).
  // The operations modules (0033): a department request's steps point at the
  // request and their logins; a request at its department, its asset and its
  // logins. A maintenance event points at its ticket; a ticket at its asset,
  // its plan and its logins; a plan at its asset and its creator. Steps and
  // events first, then requests, tickets and plans, all before asset, staff,
  // department and app_user (department.head_staff_id and deputy_staff_id
  // point at staff: the department rows go after staff, as before).
  s.departmentRequestStep,
  s.departmentRequest,
  s.maintenanceEvent,
  s.maintenanceTicket,
  s.maintenancePlan,
  s.approvalRequestStep,
  s.approvalRequest,
  // Assets (0026): a transfer points at its asset, two departments and the
  // logins that requested, decided and received it; a condition change at
  // its asset and its recorder; an asset at its department and the logins
  // that created and disposed of it. Transfers and condition changes first,
  // then the asset, all before the departments and app_user (a restore
  // inserts in the reverse order: departments, assets, then their history).
  s.assetTransfer,
  s.assetConditionChange,
  s.asset,
  // The administration foundation (0025): a module grant points at its login
  // and the logins that granted and revoked it; a staff record at its
  // department, its login, its creator and another staff record (its
  // manager). Grants and staff first, then the department, all before app_user
  // (a restore inserts in the reverse order: logins, departments, staff, grants).
  s.moduleAccessGrant,
  s.staff,
  s.department,
  s.appUser,
  s.patient,
  s.ward,
  s.service,
  s.payer,
  // A consultant's specialties (0020) point at both, so they clear first.
  s.consultantSpecialty,
  s.consultant,
  s.drug,
  s.icdCode,
  s.hospitalProfile,
  // Nothing references a specialty by key (records hold its name), so it is last.
  s.specialty,
] as const;

async function wipe(writer: Pick<Db, "execute">) {
  // One statement: every demo table emptied and every id restarted at 1, so
  // UHIDs and bill numbers begin again on a fresh demo.
  const names = WIPE_ORDER.map((t) => `"${getTableName(t)}"`).join(", ");
  await writer.execute(sql.raw(`TRUNCATE ${names} RESTART IDENTITY CASCADE`));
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
 * The key of the transaction-scoped advisory lock one reset holds from its
 * first statement to its commit (an arbitrary constant, used for nothing else).
 */
export const RESET_LOCK_KEY = 470_118_203;

/** What a reset did: emptied and seeded every table, or nothing because another reset holds the lock. */
export type ReseedOutcome = "reset" | "already-running";

/**
 * §6 reset: wipe everything and re-seed in one click. Callers check the
 * deployment's rule first; this refuses again where reset is not allowed at all
 * (HMS_ALLOW_RESET=1, and on production HMS_PUBLIC_DEMO=1 too).
 *
 * Atomic (14 Nov 2026 review): the TRUNCATE and the whole seed run in ONE
 * transaction, so a failure anywhere (a dropped connection, a seed error, a
 * timeout) rolls back to the data as it was; nobody ever sees an empty or
 * half-seeded demo. The seed is followed by the test-data batch (since the
 * login redesign, owner request), in the same transaction. The transaction first tries a transaction-scoped advisory
 * lock (RESET_LOCK_KEY): a reset already running holds it, and a second one
 * returns "already-running" at once with nothing changed. `inside` runs in the
 * same transaction after the seed (the nightly schedule records its security
 * event there, so the event and the reset commit together).
 */
export async function reseed(inside?: (tx: Db) => Promise<void>): Promise<ReseedOutcome> {
  if (!resetAllowed()) throw new Error("Reset Demo is switched off on this deployment.");
  // A refused HMS_SEED_PASSWORD stops the reset before anything is wiped.
  seedPassword();
  await migrateOnce();
  const outcome = await db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ locked: boolean }>(sql`select pg_try_advisory_xact_lock(${RESET_LOCK_KEY}) as locked`);
    if (!rows[0]?.locked) return "already-running" as const;
    // The seed's functions take the database; a transaction answers the same
    // calls, so every one of its statements runs inside this transaction.
    const writer = tx as unknown as Db;
    await wipe(writer);
    await runSeed(writer);
    // The larger test-data batch (about 40 more patients with visits, notes,
    // orders, results, follow-ups and appointments; @/lib/seed/test-data), in
    // the same transaction: the reset stays all or nothing. Imported here, not
    // at the top: scripts/backup.ts imports this module outside Next.js.
    const { loadTestData } = await import("@/lib/seed/test-data");
    await loadTestData(writer);
    if (inside) await inside(writer);
    return "reset" as const;
  });
  if (outcome === "reset") g.__hmsSeeded = true;
  return outcome;
}
